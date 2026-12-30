import { approvedLine, limits } from './observe.mjs'
import { budget } from './window.mjs'
import * as safe from './evidence.mjs'

const index = n => Number.isSafeInteger(n) && n >= 0
const bounded = (items, max) => Array.isArray(items) && items.length <= max &&
  items.every(item => item && typeof item === 'object')
const indices = items => Array.isArray(items) && items.length <= budget.parts && items.every(index)

function reference(body) {
  if (!body || !index(body.id) || !body.id || !index(body.pages) || !body.pages || body.pages > 33 ||
      typeof body.masked !== 'boolean' || typeof body.truncated !== 'boolean') return
  return { id: body.id, pages: body.pages, masked: body.masked, truncated: body.truncated,
    ...(body.quoted === true && { quoted: true }) }
}

function compression(item, row) {
  if (!index(row.compact) || !row.compact) return false
  item.compact = row.compact
  item.kind = row.type.replace('/', '_')
  if (item.kind === 'compaction_summary' && row.auxiliary === true) item.auxiliary = true
  if (item.kind === 'compaction_end' && row.failed === true) item.failed = true
  if (item.kind === 'compaction_replaced') {
    if (!indices(row.shadowed) || !indices(row.omitted) || !row.shadowed.length) return false
    const ids = new Set(row.shadowed)
    if (ids.size !== row.shadowed.length || row.shadowed.some(seq => seq >= row.seq) || row.omitted.some(seq => !ids.has(seq))) return false
    item.shadowed = row.shadowed.slice()
    item.omitted = row.omitted.slice()
    if (row.cut === true) item.cut = true
    if (row.quoted === true) item.quoted = true
  }
  return true
}

const operations = new Set(['read', 'write', 'create', 'edit', 'delete', 'move', 'search', 'list', 'hit', 'patch'])
const outcomes = new Set(['ok', 'missing', 'denied', 'cancelled', 'failed', 'unknown', 'skipped'])

function projectActivities(items, request) {
  if (!bounded(items, budget.perEvent) || !items.length) return
  const result = []
  for (const { id, name, op, state, offset, limit, replaces, partial, body } of items) {
    if (!index(id) || !id || !operations.has(op) || (request ? !outcomes.has(state) : state !== 'pending')) return
    const item = { id, op, state }
    if (name && safe.workspaceName(name) === name) item.name = name
    if (index(offset) && offset) item.offset = offset
    if (index(limit) && limit) item.limit = limit
    if (partial === true) item.partial = true
    if (replaces !== undefined) {
      if (!request?.activities?.some(a => a.id === replaces)) return
      item.replaces = replaces
    }
    if (item.name && state === 'ok' && body) item.body = reference(body)
    result.push(item)
  }
  return result
}

