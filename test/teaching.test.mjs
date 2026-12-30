import test from 'node:test'
import assert from 'node:assert/strict'
import { teaching } from '../probe/teaching.mjs'
import { observe } from '../probe/observe.mjs'
import { lines, event, call, result, end } from '../examples/events.mjs'

const owner = { id: 'PRIVATE-session', seq: 0 }
const full = { version: 2, context: true, dialogue: true, materials: new Map(), verifiedAdditions: true }

test('工作区协议只投影已配对的安全活动，单项未确认不撤回其他结果或升级旧许可', () => {
  const content = { ...full, version: 3, workspace: true }
  const scope = observe(owner, 'control', true, content)
  const uncertain = result(4, 'b')
  delete uncertain.data.message.isError
  for (const entry of [event(0, 'turn/start'), call(1, 'a'), result(2, 'a', true), call(3, 'b'), uncertain, call(5, 'c'), end(6)]) {
    scope.accept(owner, entry)
  }
  const snapshot = scope.snapshot()
  const row = snapshot.records[2]
  Object.assign(row.activities[0], { path: 'PRIVATE', name: '../PRIVATE', body: { id: 1, pages: 1, masked: false, truncated: false } })
  const view = teaching(snapshot, content)
  assert.deepEqual(view.gaps, [])
  assert.equal(view.records[2].kind, 'tool_result_failure')
  assert.equal(view.records[2].activities[0].body, undefined)
  assert.equal(view.records[4].kind, 'tool_result_unknown')
  assert.equal(view.records[4].requestSeq, 3)
  assert.equal(view.records[5].activities[0].state, 'pending')
  assert.equal(view.records[6].missingPendingResult, true)
  assert.doesNotMatch(JSON.stringify(view), /PRIVATE/)
  assert.equal(teaching(snapshot, full), null)
  assert.equal(teaching(snapshot, { ...content, workspace: false }), null)
  assert.equal(observe(owner, 'control', true, { ...content, materials: new Map([['x', {}]]) }), null)
  row.activities[0].replaces = 999
  assert.equal(teaching(snapshot, content), null)
  scope.accept(owner, event(7, 'turn/start', { turn: 2 }))
  assert.equal(teaching(scope.snapshot(), content).records[2].kind, 'tool_result_failure')
})

function recording() {
  const scope = observe(owner, 'control', true, full)
  let seq = 0, step = 0
  function emit(type, data, extra) {
    const item = { seq: seq++, type, data, ...extra }
    scope.accept(owner, item)
    return item.seq
  }
  function assemble(messages) {
    const position = { turn: 1, step: ++step }, signal = new AbortController().signal
    emit('step/start', position)
    scope.boundary.prepare({ ...position, signal, agent: { session: owner } })
    scope.boundary.capture({ sessionId: owner.id, signal, messages }, () => true, () => owner)
  }
  const prompt = { role: 'user', source: { kind: 'user-rpc' }, content: [{ type: 'text', text: '请计算' }] }
  const model = { role: 'assistant', source: { kind: 'model' }, content: [{ type: 'text', text: '测量 32.6 MPa' }] }
  emit('turn/start', { turn: 1 })
  const question = emit('user/message', prompt)
  assemble([prompt])
  const reply = emit('assistant/message', { turn: 1, step, message: model, usage: { inputTokens: 8, cacheWriteTokens: 7 } })
  emit('step/end', { turn: 1, step })
  const view = () => teaching(scope.snapshot(), full)
  return { emit, question, reply, scope, view, assemble, model, prompt }
}

