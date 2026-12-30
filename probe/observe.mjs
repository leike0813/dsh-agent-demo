import { createHash } from 'node:crypto'
import { context } from './context.mjs'
import * as safe from './evidence.mjs'
import { budget, library } from './window.mjs'
import { workspace } from './workspace.mjs'

// Only the approved line's fingerprint ships with the probe, never the answer.
const approved = '370b6ef254cfae66f878e673e1e7720ffe52ea72c26e70d8a142e9dbff8350bf'
const index = n => Number.isSafeInteger(n) && n >= 0
const identity = s => typeof s === 'string' && s.length > 0 && s.length <= 256
export const limits = Object.freeze({ events: 256, records: 128, calls: 32 })

export function approvedLine(line) {
  return typeof line === 'string' && line.length <= 96 &&
    createHash('sha256').update(line).digest('hex') === approved
}

function target(data) {
  if (data.name !== 'read') return false
  const args = data.arguments
  if (typeof args !== 'string' || args.length > 1024) return false
  try {
    const path = JSON.parse(args)?.file_path
    return path === '课程安排表.txt' || path === './课程安排表.txt'
  } catch { return false }
}

function excerpt(blocks) {
  if (!Array.isArray(blocks) || blocks.length !== 1) return {}
  const block = blocks[0]
  if (block?.type !== 'text') return {}
  const text = block.text
  if (typeof text !== 'string') return {}
  if (text.length > 8192) return { visibility: '截断' }
  for (const row of text.split(/\r?\n/)) {
    if (!row.startsWith('2: ')) continue
    const line = row.slice(3)
    if (approvedLine(line)) return { visibility: '局部', text: line }
  }
  return {}
}

// A malformed optional excerpt cannot invalidate unrelated Session evidence.
function excerptOf(read) {
  try { return read() } catch { return undefined }
}

function dialogue(message, role, row) {
  if (message?.role !== role || (role === 'assistant' && message.source?.kind !== 'model')) return
  const blocks = message.content
  if (!Array.isArray(blocks) || blocks.length > 16) return
  // One message may split a sensitive value across several public blocks.
  let text = ''
  for (const block of blocks) {
    if (block?.type !== 'text' || Object.keys(block).some(k => k !== 'type' && k !== 'text')) continue
    const value = block.text
    if (typeof value !== 'string' || text.length + value.length > 32768) return
    text += value
  }
  return safe.fragment(row.seq, role === 'user' ? '提问' : '回答', text)
}

