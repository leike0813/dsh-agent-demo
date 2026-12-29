import test from 'node:test'
import assert from 'node:assert/strict'
import { observe } from '../probe/observe.mjs'
import { createHash } from 'node:crypto'
import { lines, text, event, call, result, end } from '../examples/events.mjs'

const session = { id: 'PRIVATE-session', seq: 0 }
const trap = () => { throw Error('PRIVATE') }
const prompt = text => event(0, 'user/message', { role: 'user', source: { kind: 'user-rpc' }, content: [{ type: 'text', text }] })
const answer = (seq, text) => event(seq, 'assistant/message', { message: { role: 'assistant', source: { kind: 'model' },
  content: [{ type: 'reasoning', get text() { return trap() } }, { type: 'text', text }] } })

test('公开问答保留专业术语、数量和公式，不读取私有段', () => {
  for (const [q, a] of [['七加四等于几？', '11'], ['试件 123456，如何求应力？', 'σ = F/A = 32.6 MPa\n提高了 12.4%。']]) {
    const scope = observe(session, 'control', true, { dialogue: true })
    scope.accept(session, prompt(q)); scope.accept(session, answer(1, a))
    assert.deepEqual(scope.snapshot().records.map(r => r.fragment.text), [q, a])
    assert.deepEqual(scope.snapshot().gaps, [])
  }
})

test('同条公开消息跨块脱敏后才裁切；附件、未知字段和推理不取值', () => {
  const scope = observe(session, 'control', true, { dialogue: true })
  const split = prompt('复核 api_ke')
  split.data.content.push({ type: 'text', text: 'y=PRIVATE，结果 32.6 MPa' },
    { type: 'image', get data() { return trap() } }, { type: 'text', hidden: true, get text() { return trap() } })
  scope.accept(session, split)
  scope.accept(session, answer(1, '好'.repeat(500) + ' https://private.invalid/path'))
  const { records, gaps } = scope.snapshot()
  assert.deepEqual(gaps, [])
  assert.ok(records.every(r => r.fragment.partial))
  assert.match(records[0].fragment.text, /32\.6 MPa/)
  assert.doesNotMatch(JSON.stringify(records), /private|https?:/i)
})

test('历史、未展示的消息和运行环境不封锁普通回答，独立数字不拼接', () => {
  for (const hidden of ['prior', 'user', 'runtime', 'malformed']) {
    const owner = { ...session, seq: hidden === 'prior' ? 1 : 0, get surface() { return trap() } }
    const scope = observe(owner, 'control', true, { dialogue: true })
    if (hidden === 'user') scope.accept(owner, prompt('过长'.repeat(18000)))
    if (hidden === 'malformed') {
      const input = prompt('')
      input.data.content = [{ type: 'text', get text() { return trap() } }]
      scope.accept(owner, input)
    }
    if (hidden === 'runtime') scope.accept(owner, { seq: 0, type: 'user/message', data: {
      role: 'user', source: { kind: 'runtime-context' }, get content() { return trap() } } })
    scope.accept(owner, { ...prompt('上一轮结果是多少？'), seq: 1 })
    scope.accept(owner, answer(2, '42'))
    assert.equal(scope.snapshot().records.at(-1).fragment.text, '42')
    assert.doesNotMatch(JSON.stringify(scope.snapshot()), /过长/)
    assert.deepEqual(scope.snapshot().gaps, [])
  }
  const scope = observe(session, 'control', true, { dialogue: true })
  scope.accept(session, prompt('123')); scope.accept(session, { ...prompt('456'), seq: 1 })
  assert.deepEqual(scope.snapshot().records.map(r => r.fragment.text), ['123', '456'])
  for (const source of [{ kind: 'latest-reminder' }, { kind: 'unknown' }, { kind: 'user-rpc', principal: 'other' }]) {
    const run = observe(session, 'control', true, { dialogue: true })
    run.accept(session, prompt('1 加 2？'))
    run.accept(session, { type: 'user/message', seq: 1, data: { role: 'user', source, get content() { return trap() } } })
    run.accept(session, answer(2, '3'))
    assert.equal(run.snapshot().records.at(-1).fragment?.text, source.principal ? undefined : '3')
    assert.deepEqual(run.snapshot().gaps, [])
  }
})

test('材料按原行核验后脱敏；工具后总结独立显示，不证明成功，冲突撤回', () => {
  const file_path = 'sample.txt', value = '压力 123456 Pa，路径 /home/PRIVATE/report.csv', alias = '实验记录'
  const lines = new Map([[3, createHash('sha256').update(value).digest('hex')]])
  const materials = new Map([[file_path, { alias, lines }]])
  for (const body of [`3: ${value}`, `2: ${value}`, '3: PRIVATE', `3: ${value}\n3: PRIVATE`, null]) {
    const scope = observe(session, 'control', true, { dialogue: true, materials })
    for (const e of [prompt('请读取材料'), call(1, 'c', { file_path, offset: 3, limit: 1 }),
      result(2, 'c', !body, body), answer(3, '按公式 σ = F/A 计算。')]) scope.accept(session, e)
    const view = scope.snapshot()
    assert.deepEqual(view.records[1].read, { alias, offset: 3, limit: 1 })
    if (body === `3: ${value}`) assert.match(view.records[2].fragment.text, /^3: 压力 123456 Pa/)
    else assert.equal(view.records[2].fragment, undefined)
    if (!body) assert.equal(view.records[2].error, '文件未找到')
    assert.doesNotMatch(JSON.stringify(view), /PRIVATE|sample|report/)
    assert.match(view.records[3].fragment.text, /σ = F\/A/)
    scope.accept(session, result(4, 'c'))
    assert.doesNotMatch(JSON.stringify(scope.snapshot()), /压力|实验记录|公式/)
  }
})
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
