import { createHash } from 'node:crypto'
import * as safe from './evidence.mjs'
import { budget, compactions } from './window.mjs'

// An observation failure is not an adapter failure. In particular, never catch
// next(), await it, wrap the iterator, or inspect a single stream chunk.
export function tap(inspect, failed) {
  return (value, next) => {
    try { inspect(value) } catch { try { failed() } catch {} }
    return next()
  }
}

const roles = new Map([['user/message', 'user'], ['assistant/message', 'assistant'],
  ['tool/result', 'tool'], ['system/message', 'system'], ['developer/message', 'developer']])
const index = n => Number.isSafeInteger(n) && n >= 0

function compare(previous, parts) {
  const old = new Map(previous.parts.map(item => [item.id, item]))
  const delta = { from: previous.id, kept: [], added: [], removed: [], changed: [] }
  for (const item of parts) {
    const prior = old.get(item.id)
    old.delete(item.id)
    if (!prior) delta.added.push(item.id)
    else if (prior.fields?.join() !== item.fields?.join() || prior.body?.id !== item.body?.id) delta.changed.push(item.id)
    else delta.kept.push(item.id)
  }
  delta.removed = [...old.keys()]
  return delta
}

// Only an admitted reply can supply a version. A replacement block is not
// authorized even if the host recycled the message and its call id.
function resultVersion(message, prior) {
  const content = Object.getOwnPropertyDescriptor(message, 'content')?.value
  if (!Array.isArray(content) || content.length !== 1) return
  const block = Object.getOwnPropertyDescriptor(content, 0)?.value
  if (prior && block !== prior.ref.deref()) return
  const text = safe.publicText(block)
  if (text === undefined || text.length > 256 * 1024) return
  const key = !prior?.key && Object.isFrozen(block) ? null : createHash('sha256').update(text, 'utf16le').digest('hex')
  if (prior) return key === prior.key && message.isError === false && message.toolCallId === prior.call &&
    message.source?.kind === 'tool' && message.source.callId === prior.call
  return { ref: new WeakRef(block), key, call: message.toolCallId }
}

