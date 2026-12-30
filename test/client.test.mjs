import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import { call, result, lines, event, end } from '../examples/events.mjs'
import { observe } from '../probe/observe.mjs'
import { teaching } from '../probe/teaching.mjs'

// Run the classic script's non-browser branch. No React, layout or DOM substitute.
const { open, eligible, send, presentation, pin, position, workspacePermission, validate, timeline, focus, navigate, playback, partChanges,
  checkPage, through, compressionAt, readingAt, handoff, toolAction } = runInNewContext(
  await readFile(new URL('../probe/client.js', import.meta.url), 'utf8'),
  { AbortController, AbortSignal, setTimeout, clearTimeout, crypto, TextEncoder })

test('旧协议版本、正文范围、字段及引用在显示前核对', async () => {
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
    const { reading } = navigate({}, { type: 'read', seq: current.prompt.seq, turn: current.turn, at: current.assembled.seq }, records)
    assert.equal(readingAt(reading, current, records), current.prompt)
    const later = [...records, { kind: 'assembled', seq: 'R2', turn: 1, request: { id: 2 } }]
    assert.equal(readingAt(reading, focus(later), later), later.at(-1))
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
    assert.equal(pinned.assembled, current.assembled)
  }
})

test('三轮阅读与收起不固定；回放只显示该次输入之前的内容', () => {
  const records = []
  let state = { fixed: null, reading: null }
  const go = (type, seq) => { state = navigate(state, { type, seq }, records) }
  const frame = () => focus(records.slice(0, position({ records }, state.fixed).index + 1))
  for (let turn = 1; turn <= 3; turn++) {
    records.push({ seq: turn * 3, turn, kind: 'turn_started' }, { seq: turn * 3 + 1, turn, kind: 'prompt_received' })
    assert.equal(frame().assembled?.request.id, turn === 1 ? undefined : turn - 1)
    records.push({ seq: `R${turn}`, turn, kind: 'assembled', request: { id: turn } })
    go('read', `R${turn}`)
    assert.ok(state.reading.context)
    records.push({ seq: turn * 3 + 2, turn, kind: 'model_reply' })
    assert.equal(frame().answer.turn, turn)
    go('read', turn * 3 + 1); go('toggle')
    assert.equal(state.fixed, null)
    assert.equal(state.reading, null)
  }
  go('seek', 'R2'); go('toggle')
  assert.equal(frame().assembled.request.id, 2)
  assert.equal(frame().answer, undefined)
  go('live')
  assert.equal(frame().answer.turn, 3)
  assert.ok(state.reading.context)
})

test('播放按实际停留逐步前进，刷新不重置，追赶与撤回不重播旧内容', () => {
  const records = ['tool_request', 'tool_result_success', 'assembled'].map((kind, i) => ({ kind, seq: i === 2 ? 'R2' : i }))
  let cursor = playback(records, null, 100)
  assert.equal(cursor.seq, 0)
  assert.ok(cursor.until > 100)
  assert.equal(playback(structuredClone(records), cursor, cursor.until - 1), cursor)
  const caughtUp = playback(records, cursor, 101, true)
  assert.equal(caughtUp.seq, 'R2')
  assert.equal(playback(records, caughtUp, 102, true), caughtUp)
  const after = playback(records, cursor, cursor.until)
  assert.equal(after.seq, 1)
  assert.ok(after.until > cursor.until)
  assert.equal(playback(records, after, after.until).seq, 'R2')
  assert.equal(playback(records.slice(2), after, cursor.until + 1).seq, 'R2')
  assert.equal(playback([], after, 200), null)
  assert.equal(playback(records.slice(0, 1), cursor, 6000), cursor)
  cursor = playback(records, cursor, 6100)
  assert.equal(cursor.seq, 1)
  assert.ok(cursor.until > 6100)
})

const rich = { version: 2, dialogue: true, context: true, verifiedAdditions: true, materials: [] }

