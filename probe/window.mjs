import * as safe from './evidence.mjs'

export const budget = Object.freeze({ requests: 32, parts: 512, total: 2048, activities: 512, perEvent: 32, bytes: 2 * 1024 * 1024 })
const index = n => Number.isSafeInteger(n) && n >= 0

// One store per grant. Keys and values are already screened; neither messages
// nor request options survive here. Never reassign a released page number.
export function library() {
  const entries = new Map(), keys = new Map()
  let units = 0, serial = 0
  function drop(id) {
    const item = entries.get(id)
    units -= item.body.text.length
    entries.delete(id)
    keys.delete(item.key)
  }
  function save(body) {
    if (!body) return
    const key = `${+body.masked}${+body.truncated}${+!!body.quoted}:${body.text}`
    const id = keys.get(key)
    if (id) {
      const entry = entries.get(id)
      entries.delete(id)
      entries.set(id, entry)
      return entry.meta
    }
    const meta = Object.freeze(safe.bodyMeta(body, ++serial))
    keys.set(key, serial)
    entries.set(serial, { key, body, meta })
    units += body.text.length
    while (units > 4 * 1024 * 1024 || entries.size > budget.total) drop(entries.keys().next().value)
    return meta
  }
  function retain(records, requests) {
    const keep = new Set()
    function mark(row) {
      if (!row.body) return
      if (entries.has(row.body.id)) keep.add(row.body.id)
      else {
        delete row.body
        return true
      }
    }
    for (const row of records) {
      mark(row)
      row.originals?.forEach(mark)
      row.activities?.forEach(activity => { if (mark(activity)) activity.partial = true })
    }
    let previous
    for (const request of requests) {
      for (const part of request.parts) if (mark(part)) request.coverage = '局部'
      if (request.coverage !== '完整' || previous?.coverage !== '完整') delete request.delta
      previous = request
    }
    for (const id of entries.keys()) if (!keep.has(id)) drop(id)
  }
  function page(id, page = 0) {
    const entry = entries.get(id)
    if (entry && index(page) && page < entry.meta.pages) return safe.bodyPage(entry.body, page)
  }
  return { save, retain, page }
}

// A summary prices *surface nodes*, not an interval of log sequence numbers.
// A replacement can itself be replaced, so even start > end is legitimate.
function range(data, seq) {
  const { shadowedSeqs: shadowed, omittedSeqs: omitted = [], shadowedRange: span } = data
  if (!Array.isArray(shadowed) || !shadowed.length || shadowed.length > budget.parts ||
      !Array.isArray(omitted) || omitted.length > shadowed.length || shadowed[0] !== span?.start ||
      shadowed.at(-1) !== span.end || !shadowed.every(n => index(n) && n < seq)) return
  const ids = new Set(shadowed)
  if (ids.size !== shadowed.length || !omitted.every(n => ids.has(n)) || new Set(omitted).size !== omitted.length) return
  return { shadowed: shadowed.slice(), omitted: omitted.slice(), ...(data.toolResultLimits && { cut: true }) }
}

export function compactions() {
  let serial = 0, active, pending
  return function inspect(input, before) {
    const { type, seq } = input
    const prior = pending
    pending = undefined
    if (!type.startsWith('compaction/') && !(prior && type === 'user/message')) return
    const data = input.data
    if (type === 'user/message' && prior && prior.seq + 1 === seq && data.role === 'user' &&
        data.source?.kind === 'compact-checkpoint' && data.source.compactionId === active?.key &&
        input.surfaceOp?.op === 'replace' && input.surfaceOp.startSeq === prior.shadowed[0] && input.surfaceOp.endSeq === prior.shadowed.at(-1)) {
      const { sourceEventSeqs } = input
      if (sourceEventSeqs !== undefined) {
        if (!Array.isArray(sourceEventSeqs) || sourceEventSeqs.length > budget.total) return
        const cited = new Set(sourceEventSeqs)
        if (!prior.shadowed.every(seq => cited.has(seq))) return
      }
      const { seq: _, ...details } = prior
      return { ...details, type: 'compaction/replaced' }
    }
    if (type === 'compaction/prune') return { type, compact: ++serial }
    if (!['compaction/start', 'compaction/summary', 'compaction/end'].includes(type)) return
    const key = data.compactionId
    if (typeof key !== 'string' || !key || key.length > 256) return
    if (type === 'compaction/start' || key !== active?.key) {
      active = { key, compact: ++serial, ...(index(data.turn) && { turn: data.turn }), before }
    }
    const event = { type, compact: active.compact, ...(index(active.turn) && { turn: active.turn }) }
    if (type === 'compaction/summary') {
      if (data.llmStreamCall === true) event.auxiliary = true
      const span = range(data, seq)
      if (span) pending = { compact: active.compact, ...(index(active.turn) && { turn: active.turn }),
        ...span, seq, ...(active.before && { before: active.before }) }
    } else if (type === 'compaction/end') {
      if (Object.hasOwn(data, 'error')) event.failed = true
      active = undefined
    }
    return event
  }
}
