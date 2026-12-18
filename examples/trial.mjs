// Operator-side fixture, not part of the probe. Never import a daily profile.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'

export const credential = 'MINIMAX_CN_API_KEY'
export const schedule = '课程安排表.txt'
const provider = 'minimax-cn', model = 'DeepSeek-Flash'
const personaPrefix = '请简短回答。'
const readGuide = 'Use the read tool — not shell commands like cat, sed, head, or tail — to inspect text files. Use offset and limit to read a line range or continue a large file.'
const digest = text => createHash('sha256').update(text).digest('hex')

export function plugins(material) {
  const row = (id, config) => ({ id, name: '@deepseek-ai/dsh-' + id, config })
  return [row('session-projection'), row('llm'), row('system-prompt', {
    includeHarnessIdentity: false, includeRuntimeContext: false, personaPrefix,
  }), row('tools'), row('tool-registry-native'), row('agent'), row('agent-loop'),
  row('llm-pi-ai', { providers: { [provider]: {
    apiKeyEnv: credential, retryPolicy: { mode: 'normal', maxRetries: 0 },
    models: [{ id: model, name: model, input: ['text', 'image'], reasoningEfforts: { low: 'low', high: 'high', max: 'max' } }],
  } } }), ...material === 'control' ? [] : [row('tool-fs', {
    read: true, readImage: false, write: false, edit: false, applyPatch: false,
  })]]
}

// Review pins apply to the entire outbound fixture, not just the one displayable line.
function reviewed(file, pin) {
  const text = readFileSync(file, 'utf8').replaceAll('\r\n', '\n').trimEnd()
  assert.equal(digest(text), pin, '材料变动，需重新审核')
  return text
}

function table() {
  try {
    const stat = lstatSync(schedule, { throwIfNoEntry: false })
    if (!stat) return undefined
    assert.ok(stat.isFile() && stat.size <= 8192)
    return reviewed(schedule, '0cc48a70c95b4cb2217956893863e6257346be4a8c5bc1312bb820fe8fe73969')
  } catch { throw Error('课表不可用或未通过审核') }
}

// DSH's own read tool handles arguments, line rendering, errors and dispatch.
// Only its filesystem backend is lab-specific: no user-supplied path reaches disk.
function mount(ctx) {
  const target = { displayPath: schedule, targetKey: schedule }
  ctx.provide('workingDirectory', { ensure: () => process.cwd() })
  ctx.provide('fs', {
    resolve(path) {
      if (path !== schedule && path !== './' + schedule) throw Error('仅允许读取指定课表')
      return target
    },
    processPath: () => schedule,
    stat() {
      const text = table()
      return text === undefined ? undefined : { type: 'file', size: Buffer.byteLength(text), version: digest(text) }
    },
    readText: table,
  })
}

async function prepare(ctx, load, agent, agentOptions, hasTool) {
  const { assembleContextFor } = await load('dsh-agent')
  const { ToolStep } = await load('dsh-tools/pipeline')
  const { renderPrompt, renderContextSnapshot } = await load('dsh-system-prompt')
  const call = await ctx.llm.prepareCall(agentOptions)
  assert.equal(call.config.provider, provider)
  assert.equal(call.config.model, model)
  assert.equal(call.config.maxTokens, agentOptions.maxTokens)
  assert.equal(call.retryPolicy.maxRetries, 0)
  assert.equal(agent.session.surface.nodes.length, 0)
  assert.deepEqual(ctx.tools.getAll(agent).map(tool => tool.name), hasTool ? ['read'] : [])
  const assembly = await ctx.systemPrompt.assemble({ ...assembleContextFor(agent),
    modelSelection: agent.model.current(), toolStep: ToolStep.capture(ctx.tools, agent) })
  assert.equal(renderContextSnapshot(assembly), '')
  const prompt = renderPrompt(assembly)
  assert.equal(prompt, hasTool ? personaPrefix + '\n\n' + readGuide : personaPrefix)
  // Enumerate policy callbacks without joining or invoking the decision chain.
  assert.equal(ctx.get('approval'), undefined)
  assert.equal(ctx.events.dispatch('waterfall', ['tools/pre-execute']).length, 0)
  return prompt
}