function resultKind(item, row, action, request, workspace) {
  if (!request || request.turn !== row.turn || request.step !== row.step || request.seq >= row.seq ||
      action.request !== request.seq || action.result !== row.seq) return 'unattributed'
  request.result = row.seq
  const unknown = workspace && row.outcome === '未确认'
  if (row.outcome !== action.status || !unknown && !['成功', '失败'].includes(row.outcome)) return 'unknown'
  item.call = request.call
  item.requestSeq = request.seq
  if (unknown) return 'tool_result_unknown'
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
  const workspace = snapshot.version === 3, expanded = workspace || snapshot.version === 2
  if (workspace && (content.workspace !== true || content.verifiedAdditions !== true || !(content.materials instanceof Map) || content.materials.size)) return null
  if (expanded && (content.context !== true || content.dialogue !== true || typeof snapshot.windowed !== 'boolean')) return null
  const maxCalls = expanded ? limits.records : limits.calls
  const { source, records: rows, actions, changes, gaps, stopped } = snapshot
  if (!['模拟', '实测'].includes(source) || typeof stopped !== 'boolean' ||
      !bounded(rows, limits.records) || !bounded(actions, maxCalls) ||
      !bounded(changes, maxCalls) || !Array.isArray(gaps) || gaps.length > limits.events) return null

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
      item.call = expanded ? call : number
      if (!workspace && row.schedule === true) item.schedule = true
      requests.set(call, { seq, turn, step, call: item.call, schedule: item.schedule })
      return 'tool_request'
    }
    if (action.status === '无法归属') return 'unattributed'
    return resultKind(item, row, action, requests.get(call), workspace)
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

    const compact = expanded && ['compaction/start', 'compaction/summary', 'compaction/replaced', 'compaction/end', 'compaction/prune'].includes(type)
    if (!compact && type !== 'user/message' && !index(turn)) return null
    if (compact) {
      if (!compression(item, row)) return null
    } else if (type === 'user/message') {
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
    const outside = expanded && snapshot.windowed && type === 'tool/result' && calls.get(row.call)?.request < rows[0].seq
    if (item.kind === 'unattributed' && !outside || item.kind === 'unknown') issues.add('记录不完整')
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
  Object.assign(view, { version: snapshot.version, fragments: [], requests: [] })
  if (expanded) view.windowed = snapshot.windowed
  if (issues.size || stopped) return view
  const positions = new Map(records.map(r => [r.seq, r]))
  const aliases = new Set([...content.materials.values()].map(item => item.alias))
  let activityCount = 0
  for (const { seq, fragment, read, error, body, name, originals, before, activities } of rows) {
    const item = positions.get(seq)
    if (!item) return null
    if (!workspace && read && item.kind === 'tool_request' && aliases.has(read.alias)) {
      item.read = { alias: read.alias }
      for (const k of ['offset', 'limit']) if (index(read[k])) item.read[k] = read[k]
    }
    const request = positions.get(item.requestSeq)
    if (workspace && activities && (item.kind === 'tool_request' || request?.activities)) {
      item.activities = projectActivities(activities, request)
      if (!item.activities || (activityCount += item.activities.length) > budget.activities) return null
    }
    if (request?.read && item.kind === 'tool_result_failure' && error === '文件未找到') item.error = error
    if (expanded) {
      if (item.kind === 'tool_request' && name) item.name = safe.safeName(name)
      if (body && !item.interrupted && (['tool_request', 'prompt_received', 'model_reply', 'compaction_replaced'].includes(item.kind) ||
          item.kind === 'tool_result_success' && (request?.read || item.activities?.some(a => a.name && a.state === 'ok')))) item.body = reference(body)
      if (item.kind === 'compaction_replaced') {
        if (index(before) && snapshot.requests.findLast(r => r.after < seq)?.id === before) item.before = before
        if (!bounded(originals, budget.parts)) return null
        const ids = new Set(item.shadowed)
        item.originals = []
        for (const original of originals) {
          const { seq, role } = original
          if (!ids.delete(seq) || !['system', 'developer', 'user', 'assistant', 'tool'].includes(role)) return null
          const body = role !== 'tool' && reference(original.body)
          item.originals.push({ seq, role, ...(body && { body }) })
        }
      }
    }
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
    if (!bounded(snapshot.requests, budget.requests)) return null
    let total = 0
    for (const request of snapshot.requests) {
      const { id, turn, step, after, coverage, delta } = request
      if (!positions.has(after) || !bounded(request.parts, expanded ? budget.parts : 128)) return null
      total += request.parts.length
      if (expanded && total > budget.total) return null
      const parts = request.parts.map(({ id, role, source, seq, name, fields, body, compact }) => {
        const part = { role, source }
        if (index(id)) part.id = id
        const row = positions.get(seq)
        if (row && seq <= after) {
          part.seq = seq
          if (index(row.fragmentId)) part.fragmentId = row.fragmentId
        }
        if (role === 'definition' && name === 'read' && Array.isArray(fields)) {
          part.name = name
          part.fields = fields.filter(k => ['file_path', 'offset', 'limit'].includes(k))
        }
        if (expanded) {
          if (name && role === 'definition') part.name = safe.safeName(name)
          if (compact && source === '压缩摘要' && row?.compact === compact && row.kind === 'compaction_replaced') part.compact = compact
          if (body && (role !== 'tool' || row?.kind === 'tool_result_success' && row.body?.id === body.id) && !row?.interrupted) part.body = reference(body)
        }
        return part
      })
      const entry = { id, turn, step, after, coverage, parts }
      if (expanded) {
        if (request.model) entry.model = safe.safeName(request.model)
        if (index(request.contextWindow) && request.contextWindow) entry.contextWindow = request.contextWindow
        const usage = positions.get(request.usageSeq)
        if (index(request.inputTokens) && usage?.kind === 'model_reply' && usage.turn === turn && usage.step === step && usage.seq > after) {
          entry.inputTokens = request.inputTokens
          entry.usageSeq = usage.seq
        }
      }
      if (delta) {
        if (!index(delta.from)) return null
        entry.delta = { from: delta.from }
        for (const key of ['added', 'removed', 'changed', 'kept', 'omitted']) {
          if (!indices(delta[key])) return null
          entry.delta[key] = delta[key].slice()
        }
      }
      if (content.verifiedAdditions === true && request.verified) {
        const { from, added } = request.verified
        if (delta || !index(from) || !Array.isArray(added) || !added.length || added.length > parts.length ||
            !added.every(index)) return null
        entry.verified = { from, added: added.slice() }
      }
      view.requests.push(entry)
    }
  }
  if (expanded) {
    if (Buffer.byteLength(JSON.stringify(view)) > budget.bytes) {
      return { ...view, records: [], requests: [], fragments: [], latestSeq: null, gaps: ['容量已满'], coverage: '有缺口' }
    }
  } else if (Buffer.byteLength(JSON.stringify(view)) > 128 * 1024) {
    return { source, version: 1, records: [], fragments: [], requests: [], latestSeq: null,
      gaps: ['容量已满'], stopped: true, coverage: '有缺口', requestInclusion: '未知' }
  }
  return view
}