// Synthetic v3 projection. A file excerpt and the tool's actual message are
// different versions; only the latter appears in the subsequent input.
function workspaceView() {
  const body = id => ({ id, pages: 1, masked: false, truncated: false })
  const pending = { id: 1, op: 'read', state: 'pending', offset: 2, limit: 10 }
  const read = { ...pending, name: '甲组/数据.txt', id: 3, state: 'ok', limit: 1, partial: true, body: body(10) }
  const other = { ...pending, id: 2, name: '乙组/数据.txt' }
  const edit = { id: 3, op: 'edit', name: read.name, state: 'pending' }
  const records = []
  function add(kind, fields) {
    records.push({ seq: records.length, kind, turn: 1, ms: 1, visibility: '隐藏', ...fields })
  }
  add('turn_started')
  add('tool_request', { call: 1, step: 1, activities: [pending] })
  add('tool_request', { call: 2, step: 1, activities: [other] })
  add('tool_result_failure', { call: 2, step: 1, requestSeq: 2, activities: [{ ...other, state: 'missing' }] })
  add('tool_result_success', { call: 1, step: 1, requestSeq: 1, activities: [{ ...read, replaces: 1 }], body: body(11) })
  add('tool_request', { call: 3, step: 2, activities: [edit] })
  add('tool_result_success', { call: 3, step: 2, requestSeq: 5, activities: [
    { ...edit, state: 'ok', body: body(12) }, { id: 4, op: 'delete', state: 'skipped' }] })
  add('tool_request', { call: 4, step: 2, name: 'measure' })
  add('tool_result_unknown', { call: 4, step: 2, requestSeq: 7 })
  add('model_reply', { step: 3 })
  add('turn_ended')
  add('turn_started', { turn: 2 })
  const part = { id: 1, role: 'tool', source: '工具返回', seq: 4, body: body(11) }
  return { source: '实测', version: 3, windowed: false, fragments: [], records, gaps: [], stopped: false,
    coverage: '局部', requestInclusion: '未知', latestSeq: 11,
    requests: [{ id: 1, after: 4, turn: 1, step: 2, coverage: '完整', parts: [part] }] }
}

test('工作区协议拒绝越权、越界、错配及以文件片段冒充实际输入', async () => {
  const view = workspaceView()
  await validate(view, workspacePermission)
  for (const permission of [rich, { ...workspacePermission, materials: [] }, { ...workspacePermission, workspace: false }]) {
    await assert.rejects(validate(view, permission))
  }
  for (const name of ['', '.', '..', '/tmp', 'C:/a', 'a\\b', 'a//b', 'a/../b', 'a/.env', 'a/%2f', 'a/CON.txt',
    'a/\u202eabc', 'a/．．/b', 'x'.repeat(241)]) {
    const packet = workspaceView()
    packet.records[2].activities[0].name = name
    if (name === '.') await validate(packet, workspacePermission)
    else await assert.rejects(validate(packet, workspacePermission))
  }
  for (const change of [
    (r, a) => { a.id = 2 ** 53 }, (r, a) => { a.op = 'raw' }, (r, a) => { a.state = 'pending' },
    (r, a) => { a.partial = false }, (r, a) => { a.offset = 0 }, (r, a) => { a.limit = -1 }, (r, a) => { a.raw = 'X' },
    (r, a) => { a.replaces = 2 }, (r, a) => { a.body.pages = 34 }, (r, a) => { delete a.name },
    (r, a) => { r[1].activities[0].body = a.body }, r => { r[1].activities[0].state = 'ok' },
    r => { r[1].activities[0].replaces = 2 }, r => { r[3].activities[0].body = r[4].body },
    r => { r[4].activities = [] }, r => { r[4].activities = Array(33).fill(r[4].activities[0]) },
    r => { r[4].requestSeq = 2 }, r => { r[4].added = true }, r => { r[0].activities = r[1].activities },
    r => { r[3].error = '文件未找到' }, r => { r[8].body = r[4].body }, r => { delete r[4].activities },
    (r, a, v) => { v.requests[0].parts[0].body = a.body }, (r, a, v) => { v.requests[0].parts[0].body.masked = true },
    r => { delete r[2].activities }, (r, a, v) => { v.stopped = true; v.requests = [] },
  ]) {
    const packet = workspaceView()
    change(packet.records, packet.records[4].activities[0], packet)
    await assert.rejects(validate(packet, workspacePermission))
  }
  const full = workspaceView()
  full.requests = []
  full.records = Array.from({ length: 16 }, (_, i) => ({ ...view.records[1], seq: i, call: i + 1,
    activities: Array.from({ length: 32 }, (_, n) => ({ id: i * 32 + n + 1, op: 'patch', state: 'pending' })) }))
  full.latestSeq = 15
  await validate(full, workspacePermission)
  full.records.push({ ...view.records[1], seq: 16, call: 17 }); full.latestSeq++
  await assert.rejects(validate(full, workspacePermission))
})

