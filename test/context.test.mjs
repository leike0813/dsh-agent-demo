import test from 'node:test'
import assert from 'node:assert/strict'
import { context, tap } from '../probe/context.mjs'
import { library } from '../probe/window.mjs'

test('单次主请求保持顺序、长正文和定义；辅助流不占边界，回复后才报告同口径用量', () => {
  const session = { id: 'd' }, agent = { session }, store = library(), ledger = context(session, assert.fail, store)
  const model = '课堂模型', provider = 'PRIVATE-route'
  const message = (role, kind, text) => ({ role, source: { kind }, content: [{ type: 'text', text }] })
  const system = message('system', 'system-prompt', `Head${' a'.repeat(7200)}Tail`)
  const developer = message('developer', 'developer', '压强用 MPa 表示')
  const environment = { role: 'user', source: { kind: 'runtime-context' }, get content() { assert.fail() } }
  const old = message('user', 'user-rpc', '相同问题'), prompt = message('user', 'user-rpc', '相同问题')
  const answer = message('assistant', 'model', '32.6 MPa')
  const definition = { name: 'measure', description: 'Version one', parameters: { type: 'object',
    properties: { points: { type: 'array', items: { type: 'number', maximum: 7 } } }, required: ['points'] } }
  let seq = 0
  const emit = (type, data) => ledger.event({ type, data, seq: seq++ })
  function assemble(step, messages, overrides = {}) {
    const position = { turn: 1, step, signal: new AbortController().signal }
    emit('step/start', position)
    if (step === 1) {
      emit('system/message', { message: system })
      emit('developer/message', { message: developer })
      emit('user/message', environment)
      emit('user/message', prompt)
    }
    ledger.prepare({ ...position, agent })
    const envelope = { sessionId: session.id, signal: position.signal, model, provider }
    const send = opts => ledger.capture(opts, () => true, () => session)
    assert.equal(send({ ...envelope, purpose: 'compaction', get messages() { assert.fail() } }), false)
    const options = { ...envelope, messages, tools: [definition], ...overrides }
    assert.equal(send(options), true)
    assert.equal(send(options), false)
    return ledger.snapshot().at(-1)
  }
  emit('turn/start', { turn: 1 })
  emit('request/context', { model, provider, contextWindow: 8192 })
  const first = assemble(1, [system, developer, environment, prompt])
  assert.deepEqual(first.parts.map(p => p.source), ['系统指令', '开发指令', '运行上下文', '当前提问', '工具定义'])
  const [s, d, env, user, tool] = first.parts
  assert.ok(s.body.pages > 2)
  assert.match(store.page(s.body.id).text, /^Head/)
  assert.match(store.page(s.body.id, s.body.pages - 1).text, /Tail$/)
  assert.equal(store.page(d.body.id).text, '压强用 MPa 表示')
  assert.equal(env.body, undefined)
  assert.equal(first.contextWindow, 8192)
  assert.equal(first.model, model)
  assert.equal(first.inputTokens, undefined)
  const usageSeq = seq
  emit('assistant/message', { turn: 1, step: 1, message: answer, usage: { inputTokens: 14, cacheReadTokens: 9, cacheWriteTokens: 2 } })
  assert.equal(first.inputTokens, undefined)
  assert.equal(ledger.snapshot()[0].inputTokens, 25)
  assert.equal(ledger.snapshot()[0].usageSeq, usageSeq)
  definition.parameters.properties.points.items.maximum = 21
  const second = assemble(2, [system, developer, environment, prompt, answer])
  assert.equal(second.parts[4].role, 'assistant')
  assert.deepEqual(second.delta.changed, [tool.id])
  assert.equal(JSON.parse(store.page(tool.body.id).text).parameters.properties.points.items.maximum, 7)
  const third = assemble(3, [old, prompt], { provider: 'different' })
  assert.equal(third.contextWindow, undefined)
  assert.equal(third.parts[0].body.id, user.body.id)
  assert.equal(third.parts[0].seq, undefined)
  assert.equal(third.verified, undefined)
  assert.doesNotMatch(JSON.stringify(ledger.snapshot()), /PRIVATE|Head|Tail|相同问题/)
})

test('每次至多 128 项，每个授权至多 32 次请求；超限不保留半份请求', () => {
  const session = { id: 's' }, agent = { session }, signal = new AbortController().signal
  for (const [count, size] of [[33, 128], [1, 129]]) {
    const gaps = [], ledger = context(session, reason => gaps.push(reason))
    const messages = Array.from({ length: size }, () => ({ role: 'system' }))
    for (let turn = 1; turn <= count; turn++) {
      const data = { turn, step: 1 }
      ledger.event({ type: 'turn/start', data, seq: turn * 2 })
      ledger.event({ type: 'step/start', data, seq: turn * 2 + 1 })
      ledger.prepare({ agent, signal, ...data })
      ledger.capture({ sessionId: 's', signal, messages }, () => true, () => session)
    }
    assert.deepEqual(gaps, ['容量已满'])
    assert.equal(ledger.snapshot().length, count - 1)
  }
})

