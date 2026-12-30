// Only the isolated Electron child of verify-host.mjs uses this suite. No
// provider, network transport, persisted Sessions or approval stand-in here.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, unlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { readPages, transport } from './verify-rpc.mjs'
import { reply } from './local-file-case.mjs'

export const sample = '试验.csv', output = '报告.md', alternate = 'second'
export const workspacePlugins = [
  ['sandbox-policy', { mode: 'workspace-write' }], ['fs-sandbox'], ['working-directory'],
  ['fs-observation-policy'], ['tool-fs', { readImage: false, applyPatch: false }],
].map(([id, config]) => ({ id, name: '@deepseek-ai/dsh-' + id, config }))

const content = { version: 3, dialogue: true, context: true, verifiedAdditions: true, workspace: true }
const legacy = { version: 2, dialogue: true, context: true, verifiedAdditions: true, materials: [] }
const plan = [
  ['read', { file_path: sample, offset: 2, limit: 1 }],
  ['read', { file_path: output }],
  ['write', { file_path: output, content: '尺寸：17 mm' }],
  ['edit', { file_path: output, old_string: '17 mm', new_string: '18 mm' }],
  ['read', { file_path: output }],
]

async function inspect(send, reader, view) {
  const requests = view.records.filter(r => r.kind === 'tool_request')
  const results = view.records.filter(r => r.kind.startsWith('tool_result_'))
  assert.deepEqual(requests.map(r => r.name), plan.map(([name]) => name))
  assert.deepEqual(results.map(r => r.requestSeq), requests.map(r => r.seq))
  if (view.version === 2) {
    assert.ok(view.records.every(r => !r.activities && !r.read))
    assert.ok(results.every(r => !r.body && !r.fragmentId))
    assert.ok(view.requests.every(r => r.parts.every(p => p.role !== 'tool' || !p.body && !p.fragmentId)))
    assert.ok(!JSON.stringify(view).includes('32.6 MPa'))
    return
  }
  for (const row of requests) {
    assert.equal(row.activities?.length, 1)
    assert.equal(row.activities[0].state, 'pending')
    assert.ok(!row.activities[0].body)
  }
  const activities = results.flatMap(r => r.activities ?? [])
  assert.deepEqual(activities.map(a => [a.name, a.op, a.state]), [
    [sample, 'read', 'ok'], [output, 'read', 'missing'], [output, 'create', 'ok'],
    [output, 'edit', 'ok'], [output, 'read', 'ok'],
  ])
  const [first, missing, created, edited, last] = activities
  assert.ok(first.id !== created.id && created.id === edited.id && edited.id === last.id)
  assert.ok(!missing.body && !results[1].body && !created.body)
  const included = view.requests[1].parts.find(p => p.role === 'tool' && p.seq === results[0].seq)
  assert.ok(included && !view.requests[0].parts.some(p => p.role === 'tool'))
  for (const item of [first, results[0], included]) {
    const text = await readPages(send, reader, item)
    assert.ok(item.body.masked && text.includes('32.6 MPa') && !/Demo|未选/.test(text))
  }
  const diff = await readPages(send, reader, edited)
  assert.ok(diff.includes('17 mm') && diff.includes('18 mm'))
  assert.ok((await readPages(send, reader, last)).includes('18 mm'))
  return { ...reader, id: first.body.id, page: 0 }
}

