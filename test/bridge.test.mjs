import test from 'node:test'
import assert from 'node:assert/strict'
import { apply, controller } from '../probe/index.js'
import { call, result, lines } from '../examples/events.mjs'

function mount(t, materials, services) {
  const session = { id: 'private-id', seq: 5, header: { id: 'private-id', createdAt: 123, version: 4 } }
  const peer = () => {
    const lifetime = new AbortController()
    return { principal: { kind: 'owner' }, signal: lifetime.signal, exit: () => lifetime.abort() }
  }
  const owner = peer(), listeners = new Map()
  let dispatch
  const cold = { header: session.header, seq: 5, persistedEventCount: 5,
    get events() { throw Error('不应读取历史') } }
  const ctx = {
    ...services,
    webServer: { host: '127.0.0.1' },
    connection: { allowsRemoteAuthorities: false, rpc: { handle(path, fn) { dispatch = fn } } },
    sessions: new Map([[session.id, session]]),
    sessionData: { async open(id, opts) {
      assert.deepEqual(opts, { mode: 'read' })
      if (id !== session.id) throw Error('PRIVATE')
      return cold
    } },
    on(name, fn) {
      // Several dormant permissions can guard different Session identities.
      if (!['session/created', 'session/disposed', 'session/event', 'domain/changed', 'workspace/session-deleted'].includes(name)) {
        assert.equal(listeners.has(name), false)
        listeners.set(name, fn)
        return () => listeners.delete(name)
      }
      const callbacks = listeners.get(name)?.callbacks ?? new Set()
      callbacks.add(fn)
      const invoke = (...args) => { for (const cb of callbacks) cb(...args) }
      listeners.set(name, Object.assign(invoke, { callbacks }))
      return () => { callbacks.delete(fn); if (!callbacks.size) listeners.delete(name) }
    },
    effect(start) { t.after(start()) }, inject(names, fn) { t.after(fn(ctx)) },
  }
  apply(ctx, { simulation: true, materials })
  const send = (method, body, who = owner, signal = new AbortController().signal) => dispatch(method, body, signal, who)
  const prepare = (who = owner) => send('prepare', { sessionId: session.id }, who)
  async function start(allowApprovedLine = false) {
    const { key } = (await send('prepare', { sessionId: session.id, allowApprovedLine })).value
    assert.equal(controller().snapshot(), null)
    const { phase, revision, view } = (await send('start', { key })).value
    if (phase === 'connected') {
      assert.equal(view.source, '实测')
      assert.deepEqual(view.records, [])
    } else {
      assert.equal(phase, 'waiting')
      assert.equal(view, undefined)
    }
    return { key, revision }
  }
  function announce(s) {
    ctx.sessions.set(s.id, s)
    listeners.get('session/created')?.(s)
  }
  async function enable(target = session, content = { version: 2, dialogue: true, context: true, materials: [], verifiedAdditions: true }) {
    ctx.loader = { entries: () => [{ options: { name: '@deepseek-ai/dsh-llm' }, moduleNamespace: { isAgentLoopRequest: () => true } }] }
    const grant = await send('prepare', { sessionId: target.id, content })
    assert.ok(grant.ok)
    const started = await send('start', grant.value)
    assert.ok(started.ok)
    const { reader, revision, view } = started.value
    if (view) assert.equal(view.version, content.version)
    assert.ok(reader)
    return { ...grant.value, reader, revision }
  }
  return { ctx, session, send, prepare, start, enable, owner, peer, listeners, announce, cold,
    emit: (event, s = session) => listeners.get('session/event')?.(s, event) }
}

const question = (seq, text = '测量结果为 35 米') => ({ seq, type: 'user/message', data: {
  role: 'user', source: { kind: 'user-rpc' }, content: [{ type: 'text', text }],
} })