test('观察或报告异常不消费流、不重试、不截获下游错误', async () => {
  const failure = Error('downstream')
  const fault = () => { throw Error('observer') }
  for (const inspect of [() => {}, fault]) {
    let calls = 0, reads = 0
    const stream = (async function * () { reads++; yield 1; throw failure })()
    const hook = tap(inspect, fault)
    assert.equal(hook({}, () => { calls++; return stream }), stream)
    assert.equal(reads, 0)
    assert.equal((await stream.next()).value, 1)
    await assert.rejects(stream.next(), e => e === failure)
    assert.throws(() => hook({}, () => { calls++; throw failure }), e => e === failure)
    assert.equal(calls, 2)
  }
})

test('运行环境不占用展示位置；新序列、跳过的边界、重复发起断开差异', () => {
  for (const reason of ['series', 'resume', 'missing', 'duplicate']) {
    const session = { id: 's' }, agent = { session }, signal = new AbortController().signal
    const ledger = context(session, assert.fail)
    const user = { role: 'user', source: { kind: 'user' } }, runtime = { role: 'user', source: { kind: 'runtime-context' } }
    const first = { sessionId: 's', signal, messages: [user, runtime] }
    for (let turn = 1; turn <= 3; turn++) {
      const data = { turn, step: 1 }
      ledger.event({ type: 'turn/start', data, seq: turn * 4 })
      ledger.event({ type: 'step/start', data, seq: turn * 4 + 1 })
      ledger.prepare({ ...data, signal, agent })
      if (turn === 1) {
        ledger.event({ type: 'user/message', data: user, seq: 6 })
        ledger.event({ type: 'user/message', data: runtime, seq: 7 })
        ledger.capture(first, () => true, () => session)
        assert.equal(ledger.snapshot()[0].after, 6)
      } else if (turn === 2) {
        if (reason === 'duplicate') ledger.capture(first, () => true, () => session)
        if (['series', 'resume'].includes(reason)) ledger.event({ type: 'request/header', data: { reason }, seq: 10 })
      } else ledger.capture({ ...first, messages: [] }, () => true, () => session)
    }
    assert.equal(ledger.snapshot().at(-1).delta, undefined)
  }
})

test('不碰其他会话字段，已归属请求的组成读取失败只断比较', () => {
  const session = { id: 's' }, signal = new AbortController().signal
  const ledger = context(session, assert.fail)
  ledger.prepare({ agent: { session: {} }, get signal() { assert.fail() } })
  for (const turn of [1, 2, 3]) {
    const data = { turn, step: 1 }
    ledger.event({ type: 'turn/start', data, seq: turn * 2 })
    ledger.event({ type: 'step/start', data, seq: turn * 2 + 1 })
    ledger.prepare({ agent: { session }, signal, ...data })
    ledger.capture({ sessionId: 's', signal, get messages() {
      if (turn === 2) throw Error('PRIVATE')
      return []
    } }, () => true, () => session)
  }
  assert.deepEqual(ledger.snapshot().map(r => r.coverage), ['完整', '局部', '完整'])
  assert.ok(ledger.snapshot().every(r => !r.delta))
})

