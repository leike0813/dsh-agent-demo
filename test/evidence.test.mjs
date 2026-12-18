import test from 'node:test'
import assert from 'node:assert/strict'
import { added } from '../probe/evidence.mjs'
import { observe } from '../probe/observe.mjs'
import { call, result, event, end } from '../examples/events.mjs'

test('模拟：整批已提交，当前通知看不到未来；会话新增不等于请求包含', () => {
  const session = { id: 's', seq: 0, get surface() { throw Error() } }
  const scope = observe(session, 'A')
  session.seq = 5
  for (const e of [call(0), result(1), event(2, 'request/context'), event(3, 'assistant/message'), end(4)]) {
    session.currentBatchPublication = e
    scope.accept(session, e)
    const view = scope.snapshot()
    assert.equal(view.requestInclusion, '未知')
    assert.equal(view.records.at(-1).batch, true)
    assert.equal(view.changes.length, e.seq === 0 ? 0 : 1)
    if (!e.seq) assert.doesNotMatch(JSON.stringify(view), /晨星拓印|completed/)
    else assert.deepEqual(view.changes[0], { layer: '会话新增', from: 0, to: 1, result: 1 })
  }
  const hidden = observe(session, 'B')
  hidden.accept(session, call(5))
  hidden.accept(session, result(6))
  assert.deepEqual(hidden.snapshot().changes, [])
  assert.doesNotMatch(JSON.stringify(hidden.snapshot()), /晨星拓印/)
})

test('模拟：独立请求边界与包含证据；单端、隐藏、跨任务或跨层不可比', () => {
  const scope = { run: Symbol(), layer: '请求包含', turn: 1, result: 42 }
  // Synthetic, explicitly scoped request inventories; never fed into Host events.
  const position = (seq, ids) => ({ ...scope, seq, present: ids?.includes(scope.result) })
  const a = position(3, [20]), b = position(4, [20, 42])
  assert.equal(b.present, true)
  assert.equal(added(a, b).layer, '请求包含')
  for (const before of [null, position(3), b, { ...a, turn: 2 }, { ...a, run: Symbol() },
    { ...a, result: 20 }, { ...a, layer: '会话新增' }]) assert.equal(added(before, b), null)
  assert.equal(added(b, position(5)), null)
})
