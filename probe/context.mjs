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
    else if (prior.fields?.join() !== item.fields?.join()) delta.changed.push(item.id)
    else delta.kept.push(item.id)
  }
  delta.removed = [...old.keys()]
  return delta
}

export function context(session, gap) {
  const messages = new WeakMap(), seen = new WeakSet(), tools = new Map(), requests = [], results = []
  let position, binding, previous, lastSeq, nextId = 0, turn, expectedStep, interrupted = false
  function event({ type, data, seq }) {
    const boundary = ['turn/start', 'step/start', 'step/end', 'turn/end'].includes(type)
    if (boundary && (binding || position && !position.attempts)) previous = undefined
    if (type === 'request/header' && (data.startsSeries || ['series', 'resume'].includes(data.reason))) previous = undefined
    if (type === 'turn/start') {
      if (previous && data.turn !== previous.item.turn + 1) previous = undefined
      turn = data.turn
      expectedStep = 1
      interrupted = false
    }
    if (type === 'step/start') {
      binding = undefined
      position = index(data.turn) && data.turn === turn && index(data.step) ? { turn, step: data.step, attempts: 0 } : undefined
      if (!position || data.step !== expectedStep) {
        previous = undefined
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
      interrupted = true
    }
    if (['turn/start', 'step/start', 'assistant/message', 'tool/call', 'tool/result'].includes(type)) lastSeq = seq
    const role = roles.get(type)
    if (!role) return
    const message = role === 'user' ? data : data.message
    if (!message || message.role !== role) return
    if (messages.has(message)) return gap('记录不完整')
    const prompt = role === 'user' && ['user', 'user-rpc'].includes(message.source?.kind) && message.source.principal === undefined
    if (prompt) lastSeq = seq
    messages.set(message, { id: ++nextId, seq, role, prompt, turn, step: position?.step })
    if (role === 'tool') results.push({ id: nextId, seq })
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
    if (!marked(options) || options.sessionId !== session.id || live() !== session) return false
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
    if (requests.length >= 32) { gap('容量已满'); return true }
    try { return composition(options) } catch {
      // The call boundary is proven even if its optional inventory is unreadable.
      previous = undefined
      requests.push({ id: requests.length + 1, turn: position.turn, step: position.step,
        after: lastSeq, parts: [], coverage: '局部' })
      return true
    }
  }
  function composition(options) {
    const list = options.messages, definitions = options.tools ?? []
    if (!Array.isArray(list) || !Array.isArray(definitions) || list.length + definitions.length > 128) {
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
      if (!known) {
        complete = false
        const role = message?.role
        parts.push({ role: ['user', 'assistant', 'system', 'developer', 'tool'].includes(role) ? role : 'unknown', source: '未关联' })
        continue
      }
      const { id, role, seq, prompt } = known
      if (ids.has(id)) { gap('记录不完整'); return true }
      ids.add(id)
      const source = role === 'system' ? '系统指令' : role === 'developer' ? '开发指令' :
        role === 'tool' ? '工具返回' : role === 'user' && !prompt ? '运行上下文' :
          prompt && known.turn === turn && known.step === step ? '当前提问' : '历史消息'
      const part = { id, role, source }
      if (prompt || role === 'assistant' || role === 'tool') {
        part.seq = seq
        if (prior && seq > prior.after && seq <= lastSeq && !previous.references.has(message)) added.push(id)
      }
      parts.push(part)
    }
    for (const tool of definitions) {
      const name = tool.name
      if (typeof name !== 'string' || !name || name.length > 128) { gap('记录不完整'); return true }
      if (!tools.has(name)) tools.set(name, ++nextId)
      const id = tools.get(name)
      if (ids.has(id)) { gap('记录不完整'); return true }
      ids.add(id)
      const part = { id, role: 'definition', source: '工具定义' }
      if (name === 'read') {
        part.name = 'read'
        part.fields = ['file_path', 'offset', 'limit'].filter(key => Object.hasOwn(tool.parameters?.properties ?? {}, key))
      }
      parts.push(part)
    }
    const item = { id: requests.length + 1, turn, step, after: lastSeq, parts, coverage: complete ? '完整' : '局部' }
    if (trusted && prior) {
      if (complete && prior.coverage === '完整') {
        item.delta = compare(prior, parts)
        item.delta.omitted = results.filter(r => r.seq > prior.after && !ids.has(r.id)).map(r => r.seq)
      } else if (added.length) item.verified = { from: prior.id, added }
    }
    previous = trusted ? { item, references } : undefined
    requests.push(item)
    return true
  }
  return { event, prepare, capture, snapshot: () => requests.slice() }
}
