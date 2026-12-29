import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import { call, result, lines, event, end } from '../examples/events.mjs'
import { observe } from '../probe/observe.mjs'
import { teaching } from '../probe/teaching.mjs'

// Run the classic script's non-browser branch. No React, layout or DOM substitute.
const { open, eligible, send, presentation, pin, position, choices, validate, timeline, focus, partChanges } = runInNewContext(
  await readFile(new URL('../probe/client.js', import.meta.url), 'utf8'),
  { AbortController, AbortSignal, setTimeout, clearTimeout, crypto, TextEncoder })

test('只允许明确的别名与行号；版本、正文范围、字段及引用在显示前核对', async () => {
  assert.equal(choices('实验记录：2,3')[0].lines[1], 3)
  for (const text of ['../样例:2', '样例:0', '样例:2,2', '样例：1\n样例：2']) assert.equal(choices(text), null)
  const content = { version: 1, dialogue: true, context: true, materials: [] }
  const { view } = update()
  Object.assign(view, { version: 1, fragments: [{ id: 0, source: '提问', text: '七加三等于几？', partial: false }],
    requests: [{ id: 1, turn: 1, step: 1, after: 0, coverage: '完整', parts: [{ role: 'user', source: '当前提问', id: 1, seq: 0, fragmentId: 0 }] }] })
  Object.assign(view.records[0], { fragmentId: 0, visibility: '局部' })
  await validate(view, content)
  for (const permit of [false, true, { ...content, dialogue: false }, { ...content, context: false }]) await assert.rejects(validate(view, permit))
  for (const change of [v => v.version++, v => v.records[0].fragmentId++, v => v.fragments[0].text = 'σ'.repeat(513),
    v => v.fragments[0].text = { raw: 'PRIVATE' }, v => v.fragments[0].raw = 'PRIVATE',
    v => v.requests[0].parts[0].seq++, v => v.requests[0].parts[0].raw = 'PRIVATE', v => v.requests[0].delta = { from: 0 }]) {
    const packet = structuredClone(view)
    change(packet)
    await assert.rejects(validate(packet, content))
  }
  const { owner, calls, stream, leave } = classroom()
  const task = stream.start(owner, content)
  assert.equal(calls[0].payload.content, content)
  calls[0].resolve({ key: 'new' }); await flush()
  calls[1].resolve({ phase: 'connected', revision: 1, view }); await flush()
  assert.equal(stream.getSnapshot().view, view)
  leave(); await task
  assert.equal(stream.getSnapshot().view, undefined)
})

test('局部对照要求协商、相邻、身份唯一且事件发生在两次组装之间', async () => {
  const permission = { version: 1, dialogue: false, context: true, materials: [], verifiedAdditions: true }
  const { view } = update()
  const old = { role: 'user', source: '未关联' }
  const prompt = seq => ({ role: 'user', source: '当前提问', seq, id: seq + 1 })
  view.records.push({ ...view.records[0], seq: 1 })
  Object.assign(view, { version: 1, fragments: [], latestSeq: 1, requests: [
    { id: 1, after: 0, turn: 1, step: 1, coverage: '局部', parts: [old, prompt(0)] },
    { id: 2, after: 1, turn: 2, step: 1, coverage: '完整', parts: [prompt(0), prompt(1)], verified: { from: 1, added: [2] } },
  ] })
  await validate(view, permission)
  assert.equal(partChanges(view.requests[0]).size, 0)
  const changes = partChanges(view.requests[1])
  assert.equal(changes.size, 1)
  assert.equal(changes.get(2), '新增')
  const records = timeline(view), fixed = pin(records, 'R1')
  assert.equal(position({ records }, fixed).row.request.verified, undefined)
  assert.equal(position({ records }, null).row.request.verified.from, 1)
  await assert.rejects(validate(view, { ...permission, verifiedAdditions: false }))
  for (const change of [r => r.verified.from++, r => r.delta = {}, r => r.verified.raw = 'PRIVATE',
    r => r.verified.added = [], r => r.verified.added.push(2), r => r.verified.added = [1],
    r => r.verified.added = [3], r => r.parts[1].seq = 0, r => r.parts[1].seq = 2,
    r => r.parts[1] = { role: 'definition', source: '工具定义', id: 2 }]) {
    const packet = structuredClone(view)
    change(packet.requests[1])
    await assert.rejects(validate(packet, permission))
  }
})