const workspace = { version: 3, dialogue: true, context: true, verifiedAdditions: true, workspace: true }
function local() {
  const project = { id: 'one', defaultEnvironmentId: 'env' }
  const location = { cwd: '/lab', host: undefined }
  const fs = {
    async resolve(path) { return { targetKey: 'root', displayPath: path } },
    async stat() { return { type: 'directory' } },
    processPath: target => target.displayPath,
    contains: () => true,
  }
  const services = { fs, workingDirectory: { get: () => location.cwd, host: () => location.host },
    workspaceRegistry: { resolveBySession: () => project } }
  return { services, fs, location, project }
}

test('工作区许可不能与旧材料、页面指定路径或部分授权混用；无范围仍可问答，不随恢复扩权', async t => {
  const { services, fs } = local()
  fs.stat = async () => ({ type: 'file' })
  const { session, send, enable, emit, listeners } = mount(t, [], services)
  for (const change of [{ version: 2, materials: [] }, { materials: [] }, { cwd: '/lab' }, { workspace: 1 },
    { context: false }, { dialogue: false }, { verifiedAdditions: undefined }]) {
    assert.equal((await send('prepare', { sessionId: session.id, content: { ...workspace, ...change } })).ok, false)
  }
  const legacy = await enable()
  assert.ok(!listeners.has('tools/result') && !listeners.has('fs/observed'))
  await send('stop', { key: legacy.key })
  const run = await enable(session, workspace)
  fs.stat = async () => ({ type: 'directory' })
  emit(question(5)); emit(call(6))
  const state = (await send('watch', run)).value
  assert.ok(state.view.records[0].body)
  assert.equal(state.view.records[1].activities[0].name, undefined)
  assert.doesNotMatch(JSON.stringify(state), /课程安排表|\/lab/)
  await send('stop', { key: run.key })
  const fresh = await enable(session, workspace)
  emit(call(5))
  assert.equal((await send('watch', fresh)).value.view.records[0].activities[0].name, '课程安排表.txt')
})

test('项目缺失、异地主机及错误冷会话不触及本地目录；无范围仍可读普通提问', async t => {
  const { services, project, location, fs } = local()
  let reads = 0
  fs.resolve = async () => { reads++; throw Error() }
  const { ctx, session, enable, announce, emit, send } = mount(t, [], services)
  for (const reason of ['project', 'remote']) {
    project.id = reason === 'project' ? undefined : 'project'
    location.host = reason === 'remote' ? { id: 'remote', cwd: '/lab' } : undefined
    const run = await enable(session, workspace)
    emit({ seq: 5, type: 'workspace-root/change', data: { ...location } })
    emit(question(6)); emit(call(7))
    const { view } = (await send('watch', run)).value
    assert.ok(view.records[0].body)
    assert.equal(view.records[1].activities[0].name, undefined)
    await send('stop', { key: run.key })
  }
  location.host = undefined
  ctx.sessions.clear()
  const run = await enable(session, workspace)
  announce({ ...session, firstLiveSeq: 4 })
  assert.equal((await send('watch', run)).ok, false)
  assert.equal(reads, 0)
})

test('冷激活不等待根校验；只收首发以后的事实，默认根同值提交、隐藏与重开保持同范围', async t => {
  const { services, fs } = local(), pending = Promise.withResolvers()
  fs.stat = () => pending.promise
  const { ctx, session, enable, announce, emit, send } = mount(t, [], services)
  ctx.sessions.clear()
  const run = await enable(session, workspace), { key, reader } = run
  announce(Object.assign(session, { firstLiveSeq: 5 }))
  emit(question(5)); emit({ seq: 6, type: 'workspace-root/change', data: { cwd: '/lab' } }); emit(call(7))
  const { view } = (await send('watch', run)).value
  assert.ok(view.records[0].body)
  assert.equal(view.records.at(-1).activities[0].name, undefined)
  assert.ok((await send('hide', { key, reader })).ok)
  pending.resolve({ type: 'directory' }); await pending.promise
  emit(call(8, 'new'))
  const resumed = (await send('resume', { key, epoch: 1 })).value
  assert.equal(resumed.view.records.at(-1).activities[0].name, '课程安排表.txt')
  assert.equal(resumed.view.records.at(-2).activities[0].name, undefined)
  assert.notEqual(resumed.reader, reader)
})

