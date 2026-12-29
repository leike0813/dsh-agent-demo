import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { call, result, lines } from './events.mjs'

// Only the loopback carrier, registry and admitted owner are stand-ins. Use the
// installed Client codec and the handler registered by the actual Host plugin.
export async function transport(ctx, installConnection) {
  const peer = { principal: { kind: 'owner' }, signal: new AbortController().signal }
  let handler
  ctx.provide('webServer', { host: '127.0.0.1' })
  ctx.provide('connection', { allowsRemoteAuthorities: false, rpc: {
    handle(path, fn) {
      assert.equal(path, '/teaching-probe')
      handler = fn
    },
  } })
  await ctx.loader.await()
  assert.equal(typeof handler, 'function')
  const client = {}
  installConnection({ provide(name, service) { client[name] = service } }, { transport: {
    async fetch(path, { body, signal }) {
      const { method, payload, rpcId } = JSON.parse(body)
      assert.equal(path, 'teaching-probe/' + method)
      const result = await handler(method, payload, signal, peer)
      return Response.json({ type: 'server-response', result, rpcId })
    },
  } })
  return async (method, payload, expectedError) => {
    const response = await client.connection.rpc.call('/teaching-probe', method, payload, AbortSignal.timeout(3800))
    if (expectedError) {
      assert.equal(response.ok, false)
      assert.equal(response.error.code, expectedError)
      return
    }
    assert.ok(response.ok, '隔离示教通道拒绝 ' + method)
    assert.doesNotMatch(JSON.stringify(response.value), /PRIVATE|teaching-[ab]|\.txt|local-test|fixture|请简短回答/)
    return response.value
  }
}

// Controlled, non-sensitive writes via actual Session.append, not model output.
const surface = { surfaceOp: 'append' }
function request(session, turn) {
  return session.append('tool/call', { ...call(session.seq, 'PRIVATE-call').data, turn })
}
function reply(session, turn) {
  const data = result(session.seq, 'PRIVATE-call').data
  return session.append('tool/result', { ...data, turn, message: { ...data.message, id: 'tool-' + session.seq } }, surface)
}