test('相同事件数换题后默认角色摘录变化；固定到应用请求时不见未来答案', async () => {
  for (const [question, reply] of [['六加三等于几？', '9'], ['试件 123456 的强度？', 'σ = F/A = 32.6 MPa\n提高了 12.4%。']]) {
    const session = { id: 'one', seq: 0 }, signal = new AbortController().signal
    const content = { version: 1, dialogue: true, context: true, materials: new Map() }
    const scope = observe(session, 'control', true, content)
    const message = { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: question }] }
    scope.accept(session, event(0, 'turn/start')); scope.accept(session, event(1, 'step/start'))
    scope.boundary.prepare({ turn: 1, step: 1, signal, agent: { session } })
    scope.accept(session, { type: 'user/message', data: message, seq: 2 })
    scope.boundary.capture({ sessionId: session.id, signal, messages: [message] }, () => true, () => session)
    scope.accept(session, event(3, 'assistant/message', { message: { role: 'assistant', source: { kind: 'model' }, content: [{ type: 'text', text: reply }] } }))
    scope.accept(session, end(4))
    const view = teaching(scope.snapshot(), content)
    await validate(view, { ...content, materials: [] })
    const records = timeline(view), current = focus(records)
    assert.equal(current.prompt.text, question)
    assert.equal(current.answer.text, reply)
    const fixed = pin(records, current.assembled.seq)
    const past = records.slice(0, position({ records }, fixed).index + 1)
    assert.equal(focus(past).answer, undefined)
    assert.equal(focus(past).assembled.request.parts[0].fragmentId, current.prompt.seq)
    assert.equal(position({ records: view.records }, fixed).row, undefined)
    const next = { kind: 'prompt_received', seq: 6, text: '接下来呢？' }
    const pinned = focus([...records, { kind: 'turn_started', seq: 5, turn: 2 }, next])
    assert.equal(pinned.turn, 2)
    assert.deepEqual([...pinned.latest], [next])
    assert.equal(pinned.answer, undefined)
    assert.equal(pinned.assembled, undefined)
  }
})

test('内容模式固定到已脱敏回答，更新与撤回不恢复原文', async () => {
  const session = { id: 'one', seq: 0 }
  const content = { version: 1, dialogue: true, context: false, materials: new Map() }
  const scope = observe(session, 'control', true, content)
  scope.accept(session, event(0, 'user/message', { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '强度？' }] }))
  scope.accept(session, event(1, 'assistant/message', { message: { role: 'assistant', source: { kind: 'model' },
    content: [{ type: 'text', text: '\n'.repeat(512) + '读取 /home/PRIVATE/data.csv，结果 32.6 MPa' }] } }))
  async function latest() {
    const view = teaching(scope.snapshot(), content)
    await validate(view, { ...content, materials: [] })
    assert.doesNotMatch(JSON.stringify(view), /PRIVATE|data\.csv/)
    return { ...view, records: timeline(view) }
  }
  const fixed = pin((await latest()).records, 1)
  scope.accept(session, end(2))
  const { row } = position(await latest(), fixed)
  assert.ok(row.partial && row.text.includes('32.6 MPa'))
  assert.doesNotMatch(JSON.stringify(fixed), /MPa|PRIVATE/)
  scope.disconnect()
  assert.equal(position(await latest(), fixed).row?.text, undefined)
})

