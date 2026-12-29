import { approvedLine, limits } from './observe.mjs'

const index = n => Number.isSafeInteger(n) && n >= 0
const bounded = (items, max) => Array.isArray(items) && items.length <= max &&
  items.every(item => item && typeof item === 'object')

function resultKind(item, row, action, request) {
  if (!request || request.turn !== row.turn || request.step !== row.step || request.seq >= row.seq ||
      action.request !== request.seq || action.result !== row.seq) return 'unattributed'
  request.result = row.seq
  if (row.outcome !== action.status || !['成功', '失败'].includes(row.outcome)) return 'unknown'
  item.call = request.call
  item.requestSeq = request.seq
  // Only the matched request can authorize schedule-specific details.
  if (request.schedule) {
    item.schedule = true
    if (row.outcome === '失败') {
      if (row.error === '文件未找到') item.error = row.error
    } else if (row.visibility === '截断') item.visibility = '截断'
    else if (row.visibility === '局部' && approvedLine(row.text)) {
      item.visibility = '局部'
      item.text = row.text
    }
  }
  return row.outcome === '失败' ? 'tool_result_failure' : 'tool_result_success'
}

// Rebuild from one authorization's current snapshot, including corrections to
// earlier positions. Never copy a mutable action's final outcome onto a request.
export function teaching(snapshot, content) {
  if (!snapshot) return null
  if ((content?.version ?? undefined) !== snapshot.version) return null
  const { source, records: rows, actions, changes, gaps, stopped } = snapshot
  if (!['模拟', '实测'].includes(source) || typeof stopped !== 'boolean' ||
      !bounded(rows, limits.records) || !bounded(actions, limits.calls) ||
      !bounded(changes, limits.calls) || !Array.isArray(gaps) || gaps.length > limits.events) return null

  const records = [], steps = new Map(), requests = new Map(), ended = new Set()
  const calls = new Map(actions.map(action => [action.call, action]))
  const issues = new Set(gaps.map(gap => ['容量已满', '观测中断', '调用冲突'].includes(gap) ? gap : '记录不完整'))
  const seen = new Set()
  let latestSeq = null, number = 0

  function toolKind(item, row) {
    const { call, turn, step, seq, type } = row
    const action = calls.get(call)
    if (!index(call) || !call || !action || ended.has(turn)) return 'unattributed'
    if (type === 'tool/call') {
      if (action.request !== seq) return 'unattributed'
      // Withdraw a disputed pairing without renumbering later requests.
      number++
      if (action.status === '无法归属') return 'unattributed'
      item.call = number
      if (row.schedule === true) item.schedule = true
      requests.set(call, { seq, turn, step, call: number, schedule: item.schedule })
      return 'tool_request'
    }
    if (action.status === '无法归属') return 'unattributed'
    return resultKind(item, row, action, requests.get(call))
  }

  // Use delivery order for admission: a late request must not turn a previously
  // orphaned result into an attributed result, even if its source seq is lower.
  for (const row of rows) {
    const { seq, ms, type, turn, step } = row
    if (!index(seq) || !index(ms) || seen.has(seq)) return null
    seen.add(seq)
    const item = { seq, ms, visibility: '隐藏' }
    if (index(turn)) item.turn = turn
    if (index(step)) item.step = step

    if (type !== 'user/message' && !index(turn)) return null
    if (type === 'user/message') {
      item.kind = 'prompt_received'
    } else if (type === 'turn/start') {
      item.kind = 'turn_started'
    } else if (type === 'turn/end') {
      ended.add(turn)
      if (row.end === 'completed') {
        item.kind = 'turn_ended'
        if ([...requests.values()].some(r => r.turn === turn && r.seq < seq && !(r.result < seq))) {
          item.missingPendingResult = true
        }
      } else if (row.end === 'aborted') item.kind = 'turn_canceled'
      else if (content && ['error', 'interrupted', 'blocked', 'max-tokens'].includes(row.end)) item.kind = 'turn_stopped'
      else item.kind = 'unknown'
    } else if (index(step)) {
      const previous = steps.get(turn)
      steps.set(turn, row)
      if (type === 'step/start') {
        item.kind = previous?.step < step && previous.seq < seq ? 'next_step' : 'step_started'
      } else if (type === 'step/end') {
        item.kind = 'step_ended'
      } else if (type === 'assistant/message') {
        item.kind = 'model_reply'
        if (row.interrupted === true) item.interrupted = true
      } else if (type === 'tool/call' || type === 'tool/result') {
        item.kind = toolKind(item, row)
      }
    }
    if (!item.kind) continue
    if (item.kind === 'unattributed' || item.kind === 'unknown') issues.add('记录不完整')
    else if (latestSeq === null || seq > latestSeq) latestSeq = seq
    records.push(item)
  }

  for (const item of records) {
    if (!item.text) continue
    if (!issues.size && !stopped && snapshot.coverage === '局部' && changes.some(c =>
      c.layer === '会话新增' && c.from === item.requestSeq && c.to === item.seq && c.result === item.seq)) {
      item.added = true
    } else {
      delete item.text
      item.visibility = '隐藏'
    }
  }
  records.sort((a, b) => a.seq - b.seq)
  const view = { source, records, gaps: [...issues], stopped, latestSeq,
    coverage: issues.size ? '有缺口' : '局部', requestInclusion: '未知' }
  if (!content) return view
  Object.assign(view, { version: 1, fragments: [], requests: [] })
  if (issues.size || stopped) return view
  const positions = new Map(records.map(r => [r.seq, r]))
  const aliases = new Set([...content.materials.values()].map(item => item.alias))
  for (const { seq, fragment, read, error } of rows) {
    const item = positions.get(seq)
    if (read && item.kind === 'tool_request' && aliases.has(read.alias)) {
      item.read = { alias: read.alias }
      for (const k of ['offset', 'limit']) if (index(read[k])) item.read[k] = read[k]
    }
    const request = positions.get(item.requestSeq)
    if (request?.read && item.kind === 'tool_result_failure' && error === '文件未找到') item.error = error
    if (!fragment) continue
    const { id, source, text, partial } = fragment
    if (id !== seq || typeof text !== 'string' || !text || Array.from(text).length > 512 || typeof partial !== 'boolean') return null
    if (source === '材料') {
      if (!request?.read || item.kind !== 'tool_result_success' || !changes.some(c => c.layer === '会话新增' &&
          c.from === request.seq && c.to === seq && c.result === seq)) return null
      item.added = true
    } else if (!content.dialogue || item.interrupted || !(source === '提问' && item.kind === 'prompt_received' ||
        source === '回答' && item.kind === 'model_reply')) return null
    item.fragmentId = id
    item.visibility = '局部'
    view.fragments.push({ id, source, text, partial })
  }
  if (content.context) {
    if (!bounded(snapshot.requests, 32)) return null
    for (const request of snapshot.requests) {
      const { id, turn, step, after, coverage, delta } = request
      if (!positions.has(after) || !bounded(request.parts, 128)) return null
      const parts = request.parts.map(({ id, role, source, seq, name, fields }) => {
        const part = { role, source }
        if (index(id)) part.id = id
        const row = positions.get(seq)
        if (row && seq <= after) {
          part.seq = seq
          if (index(row.fragmentId)) part.fragmentId = row.fragmentId
        }
        if (name === 'read') Object.assign(part, { name, fields })
        return part
      })
      const entry = { id, turn, step, after, coverage, parts }
      if (delta) entry.delta = delta
      if (content.verifiedAdditions === true && request.verified) {
        const { from, added } = request.verified
        if (delta || !index(from) || !Array.isArray(added) || !added.length || added.length > parts.length ||
            !added.every(index)) return null
        entry.verified = { from, added: added.slice() }
      }
      view.requests.push(entry)
    }
  }
  if (Buffer.byteLength(JSON.stringify(view)) > 128 * 1024) {
    return { source, version: 1, records: [], fragments: [], requests: [], latestSeq: null,
      gaps: ['容量已满'], stopped: true, coverage: '有缺口', requestInclusion: '未知' }
  }
  return view
}