test('压缩对照只基于实际替换，保留范围、遗漏和引用状态，独立等候后续主调用', () => {
  const { emit, question, reply, view, assemble, scope, model } = recording()
  const before = view().requests.at(-1)
  assert.equal(before.inputTokens, 15)
  assert.equal(before.usageSeq, reply)
  const lifecycle = { turn: 1, compactionId: 'PRIVATE-id' }
  const shadowedSeqs = [question, reply], shadowedRange = { start: question, end: reply }
  emit('compaction/start', lifecycle)
  let reads = 0
  emit('compaction/summary', { ...lifecycle, shadowedRange, shadowedSeqs, omittedSeqs: [reply], llmStreamCall: true,
    toolResultLimits: { thresholdChars: 3, headChars: 1, tailChars: 1 }, get rawOutput() { reads++ }, get summary() { reads++ } })
  assert.equal(view().records.at(-1).auxiliary, true)
  assert.equal(view().requests.length, 1)
  const checkpoint = { role: 'user', source: { kind: 'compact-checkpoint', compactionId: lifecycle.compactionId },
    content: [{ type: 'text', text: '<compacted-summary>应力测量</compacted-summary><recent-messages>PRIVATE</recent-messages>' }] }
  const checkpointSeq = emit('user/message', checkpoint, { surfaceOp: { op: 'replace', startSeq: question, endSeq: reply }, sourceEventSeqs: shadowedSeqs })
  emit('compaction/end', lifecycle)
  const pending = view()
  assert.deepEqual(pending.requests, [before])
  const operation = pending.records.at(-2)
  assert.equal(operation.kind, 'compaction_replaced')
  assert.equal(operation.before, before.id)
  assert.deepEqual(operation.shadowed, [question, reply])
  assert.deepEqual(operation.omitted, [reply])
  assert.ok(operation.cut && operation.quoted)
  assert.equal(scope.page(operation.originals[1].body.id).text, '测量 32.6 MPa')
  assert.equal(scope.page(operation.body.id).text, '应力测量')
  assert.equal(reads, 0)
  assert.equal(pending.records.filter(row => row.kind === 'prompt_received').length, 1)
  const secondId = 'PRIVATE-next'
  emit('compaction/start', { compactionId: secondId, turn: null })
  emit('compaction/summary', { compactionId: secondId, shadowedRange: { start: checkpointSeq, end: checkpointSeq }, shadowedSeqs: [checkpointSeq] })
  const next = { ...checkpoint, source: { ...checkpoint.source, compactionId: secondId } }
  emit('user/message', next, { surfaceOp: { op: 'replace', startSeq: checkpointSeq, endSeq: checkpointSeq } })
  emit('compaction/end', { compactionId: secondId, turn: null })
  assert.equal(view().records.at(-2).before, undefined)
  assemble([next, model])
  const completed = view(), latest = completed.requests.at(-1)
  assert.equal(completed.requests.length, 2)
  assert.equal(latest.parts[0].source, '压缩摘要')
  assert.equal(latest.parts[0].compact, completed.records.at(-3).compact)
  assert.notEqual(latest.parts[0].compact, operation.compact)
  assert.equal(latest.delta ?? latest.verified, undefined)
  assert.equal(latest.parts[1].seq, reply)
  assert.doesNotMatch(JSON.stringify(completed), /PRIVATE|rawOutput|应力测量/)
})

test('失败、取消、裁剪及证据不符不生成替换记录或跨界普通差异', () => {
  for (const kind of ['cancel', 'prune', 'source', 'between', 'range', 'cited']) {
    const { emit, question, view, assemble } = recording()
    const compactionId = 'PRIVATE-op', event = { compactionId, turn: 1 }
    if (kind === 'prune') emit('compaction/prune', {})
    else {
      emit('compaction/start', event)
      if (kind !== 'cancel') {
        emit('compaction/summary', { compactionId, shadowedRange: { start: question, end: question }, shadowedSeqs: [question] })
        if (kind === 'between') emit('unrelated', {})
        emit('user/message', { role: 'user', source: { kind: 'compact-checkpoint', compactionId: kind === 'source' ? 'mismatch' : compactionId } },
          { surfaceOp: { op: 'replace', startSeq: question, endSeq: kind === 'range' ? 123 : question }, sourceEventSeqs: kind === 'cited' ? [] : [question] })
      }
      emit('compaction/end', { ...event, error: 'PRIVATE' })
      assert.equal(view().records.at(-1).failed, true)
    }
    assemble([])
    const current = view()
    assert.ok(!current.records.some(row => row.kind === 'compaction_replaced'))
    assert.equal(current.requests[1].delta ?? current.requests[1].verified, undefined)
    assert.doesNotMatch(JSON.stringify(current), /PRIVATE/)
  }
})
function run(material, ...events) {
  const scope = observe(owner, material)
  for (const e of events) scope.accept(owner, e)
  return teaching(scope.snapshot())
}