test('未挂载不导航，输入区和引导卡在当前会话复用同一页签', () => {
  let mounted, expanded = false, focus, closed = false
  const tabs = []
  function add(kind) { tabs.push({ kind, id: tabs.length + 1 }) }
  const sidebar = {
    mounted: { getSnapshot: () => mounted }, tabsIn: session => { assert.equal(session, 'one'); return tabs },
    isExpanded: () => expanded, toggleExpanded() { expanded = !expanded }, openTab: add,
    focus(id) { focus = id },
  }
  const guide = { signal: new AbortController().signal, actions: {
    openTab(kind, options) { assert.ok(options.replaceTab); add(kind) }, close() { closed = true },
  } }
  open(sidebar, undefined); open(sidebar, 'one', guide)
  mounted = 'one'
  open(sidebar, 'two')
  assert.equal(tabs.length, 0)
  open(sidebar, 'one', guide)
  assert.equal(tabs.length, 1)
  assert.equal(closed, false)
  add('other-pane')
  open(sidebar, 'one')
  assert.equal(focus, 1)
  assert.ok(expanded)
  focus = undefined
  open(sidebar, 'one', guide)
  assert.equal(focus, 1)
  assert.ok(closed)
  assert.equal(tabs.length, 2)
})

function classroom() {
  const tab = new AbortController(), env = { session: 'one', online: {}, expanded: true, hidden: false }
  const owner = { sessionId: env.session, online: env.online, signal: tab.signal }
  const connection = { isLoopback: true, generation: { getSnapshot: () => env.online } }
  const sidebar = { mounted: { getSnapshot: () => env.session }, isExpanded: () => env.expanded }
  const calls = [], stops = []
  let watching = Promise.withResolvers()
  connection.rpc = { async call(channel, method, payload, signal) {
    assert.equal(channel, '/teaching-probe')
    if (method === 'stop') { stops.push(payload.key); return { ok: true, value: null } }
    const pending = Promise.withResolvers()
    const request = { method, payload, signal, reject: pending.reject,
      resolve: value => pending.resolve({ ok: true, value }),
      deny: code => pending.resolve({ ok: false, error: { code, message: 'private', details: {} } }) }
    calls.push(request)
    if (method === 'watch') {
      watching.resolve(request)
      watching = Promise.withResolvers()
    }
    return pending.promise
  } }
  const stream = presentation(send.bind(null, connection), o => eligible(o, connection, sidebar, env.hidden))
  const leave = stream.show(owner)
  return { tab, env, owner, stream, calls, stops, leave, watch: () => watching.promise }
}
const flush = () => new Promise(resolve => setImmediate(resolve))
const prompt = event(0, 'user/message', { source: { kind: 'user-rpc' } })
function update(revision = 1, events = [prompt]) {
  const session = { id: 'one', seq: 0 }
  const scope = observe(session, 'A', true)
  for (const e of events) scope.accept(session, e)
  return { phase: 'connected', revision, view: teaching(scope.snapshot()) }
}

test('只打开不采集；普通会话无需材料，重复授权不改范围，失效立即清屏且不续权', async () => {
  for (const change of [c => c.leave(), c => c.tab.abort(), c => { c.env.hidden = true },
    c => { c.env.expanded = false }, c => { c.env.session = 'two' }, c => { c.env.online = {} }, c => c.stream.clear()]) {
    const c = classroom(), { stream, owner, calls, stops } = c
    assert.equal(calls.length, 0)
    const task = stream.start(owner)
    assert.deepEqual({ ...calls[0].payload }, { sessionId: 'one' })
    calls[0].resolve({ key: 'live' }); await flush()
    calls[1].resolve(update()); await flush()
    const off = stream.subscribe(() => {})
    off(); stream.check()
    await stream.start(owner, true)
    assert.equal(calls.length, 2)
    assert.equal(stream.getSnapshot().view.source, '实测')
    change(c); stream.check()
    assert.equal(stream.getSnapshot().view, undefined)
    assert.ok(calls[1].signal.aborted)
    assert.deepEqual(stops, ['live'])
    Object.assign(c.env, { session: 'one', expanded: true, hidden: false, online: owner.online })
    stream.check(); await task
    assert.equal(calls.length, 2)
  }
})