test('工作根、执行主机与项目失效使隐藏或休眠许可立即失效，切回也不复活', async t => {
  const { services, project, location } = local()
  const { session, enable, emit, send, listeners } = mount(t, [], services)
  const changed = data => emit({ seq: 5, type: 'workspace-root/change', data })
  for (const change of ['cwd', 'host', 'project', 'deleted']) {
    const { key, reader } = await enable(session, workspace)
    if (change === 'cwd') assert.ok((await send('hide', { key, reader })).ok)
    else assert.ok((await send('suspend', { key, epoch: 1 })).ok)
    if (change === 'project') {
      const publish = sessionIds => listeners.get('domain/changed')?.({ domain: 'workspace', table: 'workspaces',
        operation: 'put', key: project.id, value: { defaultEnvironmentId: project.defaultEnvironmentId, sessionIds } })
      publish([session.id, 'other'])
      assert.ok((await send('keep', { key })).ok)
      publish(['other']); publish([session.id])
    } else if (change === 'deleted') listeners.get('workspace/session-deleted')({ sessionIds: [session.id] })
    else {
      // A batch may already have folded back to the starting directory.
      changed(change === 'cwd' ? { cwd: '/other' } : { cwd: location.cwd, host: { id: 'remote', cwd: '/lab' } })
      changed(location)
    }
    assert.equal((await send('resume', { key, epoch: 2 })).ok, false)
    assert.equal(listeners.size, 0)
  }
})

test('异步根校验与分页分别复核项目、根目录和执行主机', async t => {
  const { services, project, location, fs } = local(), pending = Promise.withResolvers()
  fs.resolve = () => pending.promise
  const { session, enable, emit, send } = mount(t, [], services)
  const waiting = send('prepare', { sessionId: session.id, content: workspace })
  project.id = 'other'
  pending.resolve({ targetKey: 'old', displayPath: '/lab' })
  assert.equal((await waiting).ok, false)
  for (const change of ['project', 'cwd', 'host']) {
    const run = await enable(session, workspace)
    emit(question(5))
    const { revision, view } = (await send('watch', run)).value
    const page = { ...run, revision, id: view.records[0].body.id, page: 0 }
    assert.ok((await send('page', page)).ok)
    if (change === 'project') project.id = 'new'
    else if (change === 'cwd') location.cwd = '/elsewhere'
    else location.host = { id: 'remote', cwd: location.cwd }
    assert.equal((await send('page', page)).ok, false)
    assert.equal(controller().snapshot(), null)
  }
})

test('根验证撤销或超时，迟到结果不能恢复权限或影响新授权', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { services, fs } = local(), pending = Promise.withResolvers()
  fs.resolve = () => pending.promise
  const { session, enable, emit, send } = mount(t, [], services)
  const request = new AbortController()
  const first = send('prepare', { sessionId: session.id, content: workspace }, undefined, request.signal)
  request.abort()
  assert.equal((await first).ok, false)
  const preparing = enable(session, workspace)
  t.mock.timers.tick(2000)
  const run = await preparing
  pending.resolve({ targetKey: 'late', displayPath: '/lab' }); await pending.promise
  emit(question(5)); emit(call(6))
  const { view } = (await send('watch', run)).value
  assert.ok(view.records[0].body)
  assert.equal(view.records[1].activities[0].name, undefined)
})