export async function verifyWorkspace(ctx, { installConnection, LlmAdapter, createUserMessage, validate }) {
  const cwd = process.cwd(), next = join(dirname(cwd), alternate), report = join(cwd, output)
  assert.equal(ctx.fs.sandboxMode, 'workspace-write')
  assert.equal(ctx.get('workspaceRegistry'), undefined)
  // Only project membership is a fixture: the working root, its committed
  // moves, tool execution, fs/observed and tools/result all come from DSH.
  const project = { id: 'lab', defaultEnvironmentId: 'local' }
  let owner, breakLookup, faults
  ctx.provide('workspaceRegistry', { resolveBySession(id) {
    if (id !== owner) return
    if (breakLookup) {
      breakLookup = false
      faults++
      throw Error('controlled membership lookup failure')
    }
    return project
  } })
  const send = await transport(ctx, installConnection)
  const agentOptions = { provider: 'local-lab', model: 'classroom' }
  async function run(setting) {
    await using stack = new AsyncDisposableStack()
    owner = randomUUID()
    faults = 0
    breakLookup = false
    const inputs = [], results = [], ends = [], moves = []
    let calls = plan, index = 0
    class Local extends LlmAdapter {
      async *stream({ messages, tools, signal }) {
        signal.throwIfAborted()
        inputs.push({ messages: messages.map(({ role, content }) => ({ role, content })), tools })
        const call = calls[index++]
        if (call && setting === 'fault' && index === 1) breakLookup = true
        yield* reply(call, inputs.length)
      }
    }
    stack.defer(ctx.llm.registerAdapter([agentOptions.provider], new Local()))
    // With no header.cwd, the first tool's ensure() commits the same root.
    const handle = await ctx.agents.create({ sessionId: owner, agentOptions })
    stack.defer(() => handle.dispose())
    const { agent } = handle, { session } = agent
    assert.equal(ctx.workingDirectory.get(session), cwd)
    assert.equal(ctx.workingDirectory.host(session), undefined)
    assert.deepEqual(ctx.tools.getAll(agent).map(t => t.name).sort(), ['edit', 'read', 'write'])
    stack.defer(ctx.on('tools/result', (exec, result) => {
      if (exec.agent?.session === session) results.push([exec.name, result.isError, result.error?.info?.code, result.content])
    }))
    stack.defer(ctx.on('session/event', (s, { type, data }) => {
      if (s !== session) return
      if (type === 'turn/end') ends.push(data.reason.kind)
      if (type === 'workspace-root/change') moves.push(data.cwd)
    }))
    async function start(permission) {
      const lease = await send('prepare', { sessionId: owner, content: permission })
      const state = await send('start', lease)
      assert.equal(state.phase, 'connected')
      assert.equal(state.view.version, permission.version)
      assert.deepEqual(state.view.records, [])
      return { ...lease, reader: state.reader, revision: state.revision }
    }
    async function exercise(reader, permission) {
      agent.followup(createUserMessage({ source: { kind: 'user-rpc' }, content: [{ type: 'text', text: '核对试验数据。' }] }))
      await agent.whenIdle()
      assert.equal(index, calls.length + 1)
      if (!reader) return
      if (setting === 'fault') return send('watch', reader, 'teaching/closed')
      const { revision, view } = await send('watch', reader)
      reader.revision = revision
      await validate(view, permission)
      assert.ok(!view.gaps.length && !view.stopped && view.requests.length === index)
      return view
    }
    if (setting === 'legacy') {
      for (const mixed of [{ ...legacy, workspace: true }, { ...content, materials: [] }]) {
        await send('prepare', { sessionId: owner, content: mixed }, 'teaching/closed')
      }
    }
    assert.ok(!existsSync(report))
    const permission = setting === 'legacy' ? legacy : content
    const reader = setting !== 'off' && await start(permission)
    const view = await exercise(reader, permission)
    assert.equal(faults, Number(setting === 'fault'))
    assert.deepEqual(ends, ['completed'])
    if (!session.header.cwd) assert.deepEqual(moves, [cwd])
    assert.deepEqual(results.map(r => r.slice(0, 3)), plan.map(([name], i) => [name, i === 1, i === 1 ? 'FS_NOT_FOUND' : undefined]))
    assert.ok(inputs[1].messages.some(m => m.role === 'tool' && m.content.some(b => b.text?.includes('PRIVATE.csv'))))
    assert.ok(lstatSync(report).isFile() && readFileSync(report, 'utf8') === '尺寸：18 mm')
    const trace = { inputs: inputs.slice(), results: results.slice(), ends: ends.slice() }
    if (view) {
      const page = await inspect(send, reader, view)
      if (setting === 'legacy') {
        await send('hide', { key: reader.key, reader: reader.reader })
        const reopened = await send('resume', { key: reader.key, epoch: 1 })
        await validate(reopened.view, legacy)
        await inspect(send, { key: reader.key, reader: reopened.reader, revision: reopened.revision }, reopened.view)
        await send('stop', { key: reader.key })
      } else {
        // Move a live Session and require a fresh grant for the same filename.
        await ctx.workingDirectory.set(agent, next)
        assert.equal(moves.at(-1), ctx.workingDirectory.get(session))
        await send('page', page, 'teaching/closed')
        await send('resume', { key: reader.key, epoch: 1 }, 'teaching/closed')
        const fresh = await start(content)
        calls = plan.slice(0, 1)
        index = 0
        const reopened = await exercise(fresh, content)
        const returned = reopened.records.find(r => r.kind === 'tool_result_success')
        const text = await readPages(send, fresh, returned.activities[0])
        assert.ok(text.includes('45.8 MPa') && !text.includes('32.6 MPa'))
        assert.ok(!reopened.requests[0].delta && !reopened.requests[0].verified)
        // Even a round trip while dormant must invalidate this key.
        await send('suspend', { key: fresh.key, epoch: 1 })
        await ctx.workingDirectory.set(agent, cwd)
        await ctx.workingDirectory.set(agent, next)
        await send('resume', { key: fresh.key, epoch: 2 }, 'teaching/closed')
      }
    }
    // The parent owns fail-path cleanup. Reset the verified, fixed report only
    // so each comparison uses the identical root, call arguments and responses.
    unlinkSync(report)
    return trace
  }
  const baseline = await run('off')
  for (const setting of ['legacy', 'on', 'fault']) {
    assert.ok(isDeepStrictEqual(await run(setting), baseline), '观察改变了原生工具结果或模型输入')
  }
}