export async function runTrial({ ctx, load, entry, live, material, variant }) {
  const hasTool = material !== 'control'
  assert.equal(ctx.get('sessionPersistence'), undefined)
  assert.deepEqual(readdirSync('.'), material === 'A' ? [schedule] : [])
  if (material === 'A') assert.ok(table())
  const input = hasTool ? reviewed(new URL('./s1/指令.txt', import.meta.url),
    '4240d8789166677fad46f6746832d788f6c182971fde76cc4393ac5d05e5b64e') : '请直接回答：一加一等于几？不要调用任何工具。'
  if (hasTool) {
    mount(ctx)
    await ctx.loader.await()
  }
  const agentOptions = { provider, model, maxTokens: hasTool ? 512 : 256 }
  let budget = hasTool ? 3 : 1
  const handle = await ctx.agents.create({ sessionId: randomUUID(), agentOptions, setup(scope) {
    scope.on('agent/pre-step', async (_, next) => budget-- > 0 ? next() : { kind: 'reject' })
  } })
  const { agent } = handle, { session } = agent
  const resources = new AsyncDisposableStack()
  resources.defer(() => handle.dispose())
  try {
    const listeners = () => ctx.events.dispatch('emit', ['session/event']).length
    const baseline = listeners()
    const controls = () => ctx.loader.resolve(entry).moduleNamespace.controller()
    let api = controls()
    assert.equal(api.snapshot(), null)
    const active = variant !== 'off'
    if (variant === 'reload' || !active) {
      assert.ok(api.authorize(session, material))
      await ctx.loader.update(entry, { disabled: true })
      await ctx.loader.await()
      assert.equal(listeners(), baseline)
      assert.equal(api.snapshot(), null)
      assert.equal(api.authorize(session, material), false)
      if (active) {
        await ctx.loader.update(entry, { disabled: false })
        await ctx.loader.await()
        api = controls()
        assert.equal(api.snapshot(), null)
      }
    }
    if (active) assert.ok(api.authorize(session, material, live ? '实测' : '模拟'))
    assert.equal(listeners(), baseline + Number(active))
    const prompt = await prepare(ctx, load, agent, agentOptions, hasTool)
    const report = { material, variant, live, tools: hasTool ? ['read'] : [], approval: 'no-service-or-gate' }
    if (live) {
      const { createUserMessage } = await load('dsh-llm')
      const user = createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: input }] })
      const stats = { inputs: 0, systems: 0, steps: 0, replies: 0, attempts: 0, calls: 0, results: 0, faults: 0 }
      const samples = [], outputs = [], calls = []
      const observed = []
      if (hasTool) resources.defer(ctx.on('fs/observed', (_, observation, exec) => {
        if (exec.agent === agent) observed.push(['present', 'absent'].includes(observation.kind) ? observation.kind : 'other')
      }))
      const display = variant === 'fault' ? () => { throw Error('展示端不可用') } : row => samples.push(row)
      // Independent witness. next is the first uncommitted position at snapshot read,
      // not an assumption that publishing an earlier callback implies early access.
      const off = ctx.on('session/event', (owner, event) => {
        if (owner !== session) return
        const { type, seq, data } = event
        if (type === 'user/message') {
          stats.inputs++
          stats.sameInput = data.id === user.id && data.content.length === 1 && data.content[0].text === input
        }
        if (type === 'system/message') {
          stats.systems++
          stats.samePrompt = data.message.content.map(b => b.text).join('\n\n') === prompt
        }
        if (type === 'step/start') stats.steps++
        if (type === 'assistant/message') stats.replies++
        if (type === 'assistant/attempt') stats.attempts++
        if (type === 'tool/call') {
          stats.calls++
          calls.push(data.name === 'read' ? digest(data.arguments).slice(0, 12) : 'other')
        }
        if (type === 'tool/result') {
          stats.results++
          const blocks = data.message.content
          outputs.push(data.message.isError ? 'error' : blocks.length === 1 && blocks[0].type === 'text'
            ? digest(blocks[0].text).slice(0, 12) : 'other')
        }
        if (type === 'turn/end') {
          stats.endSeq = seq
          stats.completed = data.reason.kind === 'completed'
          const code = data.reason.error?.code
          if (code) stats.failure = ['UNKNOWN', 'AUTH', 'RATE_LIMIT', 'INVALID_REQUEST', 'CONNECTION', 'TIMEOUT'].includes(code) ? code : 'other'
        }
        if (!active) return
        const view = api.snapshot(), row = view?.records.at(-1)
        if (row?.seq !== seq) return
        try { display({ ...row, next: owner.seq, state: view.actions.find(a => a.call === row.call)?.status }) }
        catch { stats.faults++ }
      })
      try {
        agent.followup(user)
        await agent.whenIdle()
      } finally { off() }
      const view = api.snapshot()
      if (active) assert.equal(view.source, '实测')
      else assert.equal(view, null)
      Object.assign(report, { stats, calls, observed, outputs, samples, changes: view?.changes, gaps: view?.gaps })
    }
    if (active) api.revoke()
    assert.equal(api.snapshot(), null)
    assert.equal(listeners(), baseline)
    console.log('TRIAL ' + JSON.stringify(report))
    if (live) {
      const { stats } = report
      assert.ok(stats.completed && stats.inputs === 1 && stats.sameInput && stats.systems === 1 && stats.samePrompt)
      assert.equal(stats.faults > 0, variant === 'fault')
      assert.ok(budget >= 0, '实验步数已用尽，不能算自然完成')
    }
  } finally {
    await resources.disposeAsync()
  }
}
