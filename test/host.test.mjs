import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { apply, controller } from '../probe/index.js'
import { call, result, event } from '../examples/events.mjs'

function mount(t) {
  const listeners = new Set()
  let teardown
  const ctx = {
    effect(start) { teardown = start() },
    on(type, fn) {
      assert.equal(type, 'session/event')
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
  }
  apply(ctx)
  t.after(teardown)
  return { listeners, ctx, teardown, api: controller() }
}

test('模拟 Host：默认关闭，显式授权，通知只读、去重且只看授权后的同一会话', t => {
  const { listeners, api } = mount(t)
  const owner = Object.freeze({ id: 's', seq: 10 })
  assert.equal(api.snapshot(), null)
  assert.equal(api.authorize(owner, 'unknown'), false)
  assert.equal(api.authorize(owner, 'A', 'unknown'), false)
  assert.equal(listeners.size, 0)
  assert.ok(api.authorize(owner, 'control', '实测'))
  assert.equal(api.snapshot().source, '实测')
  assert.ok(api.authorize(owner, 'A'))
  assert.equal(api.snapshot().source, '模拟')
  assert.equal(listeners.size, 1)
  const [send] = listeners
  let reads = 0
  send({ ...owner }, { get seq() { reads++; return 10 } })
  assert.equal(reads, 0)
  send(owner, call(9))
  const request = call(10), response = result(11)
  const original = structuredClone([request, response])
  for (const e of [request, response, response]) assert.equal(send(owner, e), undefined)
  assert.deepEqual([request, response], original)
  const view = api.snapshot()
  assert.equal(view.records.length, 2)
  assert.equal(view.actions[0].status, '成功')
  assert.ok(Object.isFrozen(view.records[1]))
  assert.ok(Object.isFrozen(view.actions))
})

test('模拟 Host：切换、断联、重连、撤权和重载后迟到回调失效', t => {
  const { api, listeners, teardown } = mount(t)
  const a = { id: 'a', seq: 0 }, b = { id: 'b', seq: 0 }
  api.authorize(a, 'A')
  const [old] = listeners
  old(a, call(0))
  old(a, result(1))
  assert.ok(api.snapshot().records[1].text)
  api.authorize(b, 'B')
  old(a, result(2))
  old(b, call(0))
  assert.equal(listeners.size, 1)
  assert.deepEqual(api.snapshot().records, [])
  const [second] = listeners
  second(b, call(0))
  api.disconnect()
  second(b, result(1))
  assert.equal(api.snapshot().stopped, true)
  assert.equal(api.snapshot().actions[0].status, '已请求')
  b.seq = 2
  api.authorize(b, 'B')
  second(b, call(2))
  const [current] = listeners
  current(b, result(1))
  assert.deepEqual(api.snapshot().actions, [])
  api.revoke()
  current(b, call(2))
  assert.equal(api.snapshot(), null)
  assert.equal(listeners.size, 0)
  api.authorize(a, 'A')
  teardown()
  assert.equal(controller(), null)
  assert.equal(listeners.size, 0)
  const reload = mount(t)
  assert.equal(api.authorize(a, 'A'), false)
  assert.equal(reload.api.snapshot(), null)
  reload.api.authorize(a, 'A')
  old(a, call(0))
  assert.deepEqual(reload.api.snapshot().records, [])
  assert.equal(reload.listeners.size, 1)
})

test('模拟 Host：调用、记录和去重容量各自有界，超限停止且可清空', t => {
  const { api, listeners } = mount(t)
  const owner = { id: 's', seq: 0 }
  for (const [limit, make] of [[32, i => call(i, String(i))], [128, i => event(i, 'step/start')], [256, i => event(i, 'unknown')]]) {
    api.authorize(owner, 'A')
    const [send] = listeners
    for (let i = 0; i < limit; i++) send(owner, make(i))
    const full = api.snapshot()
    assert.ok(full.stopped)
    assert.ok(full.gaps.length)
    send(owner, result(limit))
    assert.deepEqual(api.snapshot(), full)
    api.revoke()
    assert.equal(api.snapshot(), null)
  }
})

test('模拟 Host：异常读取、注册和释放均不抛原始错误，下一条通知继续', t => {
  const { api, ctx, listeners } = mount(t)
  const owner = { id: 's', seq: 0 }
  const fail = () => { throw Error('PRIVATE') }
  assert.equal(api.authorize({ get id() { return fail() } }, 'A'), false)
  api.authorize(owner, 'A')
  const [send] = listeners
  const faulty = result(1)
  Object.defineProperty(faulty.data.message, 'content', { get: fail })
  send(owner, call(0))
  send(owner, faulty)
  send(owner, event(2, 'assistant/message'))
  const view = api.snapshot()
  assert.ok(view.gaps.length)
  assert.equal(view.records.at(-1).seq, 2)
  assert.doesNotMatch(JSON.stringify(view), /PRIVATE/)
  ctx.on = fail
  assert.equal(api.authorize(owner, 'A'), false)
  assert.equal(api.snapshot(), null)
  ctx.on = () => fail
  assert.ok(api.authorize(owner, 'A'))
  api.revoke()
  assert.equal(api.snapshot(), null)
})

test('模拟 Host：文件通知同步、同会话同代；通过实际活动引用读页，撤权即失效', async t => {
  const events = new EventEmitter(), session = { id: 'demo', seq: 0 }
  const peer = { principal: { kind: 'owner' }, signal: new AbortController().signal }
  const root = { displayPath: '/lab', targetKey: 'root' }
  const target = { displayPath: '/lab/sample.txt', targetKey: 'sample' }
  let dispatch
  const ctx = {
    effect(start) { t.after(start()) }, inject(names, fn) { t.after(fn(ctx)) },
    on(name, fn) { events.on(name, fn); return () => events.off(name, fn) },
    loader: { entries: () => [{ options: { name: '@deepseek-ai/dsh-llm' }, moduleNamespace: { isAgentLoopRequest: () => true } }] },
    webServer: { host: 'localhost' }, sessions: new Map([[session.id, session]]),
    connection: { allowsRemoteAuthorities: false, rpc: { handle(path, fn) { dispatch = fn } } },
    workspaceRegistry: { resolveBySession: () => ({ id: 'project' }) },
    workingDirectory: { get: () => '/lab', host: () => undefined },
    fs: { resolve: async () => root, stat: async () => ({ type: 'directory' }),
      processPath: object => object.displayPath, contains: (a, b) => a === root && b === target },
  }
  apply(ctx)
  const send = (method, data) => dispatch(method, data, peer.signal, peer)
  const content = { version: 3, dialogue: true, context: true, workspace: true, verifiedAdditions: true }
  const { key } = (await send('prepare', { sessionId: session.id, content })).value
  const first = (await send('start', { key })).value
  const [oldObserved] = events.listeners('fs/observed'), [oldExecuted] = events.listeners('tools/result')
  assert.ok((await send('suspend', { key, epoch: 1 })).ok)
  const { revision, reader } = (await send('resume', { key, epoch: 2 })).value
  const [observed] = events.listeners('fs/observed'), [executed] = events.listeners('tools/result')
  assert.notEqual(reader, first.reader)
  let reads = 0
  const bad = { get agent() { reads++; throw Error('PRIVATE') } }
  oldObserved(target, {}, bad); oldExecuted(bad, {})
  assert.equal(reads, 0)
  const other = { agent: { session: { ...session } }, get host() { reads++; throw Error('PRIVATE') } }
  assert.equal(observed(target, {}, other), undefined)
  assert.equal(executed(other, {}), undefined)
  assert.equal(reads, 0)
  assert.equal(observed(target, {}, bad), undefined)
  assert.equal(executed(bad, {}), undefined)

  const args = { file_path: 'sample.txt' }
  const exec = { callId: 'c', rootCallId: 'c', token: Symbol(), name: 'read', agent: { session }, arguments: args }
  const text = '32.6 MPa', returned = result(1, 'c', false, `1: ${text}`)
  const value = { path: target.displayPath, offset: 1, lines: [{ number: 1, text }], totalLines: 1 }
  events.emit('session/event', session, call(0, 'c', args))
  assert.equal(observed(target, { kind: 'present', version: 'v' }, exec), undefined)
  assert.equal(executed(exec, { isError: false, value, content: returned.data.message.content }), undefined)
  events.emit('session/event', session, returned)
  const response = (await send('watch', { key, reader, revision })).value
  assert.doesNotMatch(JSON.stringify(response), /PRIVATE|\/lab/)
  const activity = response.view.records.at(-1).activities[0]
  assert.equal(activity.name, args.file_path)
  const page = { key, reader, revision: response.revision, id: activity.body.id, page: 0 }
  assert.match((await send('page', page)).value.text, /32\.6 MPa/)
  const late = send('page', page)
  assert.ok((await send('stop', { key })).ok)
  assert.equal((await late).ok, false)
  assert.equal((await send('page', page)).ok, false)
  assert.deepEqual(events.eventNames(), [])
})
