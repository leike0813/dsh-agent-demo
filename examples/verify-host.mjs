// Windows Desktop: synthetic notifications by default. Only --live forwards a credential.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, constants, existsSync, mkdirSync, mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import manifest from '../probe/package.json' with { type: 'json' }
import { credential, plugins, runTrial, schedule } from './trial.mjs'

const profile = 'teaching-check'
const entry = 'include:teaching-probe'
const [mode, material, variant = 'on'] = process.argv.slice(2)
const live = mode === '--live', trial = live || mode === '--preflight'
if (trial) {
  assert.ok(['control', 'A', 'B'].includes(material) && process.argv.length <= 5)
  assert.ok(['on', 'off', 'reload', 'fault'].includes(variant))
  if (live) assert.ok(process.env[credential]?.trim(), '缺少指定端点的环境变量')
}

function launch() {
  const exe = resolve((trial ? undefined : mode) ?? join(process.env.LOCALAPPDATA, 'Programs', 'DeepSeek Harness', 'DeepSeek Harness.exe'))
  assert.ok(existsSync(exe), '需要本机 DSH Desktop 可执行文件')
  assert.equal(manifest.name, '@local/teaching-probe')
  assert.ok(manifest.files.every(f => /^[\w.-]+$/.test(f) && f !== '..' && f !== '.'))
  const root = mkdtempSync(join(tmpdir(), 'dsh-teaching-'))
  const home = join(root, 'home'), profiles = join(home, 'profiles'), dir = join(profiles, profile)
  const modules = join(dir, 'node_modules'), scope = join(modules, '@local'), pkg = join(modules, manifest.name)
  const files = ['package.json', ...manifest.files.flatMap(f => f === 'locale' ? ['locale/zh.json', 'locale/en.json'] : [f])]
  const overlay = join(root, 'sessions.yml')
  const work = join(root, 'work')
  try {
    mkdirSync(work)
    if (trial && material === 'A') copyFileSync(new URL('./s1/' + schedule, import.meta.url), join(work, schedule), constants.COPYFILE_EXCL)
    mkdirSync(join(pkg, 'locale'), { recursive: true })
    for (const f of files) copyFileSync(new URL('../probe/' + f, import.meta.url), join(pkg, f), constants.COPYFILE_EXCL)
    writeFileSync(overlay, JSON.stringify([{ insert: [
      { id: 'data', name: '@deepseek-ai/dsh-session-data-persisted' },
      { id: 'session', name: '@deepseek-ai/dsh-session-store' },
      ...trial ? plugins(material) : [],
    ] }]), { flag: 'wx' })
    const child = spawnSync(exe, [import.meta.filename, ...trial ? [mode, material, variant] : []], {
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
      const location = child.stderr.match(/(?:verify-host|trial)\.mjs:\d+:\d+/g)?.join(' ')
      throw Error(`隔离 Host 未通过：${location ?? '请检查 Desktop 安装和版本'}`)
    }
    if (trial) assert.ok(report)
    else console.log('DSH', manifest.engines.dsh, '隔离 Host 通过（合成事件）：加载、绑定、读取、切换、撤权、停用、重载、关闭。')
  } finally {
    // Only named artifacts under our fresh directory. Unexpected files prevent removal.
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

async function check(ctx) {
  const { call, result, lines } = await import('./events.mjs')
  const listeners = () => ctx.events.dispatch('emit', ['session/event']).length
  const baseline = listeners() // Compared again with the entry disabled below.
  const count = () => listeners() - baseline
  const controls = () => ctx.loader.resolve(entry).moduleNamespace.controller()
  const api = controls()
  assert.ok(api)
  assert.equal(api.snapshot(), null)
  assert.equal(ctx.get('sessionPersistence'), undefined)
  const resources = new AsyncDisposableStack()
  async function create(id) {
    const data = await ctx.sessionData.create(id)
    resources.defer(() => data.close())
    const session = ctx.sessions.prepare(data, { mode: 'create' })
    assert.equal(session.id, id)
    assert.equal(session.seq, 0)
    await data.flush()
    resources.defer(ctx.sessions.enter(session))
    ctx.sessions.announce(session)
    return session
  }
  try {
    const a = await create('teaching-a'), b = await create('teaching-b')
    a.append('turn/start', { turn: 1 })
    assert.ok(api.authorize(a, 'A'))
    assert.equal(api.snapshot().source, '模拟')
    assert.equal(count(), 1)
    b.append('turn/start', { turn: 1 })
    assert.equal(api.snapshot().records.length, 0)
    a.append('tool/call', call(a.seq).data)
    assert.equal(api.snapshot().actions[0]?.status, '已请求')
    a.append('tool/result', result(a.seq).data, { surfaceOp: 'append' })
    assert.ok(api.snapshot().records[1]?.text === lines[1])
    assert.ok(Object.isFrozen(api.snapshot().records[1]))
    assert.ok(api.authorize(b, 'B'))
    assert.equal(count(), 1)
    a.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    assert.equal(api.snapshot().records.length, 0)
    api.revoke()
    assert.equal(count(), 0)
    b.append('step/start', { turn: 1, step: 1 })
    assert.equal(api.snapshot(), null)
    assert.ok(api.authorize(b, 'B'))
    assert.equal(api.snapshot().records.length, 0)
    b.append('step/end', { turn: 1, step: 1 })
    assert.equal(api.snapshot().records.length, 1)
    await ctx.loader.update(entry, { disabled: true })
    await ctx.loader.await()
    assert.equal(count(), 0)
    assert.equal(api.snapshot(), null)
    b.append('step/start', { turn: 1, step: 2 })
    b.append('step/end', { turn: 1, step: 2 })
    await ctx.loader.update(entry, { disabled: false })
    await ctx.loader.await()
    const fresh = controls()
    assert.ok(fresh && fresh !== api)
    assert.equal(api.authorize(a, 'A'), false)
    assert.equal(fresh.snapshot(), null)
    assert.equal(count(), 0)
    assert.ok(fresh.authorize(b, 'B'))
    assert.equal(count(), 1)
    const last = b.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    assert.deepEqual(fresh.snapshot().records.map(r => r.seq), [last.seq])
    fresh.revoke()
    assert.equal(count(), 0)
  } finally {
    await resources.disposeAsync()
  }
}

async function verify() {
  const root = dirname(process.cwd()), dir = join(root, 'home', 'profiles', profile)
  assert.equal(process.cwd(), join(root, 'work'))
  assert.equal(process.env.DSH_HOME, join(root, 'home'))
  assert.equal(process.env.DSH_PROFILE_DIR, dir)
  const anchor = join(dirname(process.execPath), 'resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/package.json')
  const req = createRequire(anchor)
  assert.equal(req(anchor).version, manifest.engines.dsh)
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
    else await check(ctx)
  } finally {
    await shutdown.shutdown(0)
  }
  console.log('HOST_OK')
}

if (process.versions.electron) await verify()
else launch()
