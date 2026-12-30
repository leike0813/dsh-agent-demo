import test from 'node:test'
import assert from 'node:assert/strict'
import { observe } from '../probe/observe.mjs'
import { teaching } from '../probe/teaching.mjs'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { lines, text, event, call, result, end } from '../examples/events.mjs'

const session = { id: 'PRIVATE-session', seq: 0 }
const trap = () => { throw Error('PRIVATE') }
const grant = { version: 2, context: true, dialogue: true, verifiedAdditions: true, materials: new Map() }

function workspaceRun() {
  const cwd = resolve('PRIVATE classroom'), file = '试验.txt', path = resolve(cwd, file)
  const root = { targetKey: 'root', displayPath: cwd }, target = { targetKey: 'file', displayPath: path }
  const fs = { processPath: t => t.displayPath, contains: (parent, child) => parent === root && child === target }
  const content = { ...grant, version: 3, workspace: true, scope: { fs, root, cwd } }
  const scope = observe(session, 'control', true, content)
  const view = () => teaching(scope.snapshot(), content)
  let seq = 0
  function add(entry) { scope.accept(session, { ...entry, seq: seq++ }) }
  function assemble(step, messages) {
    const signal = new AbortController().signal
    add(event(0, 'step/start', { step }))
    scope.boundary.prepare({ agent: { session }, turn: 1, step, signal })
    scope.boundary.capture({ sessionId: session.id, signal, messages }, () => true, () => session)
    return view().requests.at(-1)
  }
  add(event(0, 'turn/start'))
  assemble(1, [])
  const args = { file_path: file, offset: 2, limit: 1 }
  add(call(0, 'a', args))
  const exec = { agent: { session }, name: 'read', token: Symbol(), callId: 'a', rootCallId: 'a', arguments: args }
  const line = '强度 32.6 MPa，口令=PRIVATE', body = `<path>${path}</path>\n<type>file</type>\n<content>\n2: ${line}\n\n(End of file - total 2 lines)\n</content>`
  const output = result(0, 'a', false, body)
  output.sourceEventSeqs = [2]
  scope.observed(target, { kind: 'present', version: '1' }, exec)
  scope.executed(exec, { isError: false, value: { path, offset: 2, lines: [{ number: 2, text: line }], totalLines: 2 },
    content: [{ type: 'text', text: body }] })
  return { add, assemble, view, scope, output, content }
}

test('临时指定的区内文件：请求帧、行窗、实际返回与后续主请求各自取证，冲突后撤页', () => {
  const { add, assemble, view, scope, output } = workspaceRun()
  const pending = view().records.at(-1).activities[0]
  assert.equal(pending.state, 'pending')
  assert.equal(pending.body, undefined)
  add(output)
  const returned = view().records.at(-1), activity = returned.activities[0]
  assert.equal(activity.name, '试验.txt')
  assert.equal(activity.state, 'ok')
  assert.equal(activity.offset, 2)
  assert.equal(pending.state, 'pending')
  assert.equal(view().fragments.length, 0)
  const pages = [activity.body.id, returned.body.id]
  for (const id of pages) {
    assert.match(scope.page(id).text, /32\.6 MPa/)
    assert.doesNotMatch(scope.page(id).text, /PRIVATE/)
  }
  const { message } = output.data
  const copy = { ...message, get content() { assert.fail() } }
  const next = assemble(2, [copy, message])
  assert.equal(next.parts[0].body, undefined)
  assert.equal(next.parts[1].body.id, returned.body.id)
  assert.equal(assemble(3, []).parts.length, 0)
  message.content[0].text = '2: 强度'
  const clipped = assemble(4, [message])
  assert.equal(clipped.parts[0].source, '未关联')
  assert.equal(clipped.parts[0].body, undefined)
  assert.doesNotMatch(JSON.stringify(view()), /PRIVATE/)
  add(result(0, 'a'))
  assert.ok(view().gaps.length)
  assert.ok(view().records.every(r => !r.activities && !r.body))
  assert.deepEqual(view().requests, [])
  for (const id of pages) assert.equal(scope.page(id), undefined)
})

test('活动只随原调用留在窗口，错误来源不能关联，重复通知不重复入列', () => {
  for (const mismatch of [true, false]) {
    const { add, view, scope, output } = workspaceRun()
    if (mismatch) output.sourceEventSeqs = [1]
    add(output)
    if (mismatch) {
      assert.ok(view().gaps.length)
      assert.ok(view().records.every(r => !r.activities))
      continue
    }
    scope.accept(session, { ...output, seq: 3 })
    const item = view().records.at(-1)
    assert.deepEqual(view().gaps, [])
    for (let i = 0; i < 127; i++) add(event(0, 'step/start', { step: i + 2 }))
    const current = view()
    assert.equal(current.windowed, true)
    assert.equal(current.records[0].kind, 'unattributed')
    assert.ok(current.records.every(r => !r.activities))
    assert.equal(scope.page(item.activities[0].body.id), undefined)
    assert.equal(scope.page(item.body.id), undefined)
  }
})