test('会话许可与可见读者分离：冷激活、隐藏、保活、重开和分页均核验代次', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { ctx, session, enable, send, prepare, announce, emit, peer, owner, listeners } = mount(t)
  ctx.sessions.clear()
  const initial = await enable(), { key, reader } = initial
  assert.equal(controller().snapshot(), null)
  const waiting = send('watch', initial)
  assert.ok((await send('hide', { key, reader })).ok)
  assert.equal((await waiting).ok, false)
  t.mock.timers.tick(7000)
  assert.equal((await prepare()).error.code, 'teaching/busy')
  assert.equal((await send('keep', { key }, peer())).ok, false)
  assert.equal((await send('resume', { sessionId: session.id, epoch: 1 })).ok, false)
  assert.equal((await send('resume', { key, epoch: 1 }, peer())).ok, false)
  announce({ id: 'other', seq: 0 })
  announce(Object.assign(session, { firstLiveSeq: 5 }))
  emit(question(5))
  assert.equal((await send('watch', initial)).ok, false)
  t.mock.timers.tick(100000)
  assert.ok((await send('keep', { key })).ok)
  t.mock.timers.tick(100000)
  const resumed = (await send('resume', { key, epoch: 1 })).value
  assert.notEqual(resumed.reader, reader)
  assert.deepEqual(resumed.view.records.map(row => row.seq), [5])
  const { id } = resumed.view.records[0].body
  const current = { key, reader: resumed.reader, revision: resumed.revision }, page = { ...current, id, page: 0 }
  for (const diff of [{ id: 0 }, { page: 1 }, { page: -1 }, { revision: initial.revision }, { reader }, { extra: 1 }]) {
    assert.equal((await send('page', { ...page, ...diff })).ok, false)
  }
  assert.equal((await send('page', page, peer())).ok, false)
  assert.equal((await send('page', page)).value.text, '测量结果为 35 米')
  emit(question(6))
  assert.equal((await send('page', page)).ok, false)
  const next = (await send('watch', current)).value
  const now = { ...page, revision: next.revision }
  assert.ok((await send('page', now)).ok)
  t.mock.timers.tick(6001)
  assert.equal((await send('page', now)).ok, false)
  assert.equal((await send('watch', current)).ok, false)
  assert.ok((await send('resume', { key, epoch: 2 })).ok)
  owner.exit()
  assert.equal(controller().snapshot(), null)
  assert.equal(listeners.size, 0)
  assert.equal((await send('resume', { key, epoch: 3 })).ok, false)
})

test('切换只留许可：不补历史，未结束的读者、别页及旧代回调均不能影响新观察', async t => {
  const { ctx, session, enable, send, prepare, announce, listeners, emit } = mount(t)
  const first = await enable(), { key } = first
  const old = listeners.get('session/event')
  const late = send('watch', first)
  emit(question(5))
  const hide = send('suspend', { key, epoch: 1 })
  assert.ok((await hide).ok)
  assert.equal((await late).ok, false)
  assert.equal(controller().snapshot(), null)
  assert.equal((await prepare()).error.code, 'teaching/busy')
  const other = { id: 'other', seq: 0 }
  announce(other)
  const second = await enable(other)
  old(session, question(6)); emit(question(0, '乙'), other)
  assert.equal(controller().snapshot().records.length, 1)
  assert.equal((await send('resume', { key, epoch: 2 })).error.code, 'teaching/busy')
  assert.ok((await send('suspend', { key: second.key, epoch: 1 })).ok)
  session.seq = 7
  assert.ok((await send('foreground', { key, epoch: 3 })).ok)
  assert.deepEqual(controller().snapshot().records, [])
  emit(question(7, '甲'))
  const live = (await send('resume', { key, epoch: 4 })).value
  assert.deepEqual(live.view.records.map(row => row.seq), [7])
  assert.equal((await send('suspend', { key, epoch: 1 })).ok, false)
  assert.equal((await send('hide', { key, reader: first.reader })).ok, false)
  ctx.sessions.set(session.id, { ...session })
  emit(question(8))
  assert.equal(controller().snapshot(), null)
  assert.equal((await send('resume', { key, epoch: 5 })).ok, false)
  const replacement = await enable(ctx.sessions.get(session.id))
  listeners.get('session/disposed')(session)
  listeners.get('session/created')(session)
  assert.ok((await send('keep', { key: replacement.key })).ok)
  assert.ok((await send('stop', { key: replacement.key })).ok)
  assert.ok((await send('keep', { key: second.key })).ok)
  listeners.get('session/disposed')(other)
  assert.equal((await send('keep', { key: second.key })).ok, false)
})