function selected(data, grants) {
  if (!grants?.size || data.name !== 'read') return
  const args = data.arguments
  if (typeof args !== 'string' || args.length > 1024) return
  let parsed
  try { parsed = JSON.parse(args) } catch { return }
  if (!parsed || typeof parsed.file_path !== 'string' || Object.keys(parsed).some(k => !['file_path', 'offset', 'limit'].includes(k))) return
  const grant = grants.get(parsed.file_path.replace(/^\.\//, ''))
  if (!grant) return
  const read = { alias: grant.alias }
  for (const k of ['offset', 'limit']) {
    if (!(k in parsed)) continue
    if (!index(parsed[k]) || !parsed[k] || parsed[k] > 999999) return
    read[k] = parsed[k]
  }
  return { read, grant }
}

// Private scope: the caller owns the subscription and discards this scope on stop.
export function observe(session, material, live = false, content) {
  if (!['A', 'B', 'control'].includes(material) || !session) return null
  const current = content?.version === 3, expanded = current || content?.version === 2
  if (expanded && (!content.context || !content.dialogue || !(content.materials instanceof Map) || material !== 'control')) return null
  if (current && (content.workspace !== true || content.verifiedAdditions !== true || content.materials.size)) return null
  const store = expanded && library()
  const id = session.id, floor = session.seq
  if (!identity(id) || !index(floor)) return null
  const files = current ? workspace(session, content.scope) : undefined
  const start = performance.now()
  const rows = [], seen = new Set(), gaps = new Set(), calls = new Map()
  const source = live ? '实测' : '模拟'
  let stopped = false, publicPrompt = false, windowed = false, nextCall = 0, revision = 0, expected = floor, published
  function gap(reason = '观测异常') {
    gaps.add(reason)
    stopped = true
  }
  const boundary = content?.context ? context(session, gap, store, current) : undefined

  function admit(row, body, source) {
    if (!body) return
    row.body = store.save(body)
    boundary.associate(row.seq, row.body)
    if (source) {
      const points = Array.from(body.text.slice(0, 1025))
      let text = points.slice(0, 512).join('')
      if (source === '材料') text = text.replace(/\n\d{0,6}:? ?$/u, '')
      if (text.trim()) row.fragment = { id: row.seq, source, text,
        partial: source === '材料' || body.masked || body.truncated || points.length > 512 }
    }
  }

  function slide() {
    let count = files ? rows.reduce((n, r) => n + (r.activities?.length ?? 0), 0) : 0
    if (rows.length <= limits.records && count <= budget.activities) return
    windowed = true
    // Prefer whole turns, then whole steps. Very large parallel batches can
    // still straddle the window; a retained result must then lose its detail.
    let complete = rows.findIndex(row => row.type === 'turn/end')
    if (complete < 0) complete = rows.findIndex(row => row.type === 'step/end')
    let drop = complete >= 0 && complete < limits.records / 2 ? complete + 1 : 1
    for (let i = 0; count > budget.activities; i++) {
      count -= rows[i].activities?.length ?? 0
      drop = Math.max(drop, i + 1)
    }
    rows.splice(0, drop)
    const first = rows[0].seq
    for (const [key, call] of calls) {
      if (call.result?.seq < first || !call.result && (!call.request || call.request.seq < first && calls.size > limits.records)) calls.delete(key)
    }
    boundary.trim(first)
  }

  function accept(owner, event) {
    if (stopped || owner !== session) return
    const last = rows.at(-1), previousIssues = gaps.size
    try {
      if (owner.id !== id) return
      const { seq } = event
      if (!index(seq)) { gaps.add('序号未知'); return }
      if (seq < floor || seen.has(seq) || expanded && seq < expected) return
      if (seq !== expected) gaps.add('序号缺口或乱序')
      if (expanded && seen.size === limits.events) seen.delete(seen.keys().next().value)
      seen.add(seq)
      expected = expanded ? seq + 1 : floor + seen.size
      const type = event.type
      if (type === 'turn/start') files?.reset()
      if (expanded && type === 'turn/start' && (gaps.size || [...calls.values()].some(c => c.conflict || !c.request || !c.result && !c.ended))) {
        // Resume from a clean turn, never carry a disputed identity or baseline across the gap.
        windowed = true
        rows.length = 0
        calls.clear()
        gaps.clear()
        boundary.reset(seq)
      }
      const compact = boundary?.event(event)
      if (compact?.replacedResult) return
      const row = { seq, ms: Math.floor(performance.now() - start),
        batch: owner.currentBatchPublication === event, visibility: '隐藏' }
      if (compact) {
        if (compact.type === 'compaction/replaced') {
          const body = excerptOf(() => safe.messageBody(event.data))
          admit(row, body)
          if (body?.quoted) row.quoted = true
        }
        rows.push({ ...row, ...compact })
        return
      }
      if (type === 'user/message') {
        const { source, role } = event.data
        // Web prompts use user-rpc; the host only records a principal for non-owners.
        if ((source?.kind === 'user' || source?.kind === 'user-rpc') && source.principal === undefined &&
            (role === undefined || role === 'user')) {
          publicPrompt = role === 'user'
          if (expanded) admit(row, excerptOf(() => safe.messageBody(event.data)), '提问')
          else if (content?.dialogue) row.fragment = excerptOf(() => dialogue(event.data, 'user', row))
          rows.push({ ...row, type })
        } else if (source?.principal !== undefined) publicPrompt = false
        // Host reminders can follow an admitted prompt. They neither grant nor revoke it.
        return
      }
      if (!['turn/start', 'turn/end', 'step/start', 'step/end', 'assistant/message', 'tool/call', 'tool/result'].includes(type)) return
      const data = event.data
      const turn = data.turn
      if (!index(turn)) { gaps.add('轮次未知'); return }
      Object.assign(row, { turn, type })
      if (type === 'turn/start') publicPrompt = false
      if (type === 'turn/end') {
        publicPrompt = false
        if (files) {
          for (const call of calls.values()) {
            if (call.request?.turn === turn && !call.result) {
              call.ended = true
              delete call.handle
            }
          }
          files.reset()
        }
        const reason = data.reason?.kind
        row.end = ['completed', 'aborted', 'blocked', 'error', 'interrupted', 'max-tokens'].includes(reason) ? reason : '未知'
      } else if (type !== 'turn/start') {
        const step = data.step
        if (!index(step)) { gaps.add('步骤未知'); return }
        row.step = step
        if (type === 'assistant/message') {
          row.interrupted = data.interrupted === true
          if (content?.dialogue && publicPrompt && !row.interrupted) {
            if (expanded) admit(row, excerptOf(() => safe.messageBody(data.message)), '回答')
            else row.fragment = excerptOf(() => dialogue(data.message, 'assistant', row))
          }
        }
        if (type === 'tool/call' || type === 'tool/result') tool(row, data, current && event.sourceEventSeqs)
      }
      rows.push(row)
    } catch { gaps.add('观测异常') }
    finally {
      if (expanded) {
        if (rows.at(-1) !== last || gaps.size !== previousIssues) revision++
        slide()
      } else if (seen.size >= limits.events || rows.length >= limits.records || calls.size >= limits.calls) {
        stopped = true
        gaps.add('容量已满')
      }
    }
  }

  function attach(row, output) {
    if (!output?.activities?.length) return
    if (output.activities.length > budget.perEvent) throw Error()
    row.activities = output.activities.map(({ body, ...activity }) => {
      if (body && activity.state === 'ok' && activity.name) activity.body = store.save(body)
      return activity
    })
    if (row.outcome === '成功' && row.activities.some(a => a.state === 'ok' && a.name)) admit(row, output.body)
  }

  function tool(row, data, sources) {
    const request = row.type === 'tool/call'
    const message = request ? undefined : data.message
    const key = request ? data.callId : message?.toolCallId
    if (!identity(key) || (!request && (message.role !== 'tool' || message.source?.kind !== 'tool' || message.source.callId !== key))) {
      gaps.add('调用归属未知')
      return
    }
    const token = `${row.turn}/${row.step}/${key}`
    if (!calls.has(token)) calls.set(token, { alias: ++nextCall })
    const call = calls.get(token)
    row.call = call.alias
    if (call[request ? 'request' : 'result'] || call.conflict || call.ended) {
      call.conflict = true
      if (call.result) {
        call.result.outcome = '未确认'
        delete call.result.text
        delete call.result.error
        call.result.visibility = '隐藏'
      }
      return
    }
    if (request) {
      if (call.result && row.seq >= call.result.seq) call.conflict = true
      row.schedule = material !== 'control' && target(data)
      const choice = !files && selected(data, content?.materials)
      if (choice) { row.read = choice.read; call.grant = choice.grant }
      if (expanded) {
        row.name = safe.safeName(data.name)
        admit(row, excerptOf(() => safe.callBody(data)))
        if (files && !call.conflict && !gaps.size) {
          call.handle = files.request(data)
          attach(row, call.handle)
        }
      }
      call.request = row
      return
    }
    const failed = message.isError
    row.outcome = failed === true ? '失败' : failed === false && data.error === undefined ? '成功' : '未确认'
    if (call.request && call.request.seq >= row.seq) call.conflict = true
    if (files && sources !== undefined && (!Array.isArray(sources) || sources.length !== 1 || sources[0] !== call.request?.seq)) call.conflict = true
    if (call.handle && !call.conflict && !gaps.size && call.request.seq >= rows[0]?.seq) {
      const handle = call.handle
      delete call.handle
      attach(row, files.finish(handle, data))
    }
    if (call.request?.schedule && !call.conflict) {
      if (failed === true && data.error?.code === 'FS_NOT_FOUND') row.error = '文件未找到'
      if (row.outcome === '成功' && material === 'A') Object.assign(row, excerpt(message.content))
    }
    if (call.grant && !call.conflict) {
      if (failed === true && data.error?.code === 'FS_NOT_FOUND') row.error = '文件未找到'
      if (row.outcome === '成功') {
        if (expanded) admit(row, excerptOf(() => safe.reviewedBody(message.content, call.grant, call.request.read)), '材料')
        else row.fragment = excerptOf(() => safe.reviewedResult(message.content, call.grant, call.request.read, row.seq))
      }
    }
    call.result = row
  }

  function snapshot() {
    const missing = new Set(gaps), orphaned = new Set()
    const actions = []
    for (const { alias, request, result, conflict } of calls.values()) {
      if (expanded && request?.seq < rows[0]?.seq) {
        if (!result) continue
        orphaned.add(result.seq)
      }
      if (conflict) missing.add('调用冲突')
      if (!request) missing.add('缺少请求')
      if (!files && request && !result && rows.some(r => r.turn === request.turn && r.type === 'turn/end')) {
        missing.add('轮次结束但未见返回')
      }
      actions.push({ call: alias, request: request?.seq, result: result?.seq, executionStart: '未知',
        status: conflict || !request ? '无法归属' : result?.outcome ?? '已请求' })
    }
    const records = rows.map(row => {
      if (!missing.size && !stopped && !orphaned.has(row.seq)) {
        const copy = { ...row }
        if (row.originals) copy.originals = row.originals.map(o => ({ ...o }))
        if (row.activities) copy.activities = row.activities.map(a => ({ ...a }))
        return copy
      }
      const { text, fragment, read, body, originals, activities, name, ...rest } = row
      return { ...rest, visibility: '隐藏' }
    })
    const issues = [...missing]
    const detail = content ? { version: expanded ? content.version : 1, requests: !missing.size && !stopped && boundary ? boundary.snapshot(orphaned) : [] } : {}
    if (expanded) {
      detail.windowed = windowed || boundary.windowed
      store.retain(records, detail.requests)
      published = revision
    }
    return { source, records, actions, gaps: issues, stopped, ...detail, ...safe.evidence(records, actions, issues) }
  }
  function disconnect() {
    gaps.add('观测中断')
    stopped = true
  }
  function page(id, page) {
    if (!expanded || stopped || gaps.size || published !== revision || !index(id) || !id) return
    return store.page(id, page)
  }
  // fs/observed is synchronous; an observer failure must not fail the user's tool.
  function listener(method) {
    return (...args) => {
      if (!files || stopped || gaps.size) return
      try { files[method](...args) } catch { gap(); revision++ }
    }
  }
  return { accept, snapshot, disconnect, boundary, gap, page, observed: listener('observed'), executed: listener('executed'), get stopped() { return stopped },
    get revision() { return (expanded ? revision : rows.length + gaps.size) + Number(stopped) } }
}