test('内容引用只来自当前授权；超出 UTF-8 总预算时整包撤回', () => {
  const content = { version: 1, dialogue: true, context: false, materials: new Map() }
  const scope = observe(owner, 'control', true, content)
  const emit = seq => scope.accept(owner, event(seq, 'user/message', { role: 'user', source: { kind: 'user' },
    content: [{ type: 'text', text: '请'.repeat(513) }] }))
  emit(0)
  assert.equal(teaching(scope.snapshot()), null)
  const first = teaching(scope.snapshot(), content)
  assert.equal(first.records[0].fragmentId, first.fragments[0].id)
  assert.equal(first.fragments[0].text.length, 512)
  assert.equal(first.fragments[0].partial, true)
  for (let i = 1; i < 95; i++) emit(i)
  const full = teaching(scope.snapshot(), content)
  assert.ok(full.stopped && full.gaps.includes('容量已满'))
  assert.deepEqual(full.fragments, [])
  assert.deepEqual(full.records, [])
})

test('局部新增仅投影协商过的编号，旧端不收到扩展字段', () => {
  const content = { version: 1, dialogue: false, context: true, materials: new Map() }
  const scope = observe(owner, 'control', true, content)
  const old = { role: 'user' }
  for (const step of [1, 2]) {
    const pos = { turn: 1, step }, signal = new AbortController().signal
    if (step === 1) scope.accept(owner, event(0, 'turn/start'))
    scope.accept(owner, event(step * 2 - 1, 'step/start', pos))
    const data = { role: 'user', source: { kind: 'user' } }
    scope.accept(owner, { seq: step * 2, type: 'user/message', data })
    scope.boundary.prepare({ ...pos, signal, agent: { session: owner } })
    scope.boundary.capture({ sessionId: owner.id, signal, messages: [old, data] }, () => true, () => owner)
  }
  const snapshot = scope.snapshot(), request = snapshot.requests[1]
  request.verified.raw = 'PRIVATE'
  assert.equal(teaching(snapshot, content).requests[1].verified, undefined)
  const view = teaching(snapshot, { ...content, verifiedAdditions: true })
  assert.deepEqual(view.requests[1].verified, { from: 1, added: [request.parts[1].id] })
  request.verified.added = [{ raw: 'PRIVATE' }]
  assert.equal(teaching(snapshot, { ...content, verifiedAdditions: true }), null)
})

test('模拟：轮次和步骤按实出现，不读正文、不推断输入所属轮次', () => {
  const secret = { get content() { throw Error('PRIVATE') } }
  const view = run('control', event(0, 'turn/start'), event(1, 'step/start'),
    event(2, 'user/message', { source: { kind: 'context' } }),
    event(3, 'user/message', { source: { kind: 'user' }, message: secret }),
    event(4, 'request/context'), event(5, 'assistant/message', { message: secret }),
    event(6, 'step/end'), event(6, 'step/end'), end(7),
    event(8, 'turn/start', { turn: 2 }), event(9, 'step/start', { turn: 2, step: 3 }))
  assert.deepEqual(view.records.map(r => [r.seq, r.kind]), [
    [0, 'turn_started'], [1, 'step_started'], [3, 'prompt_received'], [5, 'model_reply'],
    [6, 'step_ended'], [7, 'turn_ended'], [8, 'turn_started'], [9, 'step_started'],
  ])
  assert.equal(view.records[2].turn, undefined)
  assert.equal(view.latestSeq, 9)
  assert.equal(view.source, '模拟')
  assert.equal(teaching(observe(owner, 'control', true).snapshot()).source, '实测')
  assert.deepEqual(view.gaps, [])
  assert.equal(teaching(null), null)
})

test('Web 提问只认本机所有者的用户来源，不读取消息正文', () => {
  const prompt = (seq, source, role = 'user') => ({ seq, type: 'user/message', data: {
    role, source, get content() { throw Error('PRIVATE') },
  } })
  const web = { kind: 'user-rpc' }
  const view = run('B', prompt(0, web), prompt(1, { ...web, principal: { kind: 'guest' } }),
    prompt(2, { kind: 'unknown' }), prompt(3, web, 'assistant'), prompt(4, undefined))
  assert.deepEqual(view.records.map(r => [r.seq, r.kind]), [[0, 'prompt_received']])
  assert.deepEqual(view.gaps, [])
})

