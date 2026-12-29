import { createHash } from 'node:crypto'
import { context } from './context.mjs'
import { evidence, fragment, reviewedResult } from './evidence.mjs'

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
  return fragment(row.seq, role === 'user' ? '提问' : '回答', text)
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
  const id = session.id, floor = session.seq
  if (!identity(id) || !index(floor)) return null
  const start = performance.now()
  const rows = [], seen = new Set(), gaps = new Set(), calls = new Map()
  const source = live ? '实测' : '模拟'
  let stopped = false, publicPrompt = false
  function gap(reason = '观测异常') {
    gaps.add(reason)
    stopped = true
  }
  const boundary = content?.context ? context(session, gap) : undefined

  function accept(owner, event) {
    if (stopped || owner !== session) return
    try {
      if (owner.id !== id) return
      const { seq } = event
      if (!index(seq)) { gaps.add('序号未知'); return }
      if (seq < floor || seen.has(seq)) return
      if (seq !== floor + seen.size) gaps.add('序号缺口或乱序')
      seen.add(seq)
      const type = event.type
      boundary?.event(event)
      const row = { seq, ms: Math.floor(performance.now() - start),
        batch: owner.currentBatchPublication === event, visibility: '隐藏' }
      if (type === 'user/message') {
        const { source, role } = event.data
        // Web prompts use user-rpc; the host only records a principal for non-owners.
        if ((source?.kind === 'user' || source?.kind === 'user-rpc') && source.principal === undefined &&
            (role === undefined || role === 'user')) {
          publicPrompt = role === 'user'
          if (content?.dialogue) row.fragment = excerptOf(() => dialogue(event.data, 'user', row))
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
        const reason = data.reason?.kind
        row.end = ['completed', 'aborted', 'blocked', 'error', 'interrupted', 'max-tokens'].includes(reason) ? reason : '未知'
      } else if (type !== 'turn/start') {
        const step = data.step
        if (!index(step)) { gaps.add('步骤未知'); return }
        row.step = step
        if (type === 'assistant/message') {
          row.interrupted = data.interrupted === true
          if (content?.dialogue && publicPrompt && !row.interrupted) row.fragment = excerptOf(() => dialogue(data.message, 'assistant', row))
        }
        if (type === 'tool/call' || type === 'tool/result') tool(row, data)
      }
      rows.push(row)
    } catch { gaps.add('观测异常') }
    finally {
      if (seen.size >= limits.events || rows.length >= limits.records || calls.size >= limits.calls) {
        stopped = true
        gaps.add('容量已满')
      }
    }
  }

  function tool(row, data) {
    const request = row.type === 'tool/call'
    const message = request ? undefined : data.message
    const key = request ? data.callId : message?.toolCallId
    if (!identity(key) || (!request && (message.role !== 'tool' || message.source?.kind !== 'tool' || message.source.callId !== key))) {
      gaps.add('调用归属未知')
      return
    }
    const token = `${row.turn}/${row.step}/${key}`
    if (!calls.has(token)) calls.set(token, { alias: calls.size + 1 })
    const call = calls.get(token)
    row.call = call.alias
    if (call[request ? 'request' : 'result'] || call.conflict) {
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
      const choice = selected(data, content?.materials)
      if (choice) { row.read = choice.read; call.grant = choice.grant }
      call.request = row
      return
    }
    const failed = message.isError
    row.outcome = failed === true ? '失败' : failed === false && data.error === undefined ? '成功' : '未确认'
    if (call.request && call.request.seq >= row.seq) call.conflict = true
    if (call.request?.schedule && !call.conflict) {
      if (failed === true && data.error?.code === 'FS_NOT_FOUND') row.error = '文件未找到'
      if (row.outcome === '成功' && material === 'A') Object.assign(row, excerpt(message.content))
    }
    if (call.grant && !call.conflict) {
      if (failed === true && data.error?.code === 'FS_NOT_FOUND') row.error = '文件未找到'
      if (row.outcome === '成功') row.fragment = excerptOf(() => reviewedResult(message.content, call.grant, call.request.read, row.seq))
    }
    call.result = row
  }

  function snapshot() {
    const missing = new Set(gaps)
    const actions = Array.from(calls.values(), ({ alias, request, result, conflict }) => {
      if (conflict) missing.add('调用冲突')
      if (!request) missing.add('缺少请求')
      if (request && !result && rows.some(r => r.turn === request.turn && r.type === 'turn/end')) {
        missing.add('轮次结束但未见返回')
      }
      return { call: alias, request: request?.seq, result: result?.seq, executionStart: '未知',
        status: conflict || !request ? '无法归属' : result?.outcome ?? '已请求' }
    })
    const records = rows.map(row => {
      if (!missing.size && !stopped) return { ...row }
      const { text, fragment, read, ...rest } = row
      return { ...rest, visibility: '隐藏' }
    })
    const issues = [...missing]
    const detail = content ? { version: 1, requests: !missing.size && !stopped && boundary ? boundary.snapshot() : [] } : {}
    return { source, records, actions, gaps: issues, stopped, ...detail, ...evidence(records, actions, issues) }
  }
  function disconnect() {
    gaps.add('观测中断')
    stopped = true
  }
  return { accept, snapshot, disconnect, boundary, gap, get stopped() { return stopped },
    get revision() { return rows.length + gaps.size + Number(stopped) } }
}
