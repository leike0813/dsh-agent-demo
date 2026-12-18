import test from 'node:test'
import assert from 'node:assert/strict'
import { observe } from '../probe/observe.mjs'
import { lines, text, event, call, result, end } from '../examples/events.mjs'

const session = { id: 'PRIVATE-session', seq: 0 }
const trap = () => { throw Error('PRIVATE') }
function run(...events) {
  const scope = observe(session, 'A')
  for (const e of events) scope.accept(session, e)
  return scope.snapshot()
}

test('模拟：先验授权与会话，不碰其他会话或旧事件', () => {
  assert.equal(observe(session), null)
  assert.equal(observe(null, 'A'), null)
  const owner = { ...session, seq: 2 }
  const scope = observe(owner, 'A')
  scope.accept({ ...owner }, { get seq() { return trap() } })
  scope.accept(owner, { seq: 1, get type() { return trap() } })
  scope.accept(owner, { seq: 2, type: 'unknown', get data() { return trap() } })
  assert.deepEqual(scope.snapshot().gaps, [])
  assert.deepEqual(scope.snapshot().records, [])
})

test('模拟：实际获准行以外一律隐藏，不抄路径、链接、调用标识或异常', () => {
  const request = call(0, 'PRIVATE')
  const answer = result(1, 'PRIVATE', false, `PRIVATE https://invalid.example\n${text}`)
  Object.defineProperty(answer.data, 'meta', { get: trap })
  const view = run(request, answer)
  assert.equal(view.records[1].text, lines[1])
  assert.equal(view.records[1].visibility, '局部')
  assert.doesNotMatch(JSON.stringify(view), /PRIVATE|https|陶艺/)
  const broken = run({ get seq() { return trap() } })
  assert.ok(broken.gaps.length)
  assert.doesNotMatch(JSON.stringify(broken), /PRIVATE/)
})

test('模拟：无返回、错误文件、过长、未审核或缺少成功判据，均无片段', () => {
  const ambiguous = result(1)
  delete ambiguous.data.message.isError
  const many = result(1)
  many.data.message.content.push({ type: 'text', text: 'PRIVATE' })
  for (const events of [[call(0)], [call(0, 'c', { file_path: '../课程安排表.txt' }), result(1)],
    [call(0), ambiguous], [call(0), many], [call(0), result(1, 'c', false, text + 'x'.repeat(9000))],
    [call(0), result(1, 'c', false, `2: ${lines[1]}PRIVATE`)], [call(0), result(1, 'c', true)]]) {
    assert.doesNotMatch(JSON.stringify(run(...events)), /晨星拓印|PRIVATE/)
  }
  assert.equal(run(call(0), ambiguous).records[1].outcome, '未确认')
})

test('模拟：直接回答、未决、取消与显式断联不补造成功', () => {
  assert.deepEqual(run(event(0, 'assistant/message', { message: text }), end(1)).actions, [])
  const scope = observe(session, 'A')
  scope.accept(session, call(0))
  assert.equal(scope.snapshot().actions[0].executionStart, '未知')
  scope.disconnect()
  scope.accept(session, result(1))
  assert.equal(scope.snapshot().actions[0].status, '已请求')
  assert.ok(scope.snapshot().gaps.length)
  const cancelled = run(call(0), end(1, 'aborted'))
  assert.equal(cancelled.records[1].end, 'aborted')
  assert.equal(cancelled.actions[0].status, '已请求')
  assert.ok(cancelled.gaps.length)
})

test('模拟：并行逆序返回、重试、同序号重复', () => {
  const view = run(call(0), call(1, 'other'), result(2, 'other'), result(3, 'c', true),
    call(4, 'retry'), result(5, 'retry'), result(5, 'retry'))
  assert.deepEqual(view.actions.map(a => [a.result, a.status]), [[3, '失败'], [2, '成功'], [5, '成功']])
  assert.equal(view.records.length, 6)
  assert.equal(view.records[3].error, '文件未找到')
})

test('模拟：乱序只留元数据，缺失与冲突不猜配', () => {
  const early = run(result(1), call(0))
  assert.equal(early.actions[0].status, '成功')
  const other = result(1)
  other.data.step++
  for (const view of [early, run(result(0)), run(call(0), other), run(call(0), result(1), result(2, 'c', true))]) {
    assert.ok(view.gaps.length)
    assert.doesNotMatch(JSON.stringify(view), /晨星拓印/)
  }
})