test('模拟：固定请求不带未来状态；仅返回位置有获准行和同次会话新增', () => {
  const scope = observe(owner, 'A')
  scope.accept(owner, call(0, 'PRIVATE-id'))
  const before = teaching(scope.snapshot())
  for (const e of [result(1, 'PRIVATE-id'), event(2, 'step/start', { step: 2 }),
    event(3, 'assistant/message', { step: 2 }), end(4)]) scope.accept(owner, e)
  const after = teaching(scope.snapshot())
  assert.deepEqual(after.records[0], before.records[0])
  assert.equal(before.records[0].schedule, true)
  assert.deepEqual(after.records.map(r => r.kind), ['tool_request', 'tool_result_success', 'next_step', 'model_reply', 'turn_ended'])
  assert.doesNotMatch(JSON.stringify(before), /晨星拓印|成功|失败|added|result|PRIVATE/)
  assert.doesNotMatch(JSON.stringify(after), /PRIVATE|陶艺|\.txt/)
  const returned = after.records[1]
  assert.equal(returned.schedule, true)
  assert.equal(returned.requestSeq, 0)
  assert.equal(returned.text, lines[1])
  assert.equal(returned.added, true)
  assert.equal(after.requestInclusion, '未知')
  const tampered = scope.snapshot()
  const withdrawn = teaching({ ...tampered, changes: [] })
  assert.ok(!JSON.stringify(withdrawn).includes(lines[1]))
  assert.equal(withdrawn.records[1].added, undefined)
  tampered.records[1].text = 'PRIVATE'
  assert.equal(teaching(tampered).records[1].text, undefined)
  tampered.gaps.push('PRIVATE')
  assert.doesNotMatch(JSON.stringify(teaching(tampered)), /PRIVATE|added/)
})

test('模拟：两次失败仍能正常结束；无明确错误码不推断原因', () => {
  const failure = result(3, 'retry', true)
  failure.data.error.code = 'PRIVATE'
  const view = run('B', call(0), result(1, 'c', true), call(2, 'retry'), failure, end(4))
  assert.deepEqual(view.records.map(r => [r.kind, r.call]), [
    ['tool_request', 1], ['tool_result_failure', 1], ['tool_request', 2], ['tool_result_failure', 2], ['turn_ended', undefined],
  ])
  assert.equal(view.records[1].error, '文件未找到')
  assert.equal(view.records[3].error, undefined)
  assert.doesNotMatch(JSON.stringify(view), /晨星拓印|PRIVATE|added/)
})

test('模拟：匿名和课表请求统一编号，反序按调用配对，去重并撤回冲突', () => {
  const scope = observe(owner, 'A')
  for (const e of [call(0, 'other', { file_path: 'PRIVATE' }), result(1, 'other'), call(2),
    call(3, 'parallel'), result(4, 'parallel', true), result(5), result(5)]) scope.accept(owner, e)
  const before = teaching(scope.snapshot())
  assert.deepEqual(before.records.map(r => [r.call, r.requestSeq, r.schedule]), [
    [1, undefined, undefined], [1, 0, undefined], [2, undefined, true], [3, undefined, true], [3, 3, true], [2, 2, true],
  ])
  assert.equal(before.records.at(-1).text, lines[1])
  scope.accept(owner, result(6, 'c', true))
  const after = teaching(scope.snapshot())
  assert.equal(after.records.find(r => r.seq === 5).kind, 'unattributed')
  assert.equal(after.latestSeq, 4)
  assert.deepEqual(after.records.filter(r => r.call).map(r => r.call), [1, 1, 3, 3])
  assert.deepEqual(after.records.filter(r => r.schedule).map(r => r.seq), [3, 4])
  assert.doesNotMatch(JSON.stringify(after), /晨星拓印|PRIVATE|added/)
  scope.accept(owner, call(7, 'other'))
  const withdrawn = teaching(scope.snapshot())
  assert.deepEqual(withdrawn.records.filter(r => r.call).map(r => r.call), [3, 3])
  assert.doesNotMatch(JSON.stringify(withdrawn), /tool_result_success/)
})

