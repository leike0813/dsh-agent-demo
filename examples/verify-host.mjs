// Windows Desktop: isolated Store, in-memory adapters and local files. No port or remote model by default.
// Only --live forwards a credential.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, constants, existsSync, mkdirSync, mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import manifest from '../probe/package.json' with { type: 'json' }
import { tap } from '../probe/context.mjs'
import { credential, plugins, runTrial, schedule } from './trial.mjs'
import { sample, output, alternate, workspacePlugins, verifyWorkspace } from './verify-workspace.mjs'

const profile = 'teaching-check'
const entry = 'include:teaching-probe'
const target = 'teaching-a', other = 'teaching-b'
const [mode, material, variant = 'on'] = process.argv.slice(2)
const live = mode === '--live', trial = live || mode === '--preflight'
const single = mode === '--legacy-only' || mode === '--workspace-only'
if (trial) {
  assert.ok(['control', 'A', 'B'].includes(material) && process.argv.length <= 5)
  assert.ok(['on', 'off', 'reload', 'fault'].includes(variant))
  if (live) assert.ok(process.env[credential]?.trim(), '缺少指定端点的环境变量')
}

function launch(suite) {
  const workspace = suite === '--workspace-only', loop = suite === '--loop'
  const exe = resolve((trial ? undefined : single ? material : mode) ?? join(process.env.LOCALAPPDATA, 'Programs', 'DeepSeek Harness', 'DeepSeek Harness.exe'))
  assert.ok(existsSync(exe), '需要本机 DSH Desktop 可执行文件')
  assert.equal(manifest.name, '@local/teaching-probe')
  assert.ok(manifest.files.every(f => /^[\w.-]+$/.test(f) && f !== '..' && f !== '.'))
  const root = mkdtempSync(join(tmpdir(), 'dsh-teaching-'))
  const home = join(root, 'home'), profiles = join(home, 'profiles'), dir = join(profiles, profile)
  const modules = join(dir, 'node_modules'), scope = join(modules, '@local'), pkg = join(modules, manifest.name)
  const files = ['package.json', ...manifest.files.flatMap(f => f === 'locale' ? ['locale/zh.json', 'locale/en.json'] : [f])]
  const overlay = join(root, 'sessions.yml')
  const work = join(root, 'work'), next = join(root, alternate)
  try {
    mkdirSync(work)
    if (workspace) {
      mkdirSync(next)
      writeFileSync(join(work, sample), '未选首行\n试验路径 C:\\Demo\\PRIVATE.csv，强度 32.6 MPa\n未选末行', { flag: 'wx' })
      writeFileSync(join(next, sample), '另一组\n强度 45.8 MPa', { flag: 'wx' })
    }
    if (trial && material === 'A') copyFileSync(new URL('./s1/' + schedule, import.meta.url), join(work, schedule), constants.COPYFILE_EXCL)
    mkdirSync(join(pkg, 'locale'), { recursive: true })
    for (const f of files) copyFileSync(new URL('../probe/' + f, import.meta.url), join(pkg, f), constants.COPYFILE_EXCL)
    writeFileSync(overlay, JSON.stringify([{ insert: [
      ...trial || loop || workspace ? [] : [{ id: 'jsonl', name: '@deepseek-ai/dsh-session-persistence-jsonl',
        config: { root: join(root, 'logs'), compression: 'none' } }],
      { id: 'data', name: '@deepseek-ai/dsh-session-data-persisted' },
      { id: 'session', name: '@deepseek-ai/dsh-session-store' },
      ...trial ? plugins(material) : loop || workspace ? plugins('control').filter(row => row.id !== 'llm-pi-ai') : [],
      ...workspace ? workspacePlugins : [],
    ] }]), { flag: 'wx' })
    const child = spawnSync(exe, [import.meta.filename, ...trial ? [mode, material, variant] : suite ? [suite] : []], {
      cwd: work, encoding: 'utf8', timeout: live ? 90000 : 30000,
      env: { SystemRoot: process.env.SystemRoot, ELECTRON_RUN_AS_NODE: '1',
        ...live ? { [credential]: process.env[credential] } : {},
        HOME: root, USERPROFILE: root, APPDATA: root, LOCALAPPDATA: root, TEMP: root, TMP: root,
        DSH_HOME: home, DSH_PROFILE: profile, DSH_PROFILE_DIR: dir, DSH_TELEMETRY_DISABLED: '1' },
    })
    if (child.error) throw Error(child.error.code === 'ETIMEDOUT' ? '隔离 Host 超时' : '未能运行隔离 Host')
    const report = child.stdout.split(/\r?\n/).find(s => s.startsWith('TRIAL '))
    if (trial && report) console.log(report)
    if (child.status !== 0 || !child.stdout.includes('HOST_OK')) {
      const installed = child.stdout.match(/^DSH_VERSION ([\w.+-]+)\r?$/m)?.[1]
      if (installed) throw Error(`Desktop 版本不匹配：已安装 ${installed}，插件要求 ${manifest.engines.dsh}`)
      const location = child.stderr.match(/(?:verify-host|verify-rpc|verify-workspace|trial)\.mjs:\d+:\d+/g)?.join(' ')
      const diagnosis = child.stdout.match(/^CHECK (first|second|retry) (\d+) (\d+) (\d+) (\d+)$/m)
      if (diagnosis) console.log('隔离断言：阶段、请求数、片段数、缺口类别码、停止标记', ...diagnosis.slice(1))
      throw Error(`隔离 Host 未通过：${location ?? '请检查 Desktop 安装和版本'}`)
    }
    if (trial) assert.ok(report)
    else if (workspace) console.log('隔离工作区通过：原生读取成败、新建、编辑、换根撤权、旧许可及观察开关对照。项目归属和模型为替身，未测试原生审批界面。')
    else if (loop) console.log('隔离 Agent 循环通过：本地适配器、双会话、同文续问、重新授权后局部新增、辅助请求、重试、异常、取消及观察开关对照。')
    else console.log('DSH', manifest.engines.dsh, '隔离 Host 通过（真实会话、合成事件、进程内传输替身）：注册 RPC、等待、隔离、请求与返回、撤权和重载。')
  } finally {
    // Only named artifacts under our fresh directory. Unexpected files prevent removal.
    if (workspace) {
      for (const file of [join(work, sample), join(work, output), join(next, sample)]) {
        if (existsSync(file)) unlinkSync(file)
      }
      if (existsSync(next)) rmdirSync(next)
    }
    const logs = join(root, 'logs'), project = join(logs, '_no-cwd')
    for (const id of [target, other]) {
      const folder = join(project, id), file = join(folder, 'session.v4.jsonl')
      if (existsSync(file)) unlinkSync(file)
      if (existsSync(folder)) rmdirSync(folder)
    }
    if (existsSync(project)) rmdirSync(project)
    if (existsSync(logs)) rmdirSync(logs)
    const cache = join(root, 'node-addon-native-custom-loader', 'native-cache',
      'node-addon-require-builtin-win32-x64-msvc', '0.1.10', 'win32-x64-msvc')
    const addon = join(cache, 'win32-x64-msvc-napi-v9.node')
    if (existsSync(addon)) unlinkSync(addon)
    for (let folder = cache; folder !== root; folder = dirname(folder)) {
      if (existsSync(folder)) rmdirSync(folder)
    }
    for (const file of [overlay, join(work, schedule), ...files.map(f => join(pkg, f)),
      ...['package.json', 'cordis.yml', 'cordis.patch.yml', 'pnpm-workspace.yaml'].map(f => join(dir, f))]) {
      if (existsSync(file)) unlinkSync(file)
    }
    for (const folder of [work, join(pkg, 'locale'), pkg, scope, modules, dir, profiles, home, root]) {
      if (existsSync(folder)) rmdirSync(folder)
    }
    assert.ok(!existsSync(root))
    console.log('已清理临时配置并确认目录不存在。')
  }
}