test('等待激活、连接待事件、同批跟随；心跳不擦除，断开立即清空，只能主动重试', async () => {
  const { owner, calls, stream, watch, stops } = classroom()
  const task = stream.start(owner)
  calls[0].resolve({ key: 'live' }); await flush()
  calls[1].resolve({ phase: 'waiting', revision: 0 })
  const first = await watch()
  assert.equal(stream.getSnapshot().phase, 'waiting')
  assert.equal(stream.getSnapshot().view, undefined)
  assert.deepEqual({ ...first.payload }, { key: 'live', revision: 0 })
  first.resolve(update(1, []))
  const second = await watch()
  assert.equal(stream.getSnapshot().phase, 'connected')
  assert.deepEqual(stream.getSnapshot().view.records, [])
  const batch = update(2, [prompt, event(1, 'step/start'), event(2, 'assistant/message'), end(3)])
  const { records } = batch.view
  assert.deepEqual(records.map(row => row.kind), ['prompt_received', 'step_started', 'model_reply', 'turn_ended'])
  second.resolve(batch)
  const heartbeat = await watch()
  assert.equal(heartbeat.payload.revision, 2)
  heartbeat.resolve({ phase: 'connected', revision: 2 })
  const disconnect = await watch()
  const { view } = stream.getSnapshot()
  for (const row of records) assert.equal(position(view, pin(records, row.seq)).row.kind, row.kind)
  disconnect.deny('teaching/closed'); await task
  assert.equal(stream.getSnapshot().view, undefined)
  assert.equal(stream.getSnapshot().reason, 'disconnected')
  assert.deepEqual(stops, ['live'])
  assert.equal(calls.at(-1), disconnect)
  const retry = stream.start(owner)
  assert.equal(calls.at(-1).method, 'prepare')
  calls.at(-1).deny('teaching/busy'); await retry
  assert.equal(stream.getSnapshot().reason, 'busy')
})

test('本机条件不满足时不发请求，恢复后主动授权；等待中停止，迟到激活不再接收', async () => {
  const { owner, calls, stream, env, watch, stops } = classroom()
  env.expanded = false
  await stream.start(owner)
  assert.equal(stream.getSnapshot().reason, 'unavailable')
  assert.equal(calls.length, 0)
  env.expanded = true
  const task = stream.start(owner)
  calls[0].resolve({ key: 'waiting' }); await flush()
  calls[1].resolve({ phase: 'waiting', revision: 0 })
  const pending = await watch()
  stream.stop(owner)
  assert.ok(pending.signal.aborted)
  pending.resolve(update()); await task
  assert.equal(stream.getSnapshot().view, undefined)
  assert.deepEqual(stops, ['waiting'])
})

test('准备、授权、接收的迟到响应都不能污染新运行，旧实例清理不撤销新票据', async () => {
  for (const phase of ['prepare', 'start', 'watch']) {
    const { owner, calls, stops, stream, leave, watch } = classroom()
    const old = stream.start(owner, true)
    assert.deepEqual({ ...calls[0].payload }, { sessionId: 'one', allowApprovedLine: true })
    if (phase !== 'prepare') { calls[0].resolve({ key: 'old' }); await flush() }
    if (phase === 'watch') {
      calls[1].resolve(update(1, [call(0), result(1)]))
      await watch()
      assert.equal(stream.getSnapshot().view.records[1].text, lines[1])
    }
    const pending = calls.at(-1)
    assert.equal(pending.method, phase)
    leave()
    const other = { ...owner, signal: new AbortController().signal }
    const close = stream.show(other)
    const active = stream.start(other)
    assert.deepEqual({ ...calls.at(-1).payload }, { sessionId: 'one' })
    calls.at(-1).resolve({ key: 'new' }); await flush()
    const fresh = update()
    calls.at(-1).resolve(fresh); await flush()
    leave(); pending.resolve(phase === 'prepare' ? { key: 'old' } : update(2, [call(0)])); await old
    assert.deepEqual(stream.getSnapshot().view.records, fresh.view.records)
    assert.deepEqual(stops, ['old'])
    close(); await active
    assert.deepEqual(stops, ['old', 'new'])
  }
})

