import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { tap } from '../probe/context.mjs'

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
    assert.ok(!/PRIVATE|teaching-[ab]|dsh-teaching-|\.txt|local-test|fixture|请简短回答/.test(JSON.stringify(response.value)), '隔离响应含未授权内容')
    return response.value
  }
}

export async function readPages(send, reader, { body }) {
  assert.ok(body && body.pages > 0 && body.pages <= 8 && !body.truncated)
  let text = ''
  for (let page = 0; page < body.pages; page++) {
    const part = await send('page', { ...reader, id: body.id, page })
    assert.ok(part.page === page && part.pages === body.pages && part.masked === body.masked && !part.truncated)
    text += part.text
  }
  return text
}

// Controlled, non-sensitive writes via actual Session.append, not model output.
export async function verifyRpc(ctx, installConnection, entry, b, target, restore) {
  // Only the legacy synthetic suite needs to load the reviewed timetable.
  const { call, result, lines } = await import('./events.mjs')
  const surface = { surfaceOp: 'append' }
  function request(session, turn) {
    return session.append('tool/call', { ...call(session.seq, 'PRIVATE-call').data, turn })
  }
  function reply(session, turn) {
    const data = result(session.seq, 'PRIVATE-call').data
    return session.append('tool/result', { ...data, turn, message: { ...data.message, id: 'tool-' + session.seq } }, surface)
  }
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

// checkLoop only: the adapter and both tools are in-memory, with no provider
// plugin, credential, filesystem access or Session persistence.
export async function verifyModelContext(ctx, send, { LlmAdapter, createUserMessage, validate }) {
  const agentOptions = { provider: 'local-lab', model: 'classroom' }
  const content = { version: 2, dialogue: true, context: true, materials: [], verifiedAdditions: true }
  const question = '请测量这个盒子。', answer = '测量完成。', unapproved = 'PRIVATE reading'
  const before = 'Begin measurements.\n' + 'Keep units with each measurement.\n'.repeat(130).slice(0, 4070)
  const after = ' 32.6 MPa, 12.4%.\nEnd measurements.'
  const instruction = before + ' C:\\Demo\\PRIVATE.csv' + after
  const parameters = { type: 'object', required: ['box'], additionalProperties: false, properties: {
    box: { type: 'object', required: ['unit', 'size'], additionalProperties: false, properties: {
      unit: { type: 'string', enum: ['mm', 'cm'] }, size: { type: 'integer' },
    } },
  } }
  const definitions = [
    { name: 'measure_box', description: 'Measure a box.', parameters },
    { name: 'compare_box', description: 'Compare with the reference box.', parameters },
  ]
  const args = { box: { unit: 'mm', size: 17 } }
  const block = { type: 'tool-call', id: 'box-call', name: definitions[0].name, arguments: JSON.stringify(args) }
  const stack = new AsyncDisposableStack()
  let inputs, executions, outcome, approvals, results
  class Local extends LlmAdapter {
    async resolveModel(provider, id) { return { provider, id, name: id, context: { contextWindow: 8192 } } }
    async *stream({ messages, tools, signal }) {
      signal.throwIfAborted()
      inputs.push({ messages: messages.map(({ role, content }) => ({ role, content })), tools })
      if (inputs.length === 1) {
        yield { type: 'block-start', index: 0, blockType: block.type }
        yield { type: 'tool-call-delta', index: 0, id: block.id, name: block.name, argumentsDelta: block.arguments }
        yield { type: 'block-end', index: 0, block }
        yield { type: 'usage', usage: { inputTokens: 1200, cacheReadTokens: 80, cacheWriteTokens: 20, outputTokens: 17 } }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      assert.equal(inputs.length, 2)
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text: answer }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: answer } }
      yield { type: 'finish', reason: { kind: 'stop' } } // Deliberately no usage.
    }
  }
  async function run(setting) {
    inputs = []; executions = []; approvals = []; results = []
    let faults = 0
    const handle = await ctx.agents.create({ sessionId: randomUUID(), agentOptions })
    await using runScope = new AsyncDisposableStack()
    runScope.defer(() => handle.dispose())
    const { agent } = handle
    if (setting === 'fault') runScope.defer(ctx.on('llm/stream', tap(() => { throw Error('observation') }, () => faults++)))
    const lease = setting !== 'off' && await send('prepare', { sessionId: agent.session.id, content })
    if (lease) runScope.defer(() => send('stop', lease))
    const initial = lease && await send('start', lease)
    agent.followup(createUserMessage({ source: { kind: 'user-rpc' }, content: [{ type: 'text', text: question }] }))
    await agent.whenIdle()
    assert.equal(inputs.length, 2)
    assert.equal(faults, setting === 'fault' ? 2 : 0)
    assert.deepEqual(approvals, [[block.name, block.id]])
    const allowed = outcome === 'allowed-once'
    assert.deepEqual(results, [allowed ? undefined : outcome === 'rejected' ? 'APPROVAL_REJECTED' : 'APPROVAL_CANCELLED'])
    assert.deepEqual(executions, allowed ? [{ name: block.name, arguments: args }] : [])
    if (lease && allowed) await inspect({ ...lease, reader: initial.reader }, initial.revision)
    return inputs
  }
  async function inspect(reader, previous) {
    const { view, revision } = await send('watch', { ...reader, revision: previous })
    await validate(view, content)
    assert.ok(view.version === 2 && !view.stopped && !view.gaps.length && view.requests.length === 2)
    async function read(item) {
      const text = await readPages(send, { ...reader, revision }, item)
      assert.ok(!/PRIVATE|Demo|\.csv/.test(text))
      return text
    }
    const [first, second] = view.requests
    assert.ok(first.turn === second.turn && second.step === first.step + 1 && !first.delta && !first.verified)
    const calls = view.records.filter(r => r.kind === 'tool_request')
    const returned = view.records.find(r => r.kind === 'tool_result_success')
    const replies = view.records.filter(r => r.kind === 'model_reply')
    assert.ok(calls.length === 1 && calls[0].name === block.name && returned?.requestSeq === calls[0].seq)
    assert.ok(replies.length === 2 && first.after < replies[0].seq && replies[0].seq < calls[0].seq &&
      calls[0].seq < returned.seq && returned.seq <= second.after && second.after < replies[1].seq)
    assert.ok(await read(first.parts.find(p => p.source === '当前提问')) === question)
    assert.ok(await read(replies[1]) === answer)
    assert.ok(isDeepStrictEqual(JSON.parse(await read(calls[0])), executions[0]))
    assert.ok(!returned.body && !returned.fragmentId && view.records.at(-1).kind === 'turn_ended')
    assert.ok(first.inputTokens === 1300 && first.usageSeq === replies[0].seq && second.inputTokens === undefined && second.usageSeq === undefined)
    for (const [i, request] of view.requests.entries()) {
      assert.ok(request.model === agentOptions.model && request.contextWindow === 8192)
      const messages = request.parts.filter(p => p.role !== 'definition')
      const tools = request.parts.filter(p => p.role === 'definition')
      assert.deepEqual(messages.map(p => p.role), inputs[i].messages.map(m => m.role))
      assert.deepEqual(tools.map(p => p.name), inputs[i].tools.map(t => t.name))
      for (const [j, tool] of tools.entries()) {
        const schema = JSON.parse(await read(tool))
        assert.ok(isDeepStrictEqual(schema, inputs[i].tools[j]))
      }
      const system = messages.find(p => p.role === 'system')
      const text = await read(system)
      assert.ok(system.body.masked && system.body.pages > 1 && text.startsWith(before) && text.endsWith(after))
      assert.ok(messages.some(p => p.source === '运行上下文' && !p.body && !p.fragmentId))
    }
    const added = second.parts.filter(p => p.role === 'assistant' || p.role === 'tool')
    assert.deepEqual(added.map(p => p.seq), [replies[0].seq, returned.seq])
    assert.ok(isDeepStrictEqual(JSON.parse(await read(added[0])), executions[0]))
    assert.ok(!added[1].body && !added[1].fragmentId)
    assert.equal(second.delta.from, first.id)
    assert.deepEqual(second.delta.added, added.map(p => p.id))
    const page = { ...reader, revision, id: first.parts.find(p => p.role === 'system').body.id, page: 0 }
    await send('page', { ...page, revision: previous }, 'teaching/closed')
    await send('hide', reader)
    await send('page', page, 'teaching/closed')
  }
  try {
    stack.defer(ctx.systemPrompt.section({ name: 'box-rules', order: 1, complete: true, text: instruction }))
    stack.defer(ctx.systemPrompt.context({ name: 'box-runtime', order: 1, required: true, text: 'PRIVATE context' }))
    stack.defer(ctx.llm.registerAdapter([agentOptions.provider], new Local()))
    for (const definition of definitions) stack.defer(ctx.tools.register({ ...definition,
      output: { schema: { type: 'string' }, render: (_, text) => [{ type: 'text', text }] },
      async execute(args) { executions.push({ name: definition.name, arguments: args }); return unapproved },
    }))
    // Isolated loop only. Exercise the real tool pipeline; the approval UI is a fixture.
    assert.equal(ctx.get('approval'), undefined)
    ctx.provide('approval', { async request({ toolName, callId }) {
      approvals.push([toolName, callId])
      return outcome
    } })
    stack.defer(ctx.on('tools/pre-execute', async (exec, next) => exec.name === block.name ? { kind: 'ask' } : next()))
    stack.defer(ctx.on('tools/result', (_, result) => { results.push(result.error?.info?.code) }))
    for (outcome of ['allowed-once', 'rejected', 'cancelled']) {
      const baseline = await run('off')
      assert.ok(baseline.every(input => input.tools.length === 2 && input.messages.some(m => m.role === 'system' &&
        m.content.some(b => b.text === instruction))))
      assert.ok(!baseline[0].messages.some(m => m.role === 'assistant' || m.role === 'tool'))
      assert.equal(baseline[1].messages.some(m => m.role === 'tool' && m.content.some(b => b.text === unapproved)), outcome === 'allowed-once')
      for (const setting of ['on', 'fault']) assert.ok(isDeepStrictEqual(await run(setting), baseline), '观察开关改变了适配器输入')
    }
  } finally { await stack.disposeAsync() }
}