async function check(ctx, load) {
  const { verifyRpc } = await import('./verify-rpc.mjs')
  const { installConnection } = await load('dsh-client-connection/client')
  const resources = new AsyncDisposableStack()
  async function activate(id, restore = false, stack = resources) {
    const data = restore ? await ctx.sessionData.open(id, { mode: 'write' }) : await ctx.sessionData.create(id)
    stack.defer(() => data.close())
    const session = ctx.sessions.prepare(data, { mode: restore ? 'restore' : 'create' })
    assert.equal(session.id, id)
    await data.flush()
    stack.defer(ctx.sessions.enter(session))
    ctx.sessions.announce(session)
    return session
  }
  try {
    // Close the original writer: the target has real history but no live Session.
    const history = new AsyncDisposableStack()
    try {
      const prior = await activate(target, false, history)
      prior.append('turn/start', { turn: 1 })
      prior.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    } finally { await history.disposeAsync() }
    const cold = await ctx.sessionData.open(target, { mode: 'read' })
    assert.equal(cold.header.id, target)
    assert.ok(Number.isSafeInteger(cold.header.createdAt))
    assert.equal(cold.seq, 2)
    assert.equal(cold.persistedEventCount, cold.seq)
    assert.ok(!ctx.sessions.get(target))
    const b = await activate(other)
    await verifyRpc(ctx, installConnection, entry, b, target, async () => {
      const session = await activate(target, true)
      assert.equal(session.header.createdAt, cold.header.createdAt)
      assert.equal(session.firstLiveSeq, cold.seq) // restore may add its own end-seed marker
      return session
    })
  } finally {
    await resources.disposeAsync()
  }
}