test('资源按帧和编号归并：逆序返回、请求改名、同名文件、后续修改与跨轮回放', () => {
  const records = timeline(workspaceView())
  const at = seq => through(records, records.findIndex(r => r.seq === seq))
  const frame = seq => focus(at(seq))
  const latest = seq => frame(seq).resources[0].history.at(-1).item
  assert.equal(frame(0).resources.length, 0)
  assert.equal(latest(1).state, 'pending')
  assert.equal(latest(1).name, undefined)
  assert.equal(latest(1).body, undefined)
  assert.equal(latest(3).state, 'missing')
  assert.equal(frame(3).resources[1].id, 1)
  assert.equal(latest(4).body.id, 10)
  assert.equal(frame('R1').assembled.request.parts[0].body.id, 11)
  assert.equal(frame(4).tool.body.id, 11)
  assert.equal(latest(5).body, undefined)
  const end = frame(10)
  assert.deepEqual(Array.from(end.resources, r => r.id), [4, 3, 2])
  assert.equal(end.resources[0].history[0].item.state, 'skipped')
  assert.equal(end.resources[2].history.at(-1).item.state, 'missing')
  assert.equal(frame(11).resources.length, 0)
  const state = navigate({ fixed: null }, { type: 'resource', seq: 1, index: 0 }, records)
  assert.equal(state.fixed, null)
  const detail = readingAt(state.reading, end, at(10))
  assert.equal(detail.id, 3)
  assert.equal(detail.entry.item.body.id, 12)
  const fromCall = navigate(state, { type: 'resource', seq: 4, index: 0, exact: true }, records)
  assert.equal(fromCall.fixed, null)
  assert.equal(readingAt(fromCall.reading, end, at(10)).entry.item.body.id, 10)
  assert.deepEqual(Array.from(detail.history, e => [e.row.call, e.item.body?.id]), [[1, undefined], [1, 10], [3, undefined], [3, 12]])
  assert.equal(readingAt(state.reading, frame(11), records), undefined)
  const seek = navigate(state, { type: 'seek', seq: 1 }, records)
  const past = through(records, position({ records }, seek.fixed).index)
  assert.equal(focus(past).resources.length, 1)
  assert.equal(readingAt(seek.reading, focus(past), past).activities[0].state, 'pending')
  const expired = at(10).slice(5)
  assert.equal(readingAt(state.reading, focus(expired), expired), undefined)
  const withdrawn = at(10).map(r => ({ ...r, activities: undefined }))
  assert.equal(readingAt(state.reading, focus(withdrawn), withdrawn), undefined)
  assert.equal(navigate(seek, { type: 'live' }, records).fixed, null)
})

test('只有证实的文件影响产生对应交接；轮末未返回不补造结果', async () => {
  const { records } = workspaceView()
  assert.equal(handoff(records[1]), undefined)
  assert.equal(handoff(records[4]), 'space')
  assert.equal(handoff(records[6]), 'tool')
  assert.notEqual(toolAction(records[6]).mark, 'ok')
  for (const [state, message] of [['failed', /部分失败/], ['unknown', /未确认/]]) {
    const packet = workspaceView()
    const batch = packet.records[6]
    batch.activities.splice(1, 0, { id: 5, op: 'edit', state }, { id: 6, op: 'write', state: 'ok' })
    await validate(packet, workspacePermission)
    assert.match(toolAction(batch).title, message)
    assert.notEqual(toolAction(batch).mark, 'ok')
    assert.equal(handoff(batch), 'tool')
  }
  for (const state of ['denied', 'cancelled', 'unknown', 'skipped', 'failed', 'missing']) {
    const packet = workspaceView()
    const result = packet.records[3]
    result.kind = state === 'unknown' ? 'tool_result_unknown' : 'tool_result_failure'
    result.activities[0].state = state
    await validate(packet, workspacePermission)
    assert.equal(handoff(result), undefined)
    if (state === 'denied' || state === 'cancelled') {
      assert.match(toolAction(result).title, state === 'denied' ? /拒绝/ : /取消/)
      assert.notEqual(toolAction(result).mark, 'fail')
    }
  }
  const partial = records.slice(0, 7)
  partial[5].activities.push({ id: 9, op: 'move', state: 'pending' })
  assert.equal(focus(partial.slice(0, 6)).resources[0].history[0].item.state, 'pending')
  assert.equal(focus(partial).resources.find(r => r.id === 9).history[0].item.state, 'unknown')
  for (const kind of ['turn_ended', 'turn_canceled', 'turn_stopped']) {
    const past = records.slice(0, 2)
    const closed = focus([...past, { seq: 2, turn: 1, kind }]).resources[0]
    assert.equal(closed.history.length, 1)
    assert.equal(closed.history[0].item.state, 'unknown')
    assert.equal(focus(past).resources[0].history[0].item.state, 'pending')
  }
})