test('未完成启用、旧协议和失去页面保活的授权均不能恢复正文', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { session, start, enable, send, listeners } = mount(t)
  const old = await start()
  assert.equal((await send('resume', { key: old.key, epoch: 1 })).ok, false)
  assert.equal((await send('page', { ...old, id: 1, page: 0 })).ok, false)
  assert.ok((await send('stop', { key: old.key })).ok)
  const content = { version: 2, dialogue: true, context: true, materials: [], verifiedAdditions: true }
  const pending = (await send('prepare', { sessionId: session.id, content })).value
  assert.equal((await send('keep', pending)).ok, false)
  t.mock.timers.tick(6001)
  assert.equal((await send('start', pending)).ok, false)
  const { key } = await enable()
  t.mock.timers.tick(180001)
  assert.equal((await send('resume', { key, epoch: 1 })).ok, false)
  assert.equal(listeners.size, 0)
  assert.equal(controller().snapshot(), null)
})

test('专用授权只接受本机已审范围，不继承旧许可，预占不读事件，超时销毁', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const alias = '实验记录', file = 'sample.txt'
  const { session, send, listeners, peer } = mount(t, [{ alias, file, lines: { 3: 'a'.repeat(64) } }])
  const content = { version: 1, dialogue: false, context: false, materials: [{ alias, lines: [3] }] }
  const input = { sessionId: session.id, content }
  for (const change of [{ version: 2 }, { path: file }, { materials: [] }, { dialogue: 1 },
    { verifiedAdditions: true }, { context: true, verifiedAdditions: 1 },
    { materials: [{ alias, lines: [3, 4] }] }, { materials: [{ alias, lines: [3], file }] },
    { materials: [{ alias: file, lines: [3] }] }, { materials: [{ alias, lines: [3, 3] }] }]) {
    assert.equal((await send('prepare', { ...input, content: { ...content, ...change } })).ok, false)
  }
  assert.equal((await send('prepare', { ...input, allowApprovedLine: false })).ok, false)
  const ticket = await send('prepare', input)
  assert.ok(ticket.ok)
  assert.equal(listeners.has('session/event'), false)
  assert.equal((await send('prepare', input, peer())).error.code, 'teaching/busy')
  const start = await send('start', ticket.value)
  assert.ok(start.ok)
  assert.doesNotMatch(JSON.stringify(start), /sample|aaaa/)
  t.mock.timers.tick(6001)
  assert.equal(listeners.size, 0)
  assert.equal(controller().snapshot(), null)
})

test('授权后才挂请求观察；只读组成不取正文，旧代回调不能恢复引用', async t => {
  const { ctx, session, send, listeners, emit } = mount(t)
  const content = { version: 1, dialogue: false, context: true, materials: [], verifiedAdditions: true }
  const prepare = () => send('prepare', { sessionId: session.id, content })
  assert.equal((await send('start', (await prepare()).value)).ok, false)
  assert.equal(listeners.size, 0)
  ctx.loader = { entries: () => [{ options: { name: '@deepseek-ai/dsh-llm' }, moduleNamespace: { isAgentLoopRequest: () => true } }] }
  const key = (await prepare()).value
  assert.equal(listeners.has('llm/stream'), false)
  const start = await send('start', key)
  const position = { turn: 1, step: 1 }, signal = new AbortController().signal
  emit({ seq: 5, type: 'turn/start', data: position })
  emit({ seq: 6, type: 'step/start', data: position })
  const next = () => signal
  listeners.get('agent/request')({ ...position, agent: { session }, signal }, next)
  let reads = 0
  const data = { role: 'user', source: { kind: 'user' }, get content() { reads++; return [] } }
  emit({ seq: 7, type: 'user/message', data })
  const stream = listeners.get('llm/stream')
  const old = { role: 'user', get content() { reads++; return [] } }
  assert.equal(stream({ signal, sessionId: session.id, messages: [old, data] }, next), signal)
  const reply = { role: 'assistant', get content() { reads++; return [] } }
  emit({ seq: 8, type: 'assistant/message', data: { ...position, message: reply } })
  emit({ seq: 9, type: 'step/end', data: position })
  const second = { turn: 1, step: 2 }
  emit({ seq: 10, type: 'step/start', data: second })
  listeners.get('agent/request')({ ...second, agent: { session }, signal }, next)
  assert.equal(stream({ signal, sessionId: session.id, messages: [old, data, reply] }, next), signal)
  const { view } = (await send('watch', { ...key, revision: start.value.revision })).value
  assert.equal(view.requests[0].parts[1].seq, 7)
  assert.deepEqual(view.requests[1].verified, { from: 1, added: [view.requests[1].parts[2].id] })
  assert.deepEqual(view.fragments, [])
  await send('stop', key)
  assert.equal(listeners.size, 0)
  assert.equal(stream({ get sessionId() { reads++ } }, next), signal)
  assert.equal(reads, 0)
})