test('来源不符、旧端、越权正文、拒绝及异常均不可用，不回显原文', async () => {
  for (const fail of [call => call.reject(Error('private')), call => call.deny('teaching/closed'),
    call => call.resolve({ ...update(), view: { ...update().view, source: '模拟' } }),
    call => call.resolve({ revision: 1, view: update().view }),
    request => request.resolve(update(1, [call(0), result(1)])),
    call => call.resolve({ phase: 'waiting', revision: 0, view: update().view })]) {
    const { owner, calls, stream } = classroom()
    const task = stream.start(owner)
    calls[0].resolve({ key: 'one' }); await flush()
    fail(calls[1])
    await task
    assert.deepEqual({ ...stream.getSnapshot() }, { owner, reason: 'unavailable' })
    assert.equal(calls.length, 2)
  }
})

test('已审摘录发生冲突时，固定位置随当前快照撤回，独立的失败仍可核对', async () => {
  const { owner, calls, stream, watch } = classroom()
  const task = stream.start(owner, true)
  calls[0].resolve({ key: 'one' }); await flush()
  const events = [call(0), result(1), call(2, 'b'), result(3, 'b', true)]
  calls[1].resolve(update(1, events))
  const next = await watch()
  const { records } = stream.getSnapshot().view
  const fixed = pin(records, 1)
  assert.equal(records[1].text, lines[1])
  next.resolve(update(2, [...events, result(4)]))
  const pending = await watch()
  const { view } = stream.getSnapshot()
  assert.ok(view.gaps.includes('调用冲突'))
  const { row } = position(view, fixed)
  assert.equal(row.kind, 'unattributed')
  assert.equal(row.text, undefined)
  assert.equal(view.records[3].error, '文件未找到')
  stream.stop(owner); pending.resolve(update(3)); await task
})

test('错端返回的显示字段、无配对或未审核摘录即使勾选许可也不能上屏', async () => {
  for (const change of [view => { view.records[0].error = 'private' }, view => { view.records[0].turn = 'private' },
    view => { view.gaps = ['private']; view.coverage = '有缺口' }, view => { view.records[2].text = 'private' },
    view => { view.records[2].requestSeq = 0 }, view => { view.gaps = ['调用冲突']; view.coverage = '有缺口' }]) {
    const { owner, calls, stream, stops } = classroom()
    const task = stream.start(owner, true)
    calls[0].resolve({ key: 'one' }); await flush()
    const packet = update(1, [prompt, call(1), result(2)])
    change(packet.view)
    calls[1].resolve(packet)
    await task
    assert.deepEqual({ ...stream.getSnapshot() }, { owner, reason: 'unavailable' })
    assert.deepEqual(stops, ['one'])
  }
})

test('固定只留位置，重复通知不累加，撤回或缺失时不保留旧证据、不代选', () => {
  const records = [{ seq: 1 }, { seq: 2, text: '获准片段' }]
  const fixed = pin(records, 2)
  const view = { records: [...records, { seq: 3 }], latestSeq: 3 }
  for (let i = 0; i < 2; i++) {
    assert.equal(position(view, fixed).added, 1)
    assert.equal(position(view, fixed).row.seq, 2)
  }
  view.records[1] = { seq: 2, kind: 'unattributed' }
  assert.equal(position(view, fixed).row.text, undefined)
  view.records.splice(1, 1)
  assert.equal(position(view, fixed).row, undefined)
  assert.equal(position(view, null).row.seq, 3)
  view.records.push({ seq: 4, kind: 'unknown' })
  assert.equal(position(view, null).row.kind, 'unknown')
  assert.equal(position({ records: [], latestSeq: null }, null).row, undefined)
})
