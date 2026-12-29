import test from 'node:test'
import assert from 'node:assert/strict'
import { context, tap } from '../probe/context.mjs'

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