test('单轮并行工具跨越回看窗口，滑出的配对不连线，也不撤回本次请求', () => {
  const scope = observe(session, 'control', true, grant)
  let seq = 0
  const add = item => scope.accept(session, { ...item, seq: seq++ })
  add(event(0, 'turn/start')); add(event(0, 'step/start'))
  const results = []
  for (let i = 0; i < 70; i++) add(call(0, `op${i}`))
  for (let i = 69; i >= 0; i--) {
    const returned = result(0, `op${i}`)
    results.push(returned.data.message)
    add(returned)
  }
  add(event(0, 'step/end')); add(event(0, 'step/start', { step: 2 }))
  const signal = new AbortController().signal
  scope.boundary.prepare({ agent: { session }, turn: 1, step: 2, signal })
  scope.boundary.capture({ sessionId: session.id, messages: results, signal }, () => true, () => session)
  const view = teaching(scope.snapshot(), grant)
  assert.deepEqual(view.gaps, [])
  assert.equal(view.windowed, true)
  assert.equal(view.requests.at(-1).coverage, '局部')
  assert.ok(view.requests.at(-1).parts.some(part => part.source === '工具返回'))
  assert.ok(view.requests.at(-1).parts.some(part => part.source === '未关联'))
  const records = new Map(view.records.map(r => [r.seq, r]))
  for (const part of view.requests.at(-1).parts) {
    assert.equal(part.body, undefined)
    if (part.seq === undefined) assert.equal(part.source, '未关联')
    else assert.equal(records.get(records.get(part.seq).requestSeq).kind, 'tool_request')
  }
})

test('压缩事件重复通知不重复入列，真实裁剪与失败均不改写成摘要或提问', () => {
  const scope = observe(session, 'control', true, grant)
  const lifecycle = { compactionId: 'PRIVATE-id', turn: null }
  for (const item of [event(0, 'compaction/start', lifecycle), event(1, 'compaction/end', { ...lifecycle, error: 'PRIVATE' }),
    event(2, 'compaction/prune'), event(3, 'compaction/start', { ...lifecycle, compactionId: 'second' })]) {
    scope.accept(session, item)
    const revision = scope.revision
    scope.accept(session, item)
    assert.equal(scope.revision, revision)
  }
  const view = teaching(scope.snapshot(), grant)
  assert.deepEqual(view.records.map(r => r.compact), [1, 1, 2, 3])
  assert.equal(view.records[1].failed, true)
  assert.equal(view.records[2].kind, 'compaction_prune')
  assert.doesNotMatch(JSON.stringify(view), /PRIVATE|prompt_received|compaction_replaced|compaction_summary/)
})

test('工具裁剪的同标识替换不是第二次返回，不得把原材料正文带入裁剪版本', () => {
  const hash = createHash('sha256').update('温度 32.6 ℃').digest('hex')
  const materials = new Map([['sample.txt', { alias: '实验记录', lines: new Map([[1, hash]]) }]])
  const content = { ...grant, materials }, scope = observe(session, 'control', true, content)
  const output = result(3, 'a', false, '1: 温度 32.6 ℃')
  const clipped = result(5, 'a', false, '已裁剪')
  clipped.surfaceOp = { op: 'replace', startSeq: 3, endSeq: 3 }
  clipped.sourceEventSeqs = [3]
  Object.defineProperty(clipped.data.message, 'content', { get: () => assert.fail('不读取未获准的裁剪版本') })
  for (const row of [event(0, 'turn/start'), event(1, 'step/start'), call(2, 'a', { file_path: 'sample.txt' }), output,
    event(4, 'compaction/prune', { shadowedRange: { start: 3, end: 3 }, shadowedSeqs: [3] }), clipped,
    event(6, 'step/end'), event(7, 'step/start', { step: 2 })]) scope.accept(session, row)
  const signal = new AbortController().signal
  scope.boundary.prepare({ agent: { session }, signal, turn: 1, step: 2 })
  scope.boundary.capture({ sessionId: session.id, signal, messages: [clipped.data.message] }, () => true, () => session)
  const view = teaching(scope.snapshot(), content)
  assert.deepEqual(view.gaps, [])
  assert.equal(view.records.filter(row => row.kind === 'tool_result_success').length, 1)
  assert.equal(scope.page(view.records.find(row => row.seq === 3).body.id).text, '1: 温度 32.6 ℃')
  assert.deepEqual(view.requests[0].parts, [{ role: 'tool', source: '未关联' }])
})

