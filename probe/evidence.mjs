// Positions describe presence of ONE identified result, not a diff of arbitrary text.
export function added(before, after) {
  if (!before || !after || !before.run || before.run !== after.run ||
      before.turn !== after.turn || before.layer !== after.layer ||
      before.result !== after.result || !Number.isSafeInteger(before.seq) ||
      !Number.isSafeInteger(after.seq) || before.seq >= after.seq ||
      before.present !== false || after.present !== true) return null
  return { layer: after.layer, from: before.seq, to: after.seq, result: after.result }
}

export function evidence(records, actions, gaps) {
  const changes = []
  // One snapshot belongs to exactly one authorization epoch. Compare log membership
  // by source sequence, never the mutable surface at notification time.
  const run = Symbol()
  const positions = new Map(records.map(row => [row.seq, row]))
  for (const action of actions) {
    const request = positions.get(action.request), result = positions.get(action.result)
    if (gaps.length || !request || !result?.text || action.status !== '成功') continue
    const scope = { run, turn: request.turn, layer: '会话新增', result: result.seq }
    const change = added({ ...scope, seq: request.seq, present: false },
      { ...scope, seq: result.seq, present: true })
    if (change) changes.push(change)
  }
  return { changes, requestInclusion: '未知', coverage: gaps.length ? '有缺口' : '局部' }
}