export function context(session, gap, store, workspace = false) {
  const messages = new WeakMap(), seen = new WeakSet(), tools = new Map(), requests = [], results = []
  const history = new Map()
  const inspect = store ? compactions() : undefined
  let requestId = 0, route, windowed = false, anchor, total = 0, floor = 0
  let position, binding, previous, lastSeq, nextId = 0, turn, expectedStep, interrupted = false
  function event(input) {
    const { type, seq } = input
    const data = roles.has(type) || ['turn/start', 'turn/end', 'step/start', 'request/context', 'request/header'].includes(type)
      ? input.data : undefined
    const compact = inspect?.(input, anchor)
    // The tool-result pruner appends a new surface node using the SAME call
    // identity. It is neither another execution nor the admitted return value.
    if (store && type === 'tool/result' && input.surfaceOp?.op === 'replace') {
      previous = undefined
      interrupted = true
      return { replacedResult: true }
    }
    if (store && type === 'request/context') {
      const { provider, model, contextWindow } = data
      route = typeof provider === 'string' && provider.length <= 256 && typeof model === 'string' && model.length <= 256 &&
        index(contextWindow) && contextWindow ? { provider, model, contextWindow } : undefined
    }
    if (store && type === 'assistant/message' && !data.interrupted && position?.attempts === 1 && requests.length &&
        position.request === requestId && data.turn === position.turn && data.step === position.step && data.usage) {
      const { inputTokens, cacheReadTokens = 0, cacheWriteTokens = 0 } = data.usage
      const counts = [inputTokens, cacheReadTokens, cacheWriteTokens]
      if (counts.every(index)) {
        const tokens = inputTokens + cacheReadTokens + cacheWriteTokens
        if (index(tokens)) requests[requests.length - 1] = { ...requests.at(-1), inputTokens: tokens, usageSeq: seq }
      }
    }
    const boundary = ['turn/start', 'step/start', 'step/end', 'turn/end'].includes(type)
    if (boundary && (binding || position && !position.attempts)) previous = undefined
    if (type === 'request/header' && (data.startsSeries || ['series', 'resume'].includes(data.reason))) previous = anchor = undefined
    if (type === 'turn/start') {
      if (previous && data.turn !== previous.item.turn + 1) previous = anchor = undefined
      turn = data.turn
      expectedStep = 1
      interrupted = false
    }
    if (type === 'step/start') {
      binding = undefined
      position = index(data.turn) && data.turn === turn && index(data.step) ? { turn, step: data.step, attempts: 0 } : undefined
      if (!position || data.step !== expectedStep) {
        previous = anchor = undefined
        interrupted = true
      }
      expectedStep = position ? position.step + 1 : undefined
    }
    if (type === 'turn/end') turn = expectedStep = undefined
    if (type === 'step/end' || type === 'turn/end' || type === 'turn/start') position = binding = undefined
    if (type === 'turn/end' && data.reason?.kind !== 'completed' || type === 'assistant/message' && data.interrupted ||
        type.startsWith('compaction/') ||
        ['session/end-seed', 'llm/retry', 'llm/retry-started', 'assistant/attempt'].includes(type)) {
      previous = undefined
      if (!type.startsWith('compaction/')) anchor = undefined
      interrupted = true
      if (position) position.request = undefined
    }
    if (compact) lastSeq = seq
    if (['turn/start', 'step/start', 'assistant/message', 'tool/call', 'tool/result'].includes(type)) lastSeq = seq
    const role = roles.get(type)
    if (!role) return compact
    const message = role === 'user' ? data : data.message
    if (!message || message.role !== role) return
    if (messages.has(message)) {
      if (store) throw Error()
      return gap('记录不完整')
    }
    const prompt = role === 'user' && ['user', 'user-rpc'].includes(message.source?.kind) && message.source.principal === undefined
    if (prompt) lastSeq = seq
    const known = { id: ++nextId, seq, role, prompt, turn, step: position?.step }
    if (compact) {
      known.compact = compact.compact
      compact.originals = compact.shadowed.flatMap(seq => {
        const original = history.get(seq)
        return original ? [{ seq, role: original.role, ...(original.role !== 'tool' && { body: original.body }) }] : []
      })
      anchor = undefined
    }
    messages.set(message, known)
    if (store) {
      known.ref = new WeakRef(message)
      history.set(seq, known)
      if (history.size > budget.parts) {
        const oldest = history.keys().next().value
        messages.delete(history.get(oldest).ref.deref())
        history.delete(oldest)
      }
    }
    if (role === 'tool') results.push({ id: nextId, seq })
    return compact
  }
  function prepare(request) {
    if (request.agent?.session !== session) return
    binding = undefined
    const { signal, turn, step } = request
    if (!position || position.turn !== turn || position.step !== step || !signal || signal.aborted) {
      previous = undefined
      return
    }
    position.attempts++
    binding = signal
  }
  function capture(options, marked, live) {
    if (!marked(options) || options.sessionId !== session.id || live() !== session || store && options.purpose !== undefined) return false
    if (seen.has(options)) {
      if (binding && binding === options.signal) binding = previous = undefined
      return false
    }
    if (!binding || options.signal !== binding || binding.aborted || !position) {
      previous = undefined
      return false
    }
    binding = undefined
    seen.add(options)
    if (!store && requests.length >= budget.requests) { gap('容量已满'); return true }
    try { return composition(options) } catch {
      // The call boundary is proven even if its optional inventory is unreadable.
      previous = undefined
      anchor = undefined
      append({ id: requestId + 1, turn: position.turn, step: position.step,
        after: lastSeq, parts: [], coverage: '局部' })
      return true
    }
  }
  function append(item) {
    position.request = ++requestId
    requests.push(item)
    if (!store) return
    total += item.parts.length
    while (requests.length > budget.requests || total > budget.total) removeFirst()
    // Tool names are stable only within the retained request window.
    if (tools.size > budget.total) {
      const visible = new Set(requests.flatMap(request => request.parts.map(part => part.id)))
      for (const [name, id] of tools) if (!visible.has(id)) tools.delete(name)
    }
  }
  function removeFirst() {
    total -= requests.shift().parts.length
    windowed = true
    if (!requests.length) previous = anchor = undefined
  }
  function trim(seq) {
    floor = seq
    while (requests[0]?.after < floor) removeFirst()
    while (results[0]?.seq < floor) results.shift()
    if (lastSeq < floor) lastSeq = undefined
  }
  function reset(seq) {
    trim(seq)
    history.clear()
    tools.clear()
    route = anchor = previous = position = binding = undefined
  }
  function associate(seq, body) {
    const known = history.get(seq)
    if (!known) return
    if (workspace && known.role === 'tool') {
      const message = known.ref.deref()
      known.version = message && resultVersion(message)
      if (!known.version) return
    }
    known.body = body
  }
  function bodyOf(part, message, known) {
    if (!store || part.source === '运行上下文') return
    // Tool result access is possible only through the exact admitted object.
    const body = part.role === 'tool' ? known?.body : store.save(safe.messageBody(message))
    if (body) {
      part.body = body
      if (known && part.role !== 'tool') associate(known.seq, body)
    }
  }
  function composition(options) {
    const list = options.messages, definitions = options.tools ?? []
    if (!Array.isArray(list) || !Array.isArray(definitions) || list.length + definitions.length > (store ? budget.parts : 128)) {
      if (store) throw Error()
      gap('容量已满')
      return true
    }
    const { turn, step, attempts } = position
    const parts = [], ids = new Set(), references = new WeakSet(), added = []
    const prior = previous?.item
    let trusted = attempts === 1 && !interrupted, complete = trusted
    interrupted = false
    for (const message of list) {
      // Remember even unlinked identities: a later event can identify an old object.
      if (message && typeof message === 'object') references.add(message)
      else trusted = false
      const known = messages.get(message)
      if (!known || store && (known.seq < floor || known.role !== message.role || known.version && !resultVersion(message, known.version) ||
          !known.compact && known.role === 'user' && message.source?.kind === 'compact-checkpoint')) {
        complete = false
        const role = message?.role
        const part = { role: ['user', 'assistant', 'system', 'developer', 'tool'].includes(role) ? role : 'unknown', source: '未关联' }
        bodyOf(part, message)
        parts.push(part)
        continue
      }
      const { id, role, seq, prompt } = known
      if (store && ids.has(id)) {
        trusted = complete = false
        const duplicate = { role, source: '未关联' }
        bodyOf(duplicate, message)
        parts.push(duplicate)
        continue
      }
      if (ids.has(id)) { gap('记录不完整'); return true }
      ids.add(id)
      const source = known.compact ? '压缩摘要' : role === 'system' ? '系统指令' : role === 'developer' ? '开发指令' :
        role === 'tool' ? '工具返回' : role === 'user' && !prompt ? '运行上下文' :
          prompt && known.turn === turn && known.step === step ? '当前提问' : '历史消息'
      const part = { id, role, source }
      if (known.compact) Object.assign(part, { compact: known.compact, seq })
      bodyOf(part, message, known)
      if (part.body?.truncated || store && !part.body && (role === 'system' || role === 'developer' || prompt)) complete = false
      if (prompt || role === 'assistant' || role === 'tool') {
        part.seq = seq
        if (prior && seq > prior.after && seq <= lastSeq && !previous.references.has(message)) added.push(id)
      }
      parts.push(part)
    }
    for (const tool of definitions) {
      const name = tool.name
      if (typeof name !== 'string' || !name || name.length > 128) {
        if (store) throw Error()
        gap('记录不完整'); return true
      }
      if (!tools.has(name)) tools.set(name, ++nextId)
      const id = tools.get(name)
      if (ids.has(id)) {
        if (store) throw Error()
        gap('记录不完整'); return true
      }
      ids.add(id)
      const part = { id, role: 'definition', source: '工具定义' }
      if (store) {
        part.name = safe.safeName(name)
        part.body = store.save(safe.definitionBody(tool))
        if (!part.body || part.body.truncated || part.body.masked) complete = false
      }
      if (name === 'read' && !store) {
        part.name = 'read'
        part.fields = ['file_path', 'offset', 'limit'].filter(key => Object.hasOwn(tool.parameters?.properties ?? {}, key))
      }
      parts.push(part)
    }
    const item = { id: requestId + 1, turn, step, after: lastSeq, parts, coverage: complete ? '完整' : '局部' }
    if (store) {
      item.model = safe.safeName(options.model)
      if (route && options.model === route.model && options.provider === route.provider) item.contextWindow = route.contextWindow
      anchor = attempts === 1 ? item.id : undefined
    }
    if (trusted && prior) {
      if (complete && prior.coverage === '完整') {
        item.delta = compare(prior, parts)
        item.delta.omitted = results.filter(r => r.seq > prior.after && !ids.has(r.id)).map(r => r.seq)
      } else if (added.length) item.verified = { from: prior.id, added }
    }
    previous = trusted ? { item, references } : undefined
    append(item)
    return true
  }
  function snapshot(orphaned = new Set()) {
    if (!store) return requests.slice()
    let prior
    return requests.map(request => {
      const entry = { ...request, parts: request.parts.map(part => {
        if (part.seq < floor || orphaned.has(part.seq)) return { role: part.role, source: '未关联', ...(part.role !== 'tool' && { body: part.body }) }
        return { ...part }
      }) }
      if (entry.parts.some(p => p.source === '未关联')) entry.coverage = '局部'
      if (!prior || entry.coverage !== '完整' || prior.coverage !== '完整' || entry.delta?.omitted.some(seq => orphaned.has(seq))) delete entry.delta
      if (!prior || entry.verified?.added.some(id => !entry.parts.some(p => p.id === id))) delete entry.verified
      prior = entry
      return entry
    })
  }
  return { event, prepare, capture, snapshot, associate, trim, reset, get windowed() { return windowed } }
}