export async function verifyRpc(ctx, installConnection, entry, b, target, restore) {
  const send = await transport(ctx, installConnection)
  const listeners = () => ['session/event', 'session/created', 'session/disposed'].map(name =>
    ctx.events.dispatch('emit', [name]).length)
  const baseline = listeners()
  const idle = () => assert.deepEqual(listeners(), baseline)
  const toggle = async disabled => {
    await ctx.loader.update(entry, { disabled })
    await ctx.loader.await()
    idle()
  }
  let lease, state
  async function watch() {
    const next = await send('watch', { ...lease, revision: state.revision })
    assert.ok(next.revision > state.revision)
    assert.equal(next.phase, 'connected')
    assert.equal(next.view.source, '实测')
    state = next
    return next.view
  }

  lease = await send('prepare', { sessionId: target })
  assert.equal(listeners()[0], baseline[0]) // identity guards only, no event capture
  state = await send('start', lease)
  assert.equal(state.phase, 'waiting')
  assert.ok(!state.view)
  b.append('turn/start', { turn: 1 })
  await send('prepare', { sessionId: b.id }, 'teaching/busy')
  const a = await restore()
  const first = a.append('turn/start', { turn: 2 })
  const prompt = a.append('user/message', { role: 'user', id: 'question', source: { kind: 'user-rpc' },
    content: [{ type: 'text', text: 'PRIVATE' }] }, surface)
  const step = a.append('step/start', { turn: 2, step: 1 })
  const pending = request(a, 2)
  const before = await watch()
  assert.deepEqual(before.records.map(r => [r.seq, r.kind]), [
    [first.seq, 'turn_started'], [prompt.seq, 'prompt_received'], [step.seq, 'step_started'], [pending.seq, 'tool_request'],
  ])
  assert.deepEqual(before.gaps, [])
  assert.equal(before.records.at(-1).schedule, true)
  assert.ok(!JSON.stringify(before).includes(lines[1]))
  // The competing Session runs while connected, before the target result exists.
  b.append('step/start', { turn: 1, step: 1 })
  const heartbeat = await send('watch', { ...lease, revision: state.revision })
  assert.equal(heartbeat.revision, state.revision)
  const returned = reply(a, 2)
  const after = await watch()
  assert.deepEqual(after.records.slice(0, -1), before.records)
  assert.equal(after.records.at(-1).seq, returned.seq)
  assert.equal(after.records.at(-1).kind, 'tool_result_success')
  assert.equal(after.records.at(-1).requestSeq, pending.seq)
  assert.ok(!JSON.stringify(after).includes(lines[1]))
  assert.ok(after.records.every(r => !r.text && !r.added))
  await send('stop', lease)
  idle()
  a.append('step/end', { turn: 2, step: 1 })
  a.append('turn/end', { turn: 2, reason: { kind: 'completed' } })
  await send('watch', { ...lease, revision: state.revision }, 'teaching/closed')

  lease = await send('prepare', { sessionId: b.id, allowApprovedLine: true })
  state = await send('start', lease)
  assert.equal(state.phase, 'connected')
  assert.deepEqual(state.view.records, [])
  request(b, 1)
  const approved = reply(b, 1)
  const matched = await watch()
  assert.equal(matched.records.at(-1).text, lines[1])
  assert.equal(matched.records.at(-1).added, true)
  reply(b, 1)
  const corrected = await watch()
  assert.equal(corrected.records.find(r => r.seq === approved.seq)?.kind, 'unattributed')
  assert.ok(corrected.gaps.includes('调用冲突'))
  assert.ok(!JSON.stringify(corrected).includes(lines[1]))
  assert.ok(corrected.records.every(r => !r.added && !r.call))

  await toggle(true)
  b.append('step/end', { turn: 1, step: 1 })
  await toggle(false)
  await send('watch', { ...lease, revision: state.revision }, 'teaching/closed')
  lease = await send('prepare', { sessionId: b.id })
  state = await send('start', lease)
  assert.deepEqual(state.view.records, [])
  const last = b.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  assert.deepEqual((await watch()).records.map(r => [r.seq, r.kind]), [[last.seq, 'turn_ended']])
  await send('stop', lease)
  idle()

  // Local registration is independent of the browser's requested subset.
  const alias = '实验记录', file = 'sample.txt', value = '蓝色长方形'
  const linesByNumber = { 3: createHash('sha256').update(value).digest('hex') }
  await ctx.loader.update(entry, { config: { materials: [{ alias, file, lines: linesByNumber }] } })
  await ctx.loader.await()
  const content = { version: 1, dialogue: false, context: false, materials: [{ alias, lines: [3] }] }
  await send('prepare', { sessionId: a.id, content: { ...content, materials: [{ alias, lines: [2] }] } }, 'teaching/closed')
  lease = await send('prepare', { sessionId: a.id, content })
  state = await send('start', lease)
  a.append('turn/start', { turn: 3 })
  a.append('step/start', { turn: 3, step: 1 })
  const args = { file_path: file, offset: 3, limit: 1 }
  a.append('tool/call', { ...call(a.seq, 'local-read', args).data, turn: 3 })
  const pendingRead = await watch()
  assert.deepEqual(pendingRead.records.at(-1).read, { alias, offset: 3, limit: 1 })
  assert.deepEqual(pendingRead.fragments, [])
  const data = result(a.seq, 'local-read', false, `2: PRIVATE\n3: ${value}`).data
  a.append('tool/result', { ...data, turn: 3, message: { ...data.message, id: 'tool-' + a.seq } }, surface)
  const received = await watch()
  assert.deepEqual(received.fragments.map(f => f.text), [`3: ${value}`])
  assert.ok(received.records.at(-1).added)
  await send('stop', lease)
  idle()
}