// No provider plugin, credentials or session persistence in this process. Only
// the adapter sees the controlled text; the witness compares object identities.
async function checkLoop(ctx, load, workspace = false) {
  const { LlmAdapter, createUserMessage, isAgentLoopRequest } = await load('dsh-llm')
  const { installConnection } = await load('dsh-client-connection/client')
  const { transport, verifyModelContext } = await import('./verify-rpc.mjs')
  // Exercise the same non-DOM validation, timeline and selection used by the board.
  const { validate, timeline, focus } = runInNewContext(
    await readFile(new URL('../probe/client.js', import.meta.url), 'utf8'), { TextEncoder })
  const content = { version: 1, dialogue: true, context: true, materials: [] }
  const mixed = '文件 C:\\Demo\\PRIVATE.csv，强度 32.6 MPa，提高 12.4%。'
  const modules = [...ctx.loader.entries()].filter(e => e.options.name === '@deepseek-ai/dsh-llm')
  assert.equal(modules.length, 1)
  assert.ok(modules[0].moduleNamespace.isAgentLoopRequest === isAgentLoopRequest)
  assert.equal(ctx.get('sessionPersistence'), undefined)
  if (workspace) return verifyWorkspace(ctx, { installConnection, LlmAdapter, createUserMessage, validate })
  const send = await transport(ctx, installConnection)
  const agentOptions = { provider: 'local-test', model: 'fixture' }
  const question = () => createUserMessage({ source: { kind: 'user-rpc' }, content: [{ type: 'text', text: '六加三等于几？' }] })
  async function run(setting) {
    const resume = setting === 'resume', runtime = resume || setting === 'runtime'
    const stack = new AsyncDisposableStack()
    const inputs = [], ends = [], replies = [], frames = [], observations = []
    let operation, retry, faults = 0, binding
    class Local extends LlmAdapter {
      async *stream(options) {
        inputs.push([operation, options.provider, options.model, options.messages.map(m => [m.role, m.content]), options.tools])
        if (operation === 'failure' || retry) throw Error('controlled failure')
        if (operation === 'cancel') {
          a.cancel({ kind: 'user' })
          options.signal.throwIfAborted()
        }
        const text = operation === 'retry' ? mixed : '9'
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text }
        yield { type: 'block-end', index: 0, block: { type: 'text', text } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    }
    async function create() {
      const handle = await ctx.agents.create({ sessionId: randomUUID(), agentOptions, setup(scope) {
        scope.on('agent/request-finish', async (_, next) => {
          if (!retry) return next()
          retry = false
          return { kind: 'retry' }
        })
      } })
      stack.defer(() => handle.dispose())
      return handle.agent
    }
    let a
    try {
      if (runtime) stack.defer(ctx.systemPrompt.context({ name: 'local-check', order: 1, text: 'PRIVATE', required: true }))
      stack.defer(ctx.llm.registerAdapter([agentOptions.provider], new Local()))
      a = await create()
      const b = await create(), owner = a.session, known = new WeakMap()
      let position
      const oldEnvironment = new WeakSet()
      let oldEnvironmentIndex = -1
      stack.defer(ctx.on('session/event', (session, { type, data, seq }) => {
        if (session !== owner) return
        if (type === 'step/start') position = data
        if (type === 'step/end') position = binding = undefined
        if (type === 'turn/end') ends.push(data.reason.kind)
        if (type === 'user/message') known.set(data, seq)
        if (type === 'assistant/message') {
          known.set(data.message, seq)
          replies.push(data.message.content)
        }
        if (type === 'assistant/message' || type === 'assistant/attempt') frames.push(data.stream.map(x => x.type))
      }))
      if (setting !== 'off') {
        const failed = () => faults++
        stack.defer(ctx.on('agent/request', tap(({ agent, turn, step, signal }) => {
          if (agent.session === owner && turn === position?.turn && step === position.step) binding = signal
        }, failed)))
        stack.defer(ctx.on('llm/stream', tap(options => {
          if (!isAgentLoopRequest(options) || options.sessionId !== owner.id || ctx.sessions.get(owner.id) !== owner ||
              !binding || binding !== options.signal) return
          binding = undefined
          if (setting === 'fault') throw Error('observation')
          if (resume && operation === 'history') {
            for (const m of options.messages) if (m.role === 'user' && m.source?.kind !== 'user-rpc') oldEnvironment.add(m)
          }
          if (resume && operation === 'second') oldEnvironmentIndex = options.messages.findIndex(m => oldEnvironment.has(m))
          observations.push(options.messages.filter(m => m.role === 'user' && m.source?.kind === 'user-rpc' || m.role === 'assistant').map(m => known.get(m)))
        }, failed)))
      }
      const listeners = () => ['agent/request', 'llm/stream'].map(name => ctx.events.dispatch('waterfall', [name]).length)
      const initial = listeners()
      let lease, revision
      const permission = resume ? { ...content, verifiedAdditions: true } : content
      if (setting === 'on' || runtime) {
        const input = { sessionId: owner.id, content: permission }
        await send('prepare', { ...input, allowApprovedLine: false }, 'teaching/closed')
        await send('prepare', { ...input, content: { ...content, version: 2 } }, 'teaching/closed')
        if (resume) {
          const old = await send('prepare', input)
          const initialState = await send('start', old)
          operation = 'history'
          a.followup(question())
          await a.whenIdle()
          const before = await send('watch', { ...old, revision: initialState.revision })
          assert.ok(before.view.requests[0].parts.some(p => p.source === '运行上下文'))
          await send('stop', old)
          assert.deepEqual(listeners(), initial)
        }
        lease = await send('prepare', input)
        assert.deepEqual(listeners(), initial)
        const state = await send('start', lease)
        revision = state.revision
        assert.equal(state.view.version, 1)
        assert.deepEqual(listeners(), initial.map(n => n + 1))
      }
      for (operation of ['first', 'other', 'aux', 'second', 'retry', 'failure', 'cancel']) {
        if (operation === 'aux') {
          const chunks = await Array.fromAsync(ctx.llm.stream({ ...agentOptions, sessionId: owner.id, messages: [question()] }))
          assert.equal(chunks.at(-1).reason.kind, 'stop')
          continue
        }
        retry = operation === 'retry'
        const agent = operation === 'other' ? b : a
        agent.followup(question())
        await agent.whenIdle()
        if (lease && ['first', 'second', 'retry'].includes(operation)) {
          const state = await send('watch', { ...lease, revision })
          revision = state.revision
          const { requests, fragments, gaps } = state.view
          if (gaps.length) console.log('CHECK', operation, requests.length, fragments.length,
            1 + ['容量已满', '观测中断', '调用冲突', '记录不完整'].indexOf(gaps[0]), Number(state.view.stopped))
          assert.deepEqual(gaps, [])
          assert.equal(requests.length, { first: 1, second: 2, retry: 4 }[operation])
          await validate(state.view, permission)
          const current = focus(timeline(state.view))
          assert.equal(current.prompt.text, '六加三等于几？')
          if (operation !== 'retry') assert.equal(current.answer.text, '9')
          if (resume) {
            assert.ok(requests[0].parts.some(p => p.source === '未关联' && p.role === 'user'))
            assert.equal(requests[0].verified, undefined)
            assert.ok(requests.every(r => !r.delta))
            assert.doesNotMatch(JSON.stringify(state.view), /PRIVATE/)
            if (operation === 'first') assert.equal(fragments.length, 2)
          }
          if (operation === 'second') {
            const environment = requests[1].parts.filter(p => p.source === '运行上下文')
            if (resume) {
              assert.ok(oldEnvironmentIndex >= 0)
              assert.deepEqual(requests[1].parts[oldEnvironmentIndex], { role: 'user', source: '未关联' })
            } else assert.equal(environment.length > 0, runtime)
            assert.ok(environment.every(p => p.fragmentId === undefined && p.seq === undefined))
            assert.deepEqual(fragments.map(f => f.text), ['六加三等于几？', '9', '六加三等于几？', '9'])
            const refs = requests[1].parts.filter(p => p.fragmentId !== undefined)
            assert.deepEqual(refs.map(p => p.fragmentId), resume ? observations[2].slice(2) : observations[1])
            if (resume) assert.deepEqual(requests[1].verified, { from: 1, added: refs.slice(1).map(p => p.id) })
            else assert.equal(requests[1].delta?.added.length, 2)
          }
          if (operation === 'retry') {
            assert.equal(requests.at(-1).delta, undefined)
            assert.equal(requests.at(-1).verified, undefined)
            assert.ok(replies.at(-1).some(block => block.text === mixed))
            assert.ok(current.answer.partial && current.answer.text.includes('32.6 MPa') && current.answer.text.includes('12.4%'))
            assert.doesNotMatch(current.answer.text, /Demo|PRIVATE|\.csv/)
          }
        }
      }
      if (lease) {
        await send('stop', lease)
        assert.deepEqual(listeners(), initial)
        await send('watch', { ...lease, revision }, 'teaching/closed')
      }
      const history = Number(resume)
      assert.deepEqual(ends, [...Array(3 + history).fill('completed'), 'error', 'aborted'])
      assert.equal(inputs.length, 8 + history)
      assert.equal(replies.length, 3 + history)
      assert.equal(faults, setting === 'fault' ? 6 : 0)
      if (setting === 'on') {
        assert.equal(observations.length, 6)
        const [first, second, before, after] = observations
        assert.equal(first.length, 1)
        assert.equal(second.length, 3)
        assert.ok(second.every(Number.isSafeInteger) && new Set(second).size === 3 && second[0] === first[0])
        assert.deepEqual(before, after)
      }
      return { inputs, ends, replies, frames }
    } finally { await stack.disposeAsync() }
  }
  const baseline = await run('off')
  for (const setting of ['on', 'fault']) assert.deepEqual(await run(setting), baseline)
  await run('runtime')
  await run('resume')
  await verifyModelContext(ctx, send, { LlmAdapter, createUserMessage, validate })
}

async function verify() {
  const root = dirname(process.cwd()), dir = join(root, 'home', 'profiles', profile)
  assert.equal(process.cwd(), join(root, 'work'))
  assert.equal(process.env.DSH_HOME, join(root, 'home'))
  assert.equal(process.env.DSH_PROFILE_DIR, dir)
  const anchor = join(dirname(process.execPath), 'resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/package.json')
  const req = createRequire(anchor)
  const installed = req(anchor).version
  if (installed !== manifest.engines.dsh) {
    console.log('DSH_VERSION', installed)
    throw Error('Desktop 版本不匹配')
  }
  const load = name => import(pathToFileURL(req.resolve('@deepseek-ai/' + name)))
  const { initProfile, resolveProfileDir } = await load('dsh-app-boot')
  const { createLaunchEnvironmentSnapshot } = await load('dsh-launch-environment')
  const { runProfile } = await load('dsh/profile-boot')
  assert.equal(resolveProfileDir(profile), dir)
  initProfile(dir, [manifest.name])
  const environment = createLaunchEnvironmentSnapshot(live
    ? [{ source: 'process', values: { [credential]: process.env[credential] } }] : [])
  delete process.env[credential]
  const { ctx, shutdown } = await runProfile({ profile, args: [], patchFiles: [join(root, 'sessions.yml')], environment })
  try {
    if (trial) await runTrial({ ctx, load, entry, live, material, variant })
    else if (mode === '--loop' || mode === '--workspace-only') await checkLoop(ctx, load, mode === '--workspace-only')
    else await check(ctx, load)
  } finally {
    await shutdown.shutdown(0)
  }
  console.log('HOST_OK')
}

if (import.meta.main) {
  if (process.versions.electron) await verify()
  else {
    if (mode !== '--workspace-only') {
      launch()
      if (!trial) launch('--loop')
    }
    if (!trial && mode !== '--legacy-only') launch('--workspace-only')
  }
}