test('旧配置不开放模拟、外部事件或材料；仅本机 owner 持有者有权使用', async t => {
  const { ctx, session, send, prepare, start, peer } = mount(t)
  assert.equal(controller().setSimulation, undefined)
  assert.equal(controller().dispatch, undefined)
  assert.equal((await send('mode', {})).ok, false)
  for (const extra of [{ simulation: true }, { material: 'A' }, { event: call(5) }, { allowApprovedLine: 1 },
    { sessionId: '' }, { sessionId: '../private' }, { sessionId: 'missing' }]) {
    const response = await send('prepare', { sessionId: session.id, ...extra })
    assert.equal(response.error.code, 'teaching/closed')
    assert.doesNotMatch(JSON.stringify(response), /private|missing|PRIVATE/)
  }
  assert.equal((await prepare({ ...peer(), principal: { kind: 'agent' } })).ok, false)
  ctx.webServer.host = '0.0.0.0'
  assert.equal((await prepare()).ok, false)
  ctx.webServer.host = '127.0.0.1'
  ctx.connection.allowsRemoteAuthorities = true
  assert.equal((await prepare()).ok, false)
  ctx.connection.allowsRemoteAuthorities = false
  const run = await start()
  assert.equal((await prepare()).error.code, 'teaching/busy')
  assert.equal((await send('watch', run, peer())).ok, false)
  assert.equal((await send('stop', { key: run.key }, peer())).ok, false)
  assert.equal((await send('start', { key: run.key })).ok, false)
  assert.equal(controller().authorize(session, 'A'), false)
  assert.ok(controller().isBound(session, 'B'))
  ctx.sessions.set(session.id, { ...session })
  assert.equal((await send('watch', run)).ok, false)
  assert.equal(controller().snapshot(), null)
  const next = await start()
  ctx.connection.allowsRemoteAuthorities = true
  assert.equal((await send('watch', next)).ok, false)
  assert.equal(controller().snapshot(), null)
  ctx.connection.allowsRemoteAuthorities = false
  assert.equal((await send('watch', next)).ok, false)
})

test('冷会话只接同一恢复起点；其他会话先运行、心跳和重复读取不影响首条', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { ctx, session, send, start, announce, emit, listeners } = mount(t)
  ctx.sessions.clear()
  const run = await start()
  const other = { id: 'other', seq: 0 }
  announce(other); emit(call(0), other)
  const beat = send('watch', run)
  assert.equal((await send('watch', run)).ok, false)
  t.mock.timers.tick(1800)
  assert.deepEqual((await beat).value, { phase: 'waiting', revision: run.revision })
  const pending = send('watch', run)
  Object.assign(session, { firstLiveSeq: 5, seq: 6 })
  announce(session); emit(call(5)); emit(call(6)); emit(result(7)); emit(result(8), other)
  const { phase, view, revision } = (await pending).value
  assert.equal(phase, 'connected')
  assert.ok(revision > run.revision)
  assert.deepEqual(view.records.map(r => r.seq), [6, 7])
  assert.ok(!JSON.stringify(view).includes(lines[1]))
  listeners.get('session/disposed')(session)
  assert.equal(listeners.size, 0)
  assert.equal(controller().snapshot(), null)
})