test('局部对照只标新带入的对象，迟到关联、运行环境、未带入和重复均不计', () => {
  const session = { id: 's' }, ledger = context(session, assert.fail)
  let seq = 0, step = 0
  const emit = (type, data) => ledger.event({ type, data, seq: seq++ })
  const prompt = () => ({ role: 'user', source: { kind: 'user' }, get content() { assert.fail() } })
  const old = prompt(), late = prompt(), first = prompt(), next = prompt(), answer = { role: 'assistant' }
  const runtime = { role: 'user', source: { kind: 'runtime-context' } }, result = { role: 'tool' }
  function call(messages, advance = 1) {
    const pos = { turn: 1, step: step += advance }, signal = new AbortController().signal
    emit('step/start', pos)
    ledger.prepare({ agent: { session }, signal, ...pos })
    const options = { sessionId: session.id, messages, signal }
    ledger.capture(options, () => true, () => session)
    assert.equal(ledger.capture(options, () => true, () => session), false)
    emit('step/end', pos)
    return ledger.snapshot().at(-1)
  }
  emit('turn/start', { turn: 1 })
  emit('user/message', first)
  assert.equal(call([old, late, first]).verified, undefined)
  emit('assistant/message', { message: answer })
  emit('user/message', late)
  emit('user/message', next)
  emit('user/message', runtime)
  const b = call([old, first, answer, late, next, runtime])
  assert.deepEqual(b.verified, { from: 1, added: [b.parts[2].id, b.parts[4].id] })
  assert.equal(b.delta, undefined)
  emit('tool/result', { message: { role: 'tool' } })
  emit('tool/result', { message: result })
  const c = call([first, result])
  assert.equal(c.coverage, '完整')
  assert.deepEqual(c.verified, { from: b.id, added: [c.parts[1].id] })
  const fresh = prompt()
  emit('user/message', fresh)
  const d = call([old, fresh])
  assert.deepEqual(d.verified, { from: c.id, added: [d.parts[1].id] })
  assert.equal(call([old, first]).verified, undefined)
  for (const gap of ['skip', 'retry']) {
    if (gap === 'retry') emit('llm/retry', {})
    const question = prompt()
    emit('user/message', question)
    assert.equal(call([old, question], gap === 'skip' ? 2 : 1).verified, undefined)
    const again = prompt()
    emit('user/message', again)
    const baseline = call([old, again])
    assert.equal(baseline.verified, undefined)
    const final = prompt()
    emit('user/message', final)
    assert.equal(call([old, final]).verified.from, baseline.id)
  }
  emit('turn/end', { turn: 1, reason: { kind: 'completed' } })
  const count = ledger.snapshot().length
  call([old, first])
  assert.equal(ledger.snapshot().length, count)
})

test('换轮跳步不能成为基线，取消后的首个正常轮可以重建基线', () => {
  const session = { id: 's' }, ledger = context(session, assert.fail), old = { role: 'assistant' }
  let seq = 0
  const emit = (type, data) => ledger.event({ type, data, seq: seq++ })
  for (let turn = 1; turn <= 5; turn++) {
    const pos = { turn, step: turn === 2 ? 99 : 1 }, signal = new AbortController().signal
    const q = { role: 'user', source: { kind: 'user' } }
    emit('turn/start', { turn }); emit('step/start', pos); emit('user/message', q)
    ledger.prepare({ ...pos, signal, agent: { session } })
    ledger.capture({ sessionId: session.id, signal, messages: [old, q] }, () => true, () => session)
    emit('step/end', pos); emit('turn/end', { turn, reason: { kind: turn === 3 ? 'aborted' : 'completed' } })
  }
  assert.deepEqual(ledger.snapshot().map(r => r.verified?.from), [undefined, undefined, undefined, undefined, 4])
})

test('同文异源按对象比较：沿用、移除、未纳入、重试与未关联项', () => {
  const session = { id: 's' }, agent = { session }
  const ledger = context(session, assert.fail)
  const message = () => ({ role: 'user', source: { kind: 'user' }, get content() { assert.fail() } })
  const a = message(), b = message(), tool = { role: 'tool' }
  let seq = 0
  const append = (type, data) => ledger.event({ type, data, seq: seq++ })
  function turn(n, prompt) {
    append('turn/start', { turn: n }); append('step/start', { turn: n, step: 1 }); append('user/message', prompt)
  }
  function call(turn, messages, fields = {}) {
    const signal = new AbortController().signal
    ledger.prepare({ agent, turn, step: 1, signal })
    const request = { sessionId: session.id, signal, messages, tools: [{ name: 'read', parameters: { properties: fields } }] }
    const trap = { sessionId: 's', signal, get messages() { assert.fail() } }
    assert.equal(ledger.capture(trap, () => false, () => session), false)
    assert.equal(ledger.capture(trap, () => true, () => ({ ...session })), false)
    assert.ok(ledger.capture(request, () => true, () => session))
    assert.equal(ledger.capture(request, () => true, () => session), false)
    return ledger.snapshot().at(-1)
  }
  turn(1, a)
  assert.equal(call(1, [a]).delta, undefined)
  append('tool/result', { message: tool })
  turn(2, b)
  const second = call(2, [a, tool, b], { offset: {} })
  assert.deepEqual(second.parts.map(p => p.source), ['历史消息', '工具返回', '当前提问', '工具定义'])
  assert.deepEqual(second.delta.added, [second.parts[1].id, second.parts[2].id])
  assert.deepEqual(second.delta.changed, [second.parts[3].id])
  const absent = seq
  append('tool/result', { message: { role: 'tool' } })
  turn(3, message())
  const third = call(3, [a, b])
  assert.deepEqual(third.delta.removed, [second.parts[1].id])
  assert.deepEqual(third.delta.omitted, [absent])
  assert.equal(call(3, [a, b]).delta, undefined)
  turn(4, message())
  const partial = call(4, [message(), b])
  assert.equal(partial.coverage, '局部')
  assert.equal(partial.delta, undefined)
  assert.equal(partial.parts[0].seq, undefined)
})