test('模拟：非课表调用只显示请求和配对状态，返回本身不能授权详情', () => {
  for (const material of ['control', 'A', 'B']) {
    const scope = observe(owner, material)
    const request = call(0, 'PRIVATE')
    if (material !== 'control') request.data.name = 'PRIVATE-tool'
    for (const e of [request, call(1, 'retry', { file_path: 'PRIVATE' }), result(2, 'retry', true),
      result(3, 'PRIVATE'), result(3, 'PRIVATE')]) scope.accept(owner, e)
    const snapshot = scope.snapshot()
    Object.assign(snapshot.records[2], { schedule: true, error: '文件未找到' })
    Object.assign(snapshot.records[3], { schedule: true, visibility: '局部', text: lines[1] })
    snapshot.changes.push({ layer: '会话新增', from: 0, to: 3, result: 3 })
    const view = teaching(snapshot)
    assert.deepEqual(view.gaps, [])
    assert.deepEqual(view.records.map(r => [r.kind, r.call, r.requestSeq]), [
      ['tool_request', 1, undefined], ['tool_request', 2, undefined],
      ['tool_result_failure', 2, 1], ['tool_result_success', 1, 0],
    ])
    assert.ok(view.records.every(r => r.visibility === '隐藏'))
    assert.doesNotMatch(JSON.stringify(view), /PRIVATE|晨星拓印|schedule|text|error|added|name|arguments/)
  }
})

test('模拟：乱序与失配不连线；可确认成功但不可见时不补正文', () => {
  const mismatch = result(1)
  mismatch.data.message.source.callId = 'PRIVATE'
  for (const view of [run('A', result(1), call(0)), run('control', result(1), call(0)),
    run('A', result(0)), run('A', call(0), mismatch)]) {
    assert.ok(view.gaps.length)
    const orphan = view.records.find(r => r.kind === 'unattributed')
    assert.ok(orphan)
    assert.equal(orphan.call, undefined)
    assert.doesNotMatch(JSON.stringify(view), /晨星拓印|PRIVATE|added|requestSeq/)
  }
  for (const [material, returned, visibility] of [['B', result(1), '隐藏'], ['A', result(1, 'c', false, 'x'.repeat(8193)), '截断']]) {
    const view = run(material, call(0), returned)
    assert.equal(view.records[1].kind, 'tool_result_success')
    assert.equal(view.records[1].visibility, visibility)
    assert.doesNotMatch(JSON.stringify(view), /晨星拓印|added/)
  }
})

test('模拟：断联或序号缺口只保留单条可信事实，停止后不补历史', () => {
  const scope = observe(owner, 'A')
  scope.accept(owner, call(0))
  scope.accept(owner, result(1))
  scope.disconnect()
  scope.accept(owner, end(2))
  assert.ok(!JSON.stringify(scope.snapshot()).includes(lines[1]))
  const stopped = teaching(scope.snapshot())
  assert.equal(stopped.stopped, true)
  for (const view of [stopped, run('A', call(0), result(2))]) {
    assert.equal(view.coverage, '有缺口')
    assert.equal(view.latestSeq, view.records[1].seq)
    assert.equal(view.records[1].visibility, '隐藏')
    assert.equal(view.records[1].text, undefined)
    assert.equal(view.records[1].added, undefined)
  }
})

test('模拟：未决、取消、回复中断和其他终止原因不能混同', () => {
  const unclear = result(1)
  delete unclear.data.message.isError
  const pending = run('A', call(0), unclear, end(2))
  assert.equal(pending.records[1].kind, 'unknown')
  assert.equal(pending.records[2].missingPendingResult, undefined)
  const missing = run('A', call(0), end(1))
  assert.equal(missing.records[0].missingPendingResult, undefined)
  assert.equal(missing.records[1].missingPendingResult, true)
  const aborted = run('control', event(0, 'assistant/message', { interrupted: true }), end(1, 'aborted'))
  assert.equal(aborted.records[0].interrupted, true)
  assert.equal(aborted.records[1].kind, 'turn_canceled')
  for (const reason of ['interrupted', 'error', 'blocked', 'PRIVATE']) {
    const view = run('control', end(0, reason))
    assert.equal(view.latestSeq, null)
    assert.equal(view.records[0].kind, 'unknown')
    assert.doesNotMatch(JSON.stringify(view), /PRIVATE/)
  }
})