test('滚动 40 轮校验实际输入，旧位置不代选，历史定义不跟随配置，正文不互串', async () => {
  const session = { id: 'rolling', seq: 0 }, content = { ...rich, materials: new Map() }
  const scope = observe(session, 'control', true, content)
  let seq = 0, fixed
  const definition = { name: 'measure', description: '参考值 32.6 MPa', parameters: { type: 'object' } }
  for (let turn = 1; turn <= 40; turn++) {
    const signal = new AbortController().signal
    const step = 1, emit = (type, data = {}) => scope.accept(session, { seq: seq++, type, data: { turn, step, ...data } })
    emit('turn/start'); emit('step/start')
    const message = { role: 'user', source: { kind: 'user-rpc' }, content: [{ type: 'text', text: `第 ${turn} 轮` }] }
    scope.accept(session, { seq: seq++, type: 'user/message', data: message })
    scope.boundary.prepare({ agent: { session }, turn, step, signal })
    scope.boundary.capture({ sessionId: session.id, messages: [message], tools: [definition], signal }, () => true, () => session)
    emit('step/end'); emit('turn/end', { reason: { kind: 'completed' } })
    const view = teaching(scope.snapshot(), content)
    await validate(view, rich)
    const records = timeline(view)
    if (turn === 1) fixed = pin(records, 'R1')
    if (turn === 40) {
      assert.ok(view.windowed)
      assert.equal(position({ records }, fixed).row, undefined)
      const body = focus(records).assembled.request.parts.at(-1).body
      definition.description = '替换后的配置'
      const page = scope.page(body.id, 0)
      assert.equal(JSON.parse(checkPage(body, 0, page)).description, '参考值 32.6 MPa')
      for (const bad of [{ raw: 'PRIVATE' }, { page: 1 }, { pages: 2 }, { masked: true }, { text: 'x'.repeat(4097) }]) {
        assert.throws(() => checkPage(body, 0, { ...page, ...bad }))
      }
      await assert.rejects(validate(view, { ...rich, version: 1 }))
      await assert.rejects(validate(view, { ...rich, dialogue: false }))
    }
  }
})

test('压缩按实际替换与调用位置对照：不提前显示用量、后续输入，不混同用户提问', async () => {
  const { view } = update()
  const body = { id: 7, pages: 1, masked: false, truncated: false }
  const part = { role: 'user', source: '当前提问', seq: 0, id: 1, body }
  const first = { id: 10, after: 0, turn: 1, step: 1, coverage: '完整', parts: [part], inputTokens: 17, usageSeq: 1 }
  const checkpoint = { id: 2, seq: 4, role: 'user', source: '压缩摘要', compact: 1, body: { ...body, id: 8, quoted: true } }
  const second = { id: 11, after: 6, turn: 2, step: 1, coverage: '完整', parts: [checkpoint, { ...part, id: 3, seq: 6 }] }
  Object.assign(view, { version: 2, windowed: true, fragments: [], requests: [first, second], latestSeq: 6 })
  function add(kind, fields) { view.records.push({ seq: view.records.length, ms: 1, kind, visibility: '隐藏', ...fields }) }
  add('model_reply', { turn: 1, step: 1 }); add('compaction_start', { compact: 1 })
  add('compaction_summary', { compact: 1, auxiliary: true })
  add('compaction_replaced', { compact: 1, shadowed: [0, 1], omitted: [1], before: 10, body: checkpoint.body,
    originals: [{ seq: 0, role: 'user', body }] })
  add('compaction_end', { compact: 1 }); add('prompt_received', { turn: 2 })
  await validate(view, rich)
  const records = timeline(view), at = seq => through(records, records.findIndex(item => item.seq === seq))
  assert.equal(focus(at('R10')).assembled.request.inputTokens, undefined)
  assert.equal(focus(at(1)).assembled.request.inputTokens, 17)
  assert.equal(compressionAt(at(3), 1).replaced, undefined)
  const waiting = compressionAt(at(4), 1)
  assert.equal(waiting.before.id, 10)
  assert.equal(waiting.after, undefined)
  assert.equal(focus(at(4)).prompt.seq, 0)
  assert.equal(waiting.replaced.originals[0].body.id, 7)
  const actual = compressionAt(records, 1)
  assert.equal(actual.after.id, 11)
  assert.equal(actual.changes.get(2), '压缩摘要')
  assert.equal(actual.changes.get(3), '另行新增')
  assert.equal(compressionAt([...at(4), { ...waiting.replaced, compact: 2 }, ...records.slice(-1)], 1).superseded, true)
  for (const change of [v => v.records[4].omitted.push(3), v => v.records[4].before = 11,
    v => v.requests[1].parts[0].compact++, v => v.requests[0].usageSeq = 4,
    v => v.requests[0].parts[0].body.private = true, v => v.requests[0].parts[0].source = '运行上下文',
    v => v.requests[1].delta = { from: 10, added: [2, 3], kept: [], removed: [1], changed: [], omitted: [] }]) {
    const wrong = structuredClone(view); change(wrong)
    await assert.rejects(validate(wrong, rich))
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