test('连续超过旧事件、工具、记录与请求上限后，滑窗仍能阅读，过期编号不能串页', () => {
  const scope = observe(session, 'control', true, grant)
  let seq = 0, first, turn = 0, previous = 0
  function emit(type, data = {}) {
    scope.accept(session, { seq: seq++, type, data: { ...data, turn, step: 1 } })
  }
  for (turn = 1; turn <= 48; turn++) {
    emit('turn/start')
    emit('step/start')
    const q = prompt(`工程题 ${turn}`).data
    scope.accept(session, { type: 'user/message', data: q, seq: seq++ })
    const signal = new AbortController().signal
    scope.boundary.prepare({ agent: { session }, turn, step: 1, signal })
    const messages = Array.from({ length: turn === 37 ? 513 : 132 }, () => ({ role: 'user', source: { kind: 'runtime-context' } }))
    messages.push(q)
    assert.equal(scope.boundary.capture({ sessionId: session.id, messages, signal }, () => true, () => session), true)
    emit('tool/call', call(0, 'check').data)
    const returned = result(0, 'check').data
    Object.defineProperty(returned.message, 'content', { get: () => assert.fail('未授权的结果') })
    emit('tool/result', returned)
    emit('step/end')
    emit('turn/end', { reason: { kind: 'completed' } })
    const view = teaching(scope.snapshot(), grant)
    assert.equal(view.stopped, false)
    assert.deepEqual(view.gaps, [])
    assert.ok(scope.revision > previous)
    previous = scope.revision
    assert.ok(view.records.length <= 128 && view.requests.length <= 32)
    assert.equal(view.requests[0].delta ?? view.requests[0].verified, undefined)
    const latest = view.requests.at(-1)
    assert.equal(latest.id, turn)
    assert.equal(view.records.at(-3).call, turn)
    assert.equal(view.records.at(-3).body, undefined)
    if (turn === 37) {
      assert.equal(latest.coverage, '局部')
      assert.equal(latest.parts.length, 0)
      continue
    }
    if (turn === 38) assert.equal(latest.delta ?? latest.verified, undefined)
    assert.equal(latest.parts.length, 133)
    const body = latest.parts.at(-1).body
    assert.equal(scope.page(body.id).text, `工程题 ${turn}`)
    assert.equal(scope.page(body.id, body.pages), undefined)
    if (turn === 1) first = body.id
    if (turn === 48) {
      assert.equal(view.windowed, true)
      assert.equal(scope.page(first), undefined)
      assert.equal(view.latestSeq, seq - 1)
      scope.disconnect()
      assert.equal(scope.page(body.id), undefined)
    }
  }
})

test('获准工具正文只随确实纳入的同一对象出现，冲突立即撤回，下一轮不跨缺口对照', () => {
  const hash = createHash('sha256').update('测量 32.6 MPa').digest('hex')
  const materials = new Map([['sample.txt', { alias: '测试记录', lines: new Map([[1, hash]]) }]])
  const content = { ...grant, materials }, scope = observe(session, 'control', true, content)
  let seq = 0
  const add = item => scope.accept(session, { ...item, seq: seq++ })
  const view = () => teaching(scope.snapshot(), content)
  function request(turn, step, messages) {
    const signal = new AbortController().signal
    add(event(0, 'step/start', { turn, step }))
    scope.boundary.prepare({ agent: { session }, signal, turn, step })
    scope.boundary.capture({ sessionId: session.id, signal, messages }, () => true, () => session)
    return view().requests.at(-1)
  }
  add(event(0, 'turn/start'))
  const first = request(1, 1, [])
  add(call(0, 'a', { file_path: 'sample.txt' }))
  const output = result(0, 'a', false, '1: 测量 32.6 MPa\n2: PRIVATE')
  add(output)
  const pageId = view().records.at(-1).body.id
  assert.equal(scope.page(pageId).text, '1: 测量 32.6 MPa')
  assert.deepEqual(first.parts, [])
  const unlinked = { ...output.data.message, get content() { assert.fail() } }
  const second = request(1, 2, [unlinked, output.data.message])
  assert.equal(second.parts[0].body, undefined)
  assert.equal(second.parts[1].body.id, pageId)
  assert.deepEqual(second.verified.added, [second.parts[1].id])
  add(result(0, 'a'))
  assert.ok(view().gaps.length)
  assert.equal(scope.page(pageId), undefined)
  assert.deepEqual(view().requests, [])
  add(event(0, 'turn/start', { turn: 2 }))
  const recovered = request(2, 1, [])
  assert.equal(recovered.id, 3)
  assert.equal(recovered.delta ?? recovered.verified, undefined)
  assert.deepEqual(view().gaps, [])
})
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