test('恢复错代、缺失起点、已漏写、释放与停止均不得迟到转接', async t => {
  const { ctx, session, announce, start, send, listeners } = mount(t)
  for (const change of [{ header: { ...session.header, createdAt: 124 } }, { firstLiveSeq: 4 },
    { firstLiveSeq: undefined }, { seq: 7 }, 'dispose', 'stop']) {
    ctx.sessions.clear()
    const run = await start(), created = listeners.get('session/created')
    const live = { ...session, firstLiveSeq: 5, ...change }
    if (change === 'stop') await send('stop', { key: run.key })
    if (change === 'dispose') listeners.get('session/disposed')(live)
    announce(live); created(live)
    assert.equal((await send('watch', run)).ok, false)
    assert.equal(listeners.size, 0)
  }
})

test('冷读预占期间允许同一会话激活；取消的旧读不能清掉新授权', async t => {
  const { ctx, session, prepare, send, start, cold, announce } = mount(t)
  ctx.sessions.clear()
  const pending = Promise.withResolvers(), request = new AbortController()
  ctx.sessionData.open = () => pending.promise
  const stale = send('prepare', { sessionId: session.id }, undefined, request.signal)
  assert.equal((await prepare()).error.code, 'teaching/busy')
  request.abort()
  assert.equal((await stale).ok, false)
  ctx.sessionData.open = async () => { announce({ ...session, firstLiveSeq: 5 }); return cold }
  await start()
  pending.resolve(cold)
  await pending.promise
  assert.ok(controller().snapshot())
})

test('冷读或启动前释放即撤权，同头同序替身、未公告对象和公告后漏写均不可接入', async t => {
  const { ctx, session, prepare, send, cold, announce, listeners } = mount(t)
  for (const stage of ['reading', 'prepared', 'unannounced', 'missed']) {
    ctx.sessions.clear()
    const pending = Promise.withResolvers(), live = { ...session, firstLiveSeq: 5 }
    ctx.sessionData.open = () => pending.promise
    const reading = prepare()
    pending.resolve(cold)
    const ticket = stage === 'reading' ? undefined : await reading
    if (stage === 'unannounced') ctx.sessions.set(live.id, live)
    else {
      announce(live)
      assert.equal(listeners.has('session/event'), false)
      if (stage === 'missed') live.seq++
      else {
        ctx.sessions.delete(live.id)
        listeners.get('session/disposed')(live)
        announce({ ...live })
      }
    }
    assert.equal((ticket ? await send('start', ticket.value) : await reading).ok, false)
    assert.equal(listeners.size, 0)
    assert.equal(controller().snapshot(), null)
  }
})

test('同批请求和返回均可定位，冲突后重发安全快照撤回正文', async t => {
  const { start, send, emit } = mount(t)
  const run = await start(true)
  const waiting = send('watch', run)
  emit(call(5)); emit(result(6))
  const { value: { view, revision } } = await waiting
  assert.equal(view.records[0].text, undefined)
  assert.equal(view.records[1].text, lines[1])
  assert.doesNotMatch(JSON.stringify(view), /private-id|file_path|toolCallId/)
  emit(result(7))
  const next = await send('watch', { ...run, revision })
  assert.equal(next.value.view.records.some(r => r.text || r.added), false)
  assert.equal(next.value.view.latestSeq, null)
})

for (const reason of ['stop', 'revoke', 'exit', 'abort', 'timeout']) {
  test(`授权终止：${reason} 唤醒在途读取并拒绝旧能力`, async t => {
    if (reason === 'timeout') t.mock.timers.enable({ apis: ['setTimeout'] })
    const { start, send, owner, listeners } = mount(t)
    const run = await start(), request = new AbortController(), key = { key: run.key }
    const waiting = send('watch', run, owner, request.signal)
    if (reason === 'stop') await send('stop', key)
    if (reason === 'revoke') controller().revoke()
    if (reason === 'exit') owner.exit()
    if (reason === 'abort') request.abort()
    if (reason === 'timeout') t.mock.timers.tick(6100)
    assert.equal((await waiting).ok, false)
    assert.equal(controller().snapshot(), null)
    assert.equal(listeners.size, 0)
    assert.equal((await send('start', key)).ok, false)
    if (reason !== 'exit') {
      await start()
      assert.equal((await send('stop', key)).ok, false)
      assert.ok(controller().snapshot())
    }
  })
}
