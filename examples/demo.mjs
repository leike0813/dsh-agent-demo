import { observe } from '../probe/observe.mjs'
import { call, result, end } from './events.mjs'

for (const material of ['A', 'B']) {
  const session = { id: material, seq: 0 }
  const scope = observe(session, material)
  const missing = material === 'B'
  for (const e of [call(0), result(1, 'c', missing, missing ? '' : undefined), end(2)]) {
    scope.accept(session, e)
    const view = scope.snapshot()
    const row = view.records.at(-1), action = view.actions[0]
    const change = view.changes.find(item => item.to === row.seq)
    console.log(`[${view.source} ${material} #${row.seq}]`, row.end ? '轮次结束' : action.status,
      row.error ?? row.text ?? '', change ? `${change.layer}（#${change.from} → #${change.to}，${row.visibility}）` : '',
      `后续请求包含：${view.requestInclusion}`)
  }
}
