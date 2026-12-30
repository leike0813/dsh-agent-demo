// Windows Desktop, official Web composition. Browser tests opt in via verify-browser.mjs.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync,
  readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createConnection } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import manifest from '../probe/package.json' with { type: 'json' }
import { browserProfile, liveMode, sampleFile, workspaceFolder } from './browser-profile.mjs'
import { checkWorkspace, final, knownFile, workspaceArtifacts, workspacePolicy } from './workspace-case.mjs'
import { checkLocal, localFiles, localRoute, longFile, original } from './local-file-case.mjs'
import { scenes, replayFiles } from './visual/scenes.mjs'

const rehearsal = mode => Object.hasOwn(scenes, mode)

const manual = process.argv[2] === '--manual'
const prepare = process.argv[2] === '--prepare'
const check = process.argv[2] === '--check'
const persistent = manual || prepare || check
const profile = persistent ? 'teaching-walkthrough' : 'teaching-web-check'
const source = fileURLToPath(new URL('../probe', import.meta.url))
const row = 'teaching-probe'
const bind = '127.0.0.1'
const ready = '隔离走查已就绪'

// Only known artifacts in this invocation's fresh tree; never follow links or remove unknown files.
function clean(root, dir, pkg, mode) {
  const folder = join(root, 'work', workspaceFolder)
  const artifacts = mode === 'workspace' || rehearsal(mode) ? workspaceArtifacts(folder) : new Map()
  if (mode === 'local') artifacts.set(join(folder, longFile), [original])
  const expected = new Set([join(root, 'web.yml'),
    ...(artifacts.size ? [] : [join(folder, sampleFile)]),
    ...['package.json', 'cordis.yml', 'cordis.patch.yml', 'pnpm-workspace.yaml'].map(f => join(dir, f)),
    join(root, 'home', '.credentials.yaml'), join(root, 'home', 'storages', 'workspace.json'),
    join(root, 'node-addon-native-custom-loader', 'native-cache', 'node-addon-require-builtin-win32-x64-msvc',
      '0.1.10', 'win32-x64-msvc', 'win32-x64-msvc-napi-v9.node')])
  function remove(path) {
    const stat = lstatSync(path)
    if (path === pkg && stat.isSymbolicLink()) {
      assert.equal(realpathSync(path), realpathSync(source))
      unlinkSync(path) // remove only the temporary junction, not its target
    } else if (stat.isDirectory() && !stat.isSymbolicLink()) {
      for (const name of readdirSync(path)) remove(join(path, name))
      rmdirSync(path)
    } else {
      const local = relative(root, path).split(sep).join('/')
      const sessionFile = /^[a-f0-9-]{36}\.tmp\.png$/.test(local) ||
        /^home\/cache\/session-search\/[a-f0-9]{64}\.sqlite(?:-wal|-shm)?$/.test(local) ||
        /^home\/storages\/(?:cua_permissions_[a-f0-9]{64}|session_projcache\/sessions\/session-[a-f0-9-]{36})\.json$/.test(local) ||
        /^home\/sessions\/[^/]+\/session-[a-f0-9-]{36}\/session\.v4\.jsonl\.zstd$/.test(local)
      assert.ok(stat.isFile() && (expected.has(path) || sessionFile ||
        artifacts.has(path) && knownFile(path, artifacts.get(path))), `发现未知工件，停止清理：${root}`)
      unlinkSync(path)
    }
  }
  remove(root)
  assert.ok(!existsSync(root))
}

async function checkClosed(port) {
  const socket = createConnection({ port, host: bind, signal: AbortSignal.timeout(2000) })
  try { await assert.rejects(once(socket, 'connect'), { code: 'ECONNREFUSED' }) }
  finally { socket.destroy() }
}

async function launch(browser) {
  if (browser) assert.ok(!persistent && typeof browser.run === 'function')
  else assert.equal(process.argv.length, persistent ? 3 : 2, '用法：node examples/verify-web.mjs [--manual | --prepare | --check]')
  if (manual) assert.ok(process.stdin.isTTY && process.stdout.isTTY, '手动登录仅限私人交互终端')
  const exe = join(process.env.LOCALAPPDATA, 'Programs', 'DeepSeek Harness', 'DeepSeek Harness.exe')
  assert.ok(existsSync(exe), '需要本机 DSH Desktop')
  assert.equal(manifest.name, '@local/' + row)
  const root = persistent ? join(process.env.LOCALAPPDATA, 'DSH-Teaching-Walkthrough') : mkdtempSync(join(tmpdir(), 'dsh-teaching-web-'))
  const home = join(root, 'home'), dir = join(home, 'profiles', profile)
  const patch = join(dir, 'cordis.patch.yml')
  if (persistent) {
    if (prepare) assert.ok(!existsSync(patch), '已有走查配置，拒绝覆盖')
    else assert.ok(existsSync(patch) && lstatSync(patch).isFile(), '未找到独立走查配置，请先按说明执行 --prepare')
    if (!existsSync(root)) mkdirSync(root)
    assert.equal(realpathSync(root), root, '走查目录不能重定向')
  }
  const before = check && lstatSync(patch)
  const work = join(root, 'work'), pkg = join(dir, 'node_modules', manifest.name)
  try {
    for (const folder of [work, home, join(home, 'profiles'), dir, join(dir, 'node_modules'), dirname(pkg)]) {
      if (!existsSync(folder)) mkdirSync(folder)
      assert.ok(lstatSync(folder).isDirectory())
    }
    // Load the working tree on every launch without overwriting installed files or settings.
    if (!existsSync(pkg)) symlinkSync(source, pkg, 'junction')
    assert.equal(realpathSync(pkg), realpathSync(source))
    if (manual) console.log('请用独立的隐私窗口登录。请勿投屏、记录或转发登录链接。')
    const args = browser ? ['--browser', browser.mode] : process.argv.slice(2)
    const child = spawn(exe, [import.meta.filename, ...args], {
      cwd: work, windowsHide: true, stdio: ['ignore', manual ? 'pipe' : 'ignore', 'ignore', 'ipc'],
      env: { SystemRoot: process.env.SystemRoot, ELECTRON_RUN_AS_NODE: '1',
         HOME: root, USERPROFILE: root, APPDATA: root, LOCALAPPDATA: root, TEMP: root, TMP: root,
        ...(browser?.mode === 'report' && browser.trace && { TEACHING_REPLAY: JSON.stringify(browser.trace) }),
        ...(prepare && { TEACHING_SOURCE: join(homedir(), '.dsh', 'cordis.patch.yml') }),
        ...((browser?.mode === 'preflight' || liveMode(browser?.mode)) && { TEACHING_SOURCE: join(process.env.LOCALAPPDATA,
          'DSH-Teaching-Walkthrough/home/profiles/teaching-walkthrough/cordis.patch.yml') }),
        ...(liveMode(browser?.mode) && { TEACHING_OPENDESIGN_API_KEY: process.env.OPENDESIGN_API_KEY }),
        DSH_HOME: home, DSH_PROFILE: profile, DSH_PROFILE_DIR: dir, DSH_TELEMETRY_DISABLED: '1' },
    })
    let port, outputDeadline, failure, visit, stopping = false, stage = '加载 Desktop'
    const abort = new AbortController()
    let deadline = setTimeout(() => {
      failure ??= '启动自检超时（60 秒）'
      child.kill()
    }, 60_000)
    const stop = () => {
      if (stopping) return
      stopping = true
      abort.abort()
      clearTimeout(outputDeadline)
      clearTimeout(deadline)
      child.stdout?.off('data', announce)
      if (child.connected) child.send('stop')
      deadline = setTimeout(() => child.kill(), 8000)
    }
    const announce = () => {
      clearTimeout(outputDeadline)
      clearTimeout(deadline)
      console.log('选择专用会话，从输入区或右栏工具打开「课堂示教」，确认授权后再发送已审核的消息。发送可能产生费用。按 Ctrl+C 停止服务。')
    }
    child.on('message', message => {
      if (browser && message?.entry && !visit && !stopping) {
        clearTimeout(deadline)
        deadline = setTimeout(() => { failure = '浏览器走查超时'; stop() }, 240_000)
        visit = browser.run(message.entry, `http://${bind}:${port}`, abort.signal)
          .catch(() => { failure ??= '浏览器检查未通过' }).finally(stop)
        return
      }
      if (Number.isInteger(message)) port = message
      else if ((prepare || check) && Number.isInteger(message?.models)) console.log('已由宿主核对模型与能力：', message.models)
      else if (message?.failure) {
        failure ??= message.failure
        if (message.stop === true && browser?.mode === 'workspace') stop()
      } else if (typeof message === 'string') stage = message
      if (!manual || stopping || message !== ready) return
      // Only expose the login link once checks have passed. The pipe also handles
      // output buffered before the ready message, without parsing the URL.
      outputDeadline = setTimeout(() => {
        failure = '未收到 DSH 登录输出，已停止走查'
        stop()
      }, 5000)
      child.stdout.pipe(process.stdout, { end: false })
      child.stdout.once('data', announce)
    })
    process.once('SIGINT', stop)
    try {
      const [code, signal] = await once(child, 'close')
      abort.abort()
      await visit
      if (browser && !visit) failure ??= '未取得浏览器入口'
      if (port) await checkClosed(port)
      if (failure || code !== 0 || stage !== '完成') {
        const detail = stage === '完成' ? '' : stage + '；'
        throw Error(`隔离 Web 未通过：${detail}${failure ?? '子进程提前退出'}（${signal ?? `退出码 ${code}`}）`)
      }
      if (browser?.mode === 'local') {
        checkLocal(join(work, workspaceFolder))
        console.log('通过：原生写入返回 FS_NOT_REGULAR_FILE，目录和原始记录未变。')
      }
      if (browser?.mode === 'workspace' || rehearsal(browser?.mode)) {
        checkWorkspace(join(work, workspaceFolder), browser.mode === 'recover' ? undefined : final)
        console.log('通过：两份输入未变，工作区产物已核对。')
      }
      if (check) {
        const after = lstatSync(patch)
        assert.ok(before.size === after.size && before.mtimeMs === after.mtimeMs, '走查配置发生变化')
        console.log('重启后走查配置大小和修改时间未变。')
      }
    } finally {
      clearTimeout(outputDeadline)
      clearTimeout(deadline)
      process.off('SIGINT', stop)
    }
  } finally {
    if (!persistent) clean(root, dir, pkg, browser?.mode)
  }
  console.log('DSH', manifest.engines.dsh, '已确认端口关闭。', persistent ? '保留独立走查配置。' : '客户端资源、匿名拒绝通过。已清理临时目录。')
}

async function verify() {
  const stopped = new Promise(resolve => {
    process.once('message', resolve)
    process.once('disconnect', resolve)
    process.once('SIGINT', resolve)
  })
  const root = dirname(process.cwd()), dir = join(root, 'home', 'profiles', profile)
  assert.equal(process.cwd(), join(root, 'work'))
  assert.equal(process.env.DSH_HOME, join(root, 'home'))
  assert.equal(process.env.DSH_PROFILE_DIR, dir)
  const anchor = join(dirname(process.execPath), 'resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/package.json')
  const req = createRequire(anchor)
  const installed = req(anchor).version
  if (installed !== manifest.engines.dsh) {
    process.send(`Desktop 版本不匹配：已安装 ${installed}，插件要求 ${manifest.engines.dsh}`)
    throw Error('Desktop 版本不匹配')
  }
  const load = name => import(pathToFileURL(req.resolve('@deepseek-ai/' + name)))
  const { initProfile, resolveProfileDir } = await load('dsh-app-boot')
  const { PROFILE_TEMPLATES } = await load('dsh-official-bundles')
  const { createLaunchEnvironmentSnapshot } = await load('dsh-launch-environment')
  const { runProfile } = await load('dsh/profile-boot')
  assert.equal(resolveProfileDir(profile), dir)
  let providers
  if (prepare) {
    process.send('初始化走查模型及独立凭据')
    const { prepareProfile } = await import('./walkthrough-profile.mjs')
    providers = await prepareProfile(req, process.env.DSH_HOME, process.env.TEACHING_SOURCE)
    delete process.env.TEACHING_SOURCE
  } else if (check) {
    process.send('检查独立走查配置')
    const { importRoutes } = await import('./provider-import.mjs')
    providers = await importRoutes(join(dir, 'cordis.patch.yml'), req('yaml'))
  }
  initProfile(dir, [...PROFILE_TEMPLATES.web.bundles, manifest.name])
  const browser = process.argv[2] === '--browser'
  const layers = [], extra = []
  if (browser) {
    process.send('隔离浏览器配置')
    extra.push({ id: 'workspace-controller', config: { documentsDirectory: process.cwd() } })
    if (process.argv[3] === 'local' || rehearsal(process.argv[3])) {
      extra.push({ id: 'llm-pi-ai', disabled: true },
        { id: 'agent-default-model', name: '@deepseek-ai/dsh-agent-default-model', config: localRoute })
    } else if (process.argv[3] !== 'offline') {
      const selected = await browserProfile(req, layers, process.argv[3])
      providers = selected.providers
      extra.push(...selected.overlay)
    }
  }
  const overlay = join(root, manual ? 'manual.yml' : 'web.yml')
  if (!existsSync(overlay)) writeFileSync(overlay, JSON.stringify([
    { id: 'web-runtime', config: { surfaceContext: true, openBrowser: false, printUrl: manual } },
    { id: 'ui-settings-models', config: { credentialOnboarding: false } },
    { id: 'session-title-llm', disabled: true },
    ...extra,
  ]), { flag: 'wx' })
  process.send('启动 Web')
  const { ctx, shutdown } = await runProfile({ profile, args: ['--no-open', '--host', bind, '--port', '0'],
    patchFiles: [overlay], environment: createLaunchEnvironmentSnapshot(layers) })
  try {
    let policy
    if (browser && (process.argv[3] === 'local' || rehearsal(process.argv[3]))) {
      process.send('注册本地内存模型')
      const { LlmAdapter } = await load('dsh-llm')
      const register = rehearsal(process.argv[3]) ? replayFiles : localFiles
      mkdirSync(join(process.cwd(), workspaceFolder), { recursive: true })
      const trace = process.env.TEACHING_REPLAY && JSON.parse(process.env.TEACHING_REPLAY)
      delete process.env.TEACHING_REPLAY
      policy = register(ctx, LlmAdapter, join(process.cwd(), workspaceFolder), process.argv[3], trace)
    }
    if (browser && process.argv[3] === 'workspace') {
      process.send('多文件走查范围核对')
      const folder = join(process.cwd(), workspaceFolder)
      checkWorkspace(folder)
      policy = workspacePolicy(ctx, folder, () => {
        if (process.connected) process.send({ failure: '多文件工具失败或范围不符', stop: true })
      })
      ctx.tools.guard(policy.guard)
      ctx.on('tools/result', policy.result)
    }
    process.send('本机监听地址')
    assert.equal(ctx.webServer.host, bind)
    process.send('禁用远程授权')
    assert.equal(ctx.connection.allowsRemoteAuthorities, false)
    process.send('本机 Web 来源')
    const origin = ctx.webServer.getOrigin()
    assert.equal(origin, `http://${bind}:${ctx.webServer.port}`)
    process.send(ctx.webServer.port)
    const request = (path, { timeout = 5000, ...init } = {}) => fetch(new URL(path, origin), {
      ...init, redirect: 'manual', signal: AbortSignal.timeout(timeout),
    })
    // The first loopback request competes with cold startup work in this same
    // process. Keep a separate bound without retrying POST or accepting redirects.
    process.send('匿名 RPC 请求')
    const gate = await request('/teaching-probe/prepare', { method: 'POST', timeout: 20_000,
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify({ method: 'prepare', rpcId: 'probe', payload: {} }) })
    process.send('匿名 RPC：' + gate.status)
    await gate.body?.cancel()
    assert.ok([401, 403].includes(gate.status))
    process.send('匿名主页请求')
    const rootResponse = await request('/')
    process.send('登录页：' + rootResponse.status)
    await rootResponse.body?.cancel()
    assert.equal(rootResponse.status, 401)
    process.send('客户端模块与同源检查')
    const plugin = ctx.clientModules.graph().entries.find(entry => entry.id === manifest.name)
    assert.ok(plugin && new URL(plugin.url, origin).origin === origin)
    process.send('客户端资源请求')
    const bundle = await request(plugin.url)
    process.send('客户端资源：' + bundle.status)
    assert.ok(bundle.ok && (await bundle.text()).includes(manifest.name))
    if (providers) {
      process.send('本地模型能力核对')
      let models = 0
      for (const [provider, route] of Object.entries(providers)) for (const model of route.models) {
        const info = await ctx.llm.resolveModelInfo(provider, model.id)
        assert.equal(info.id, model.id)
        if (model.contextWindow) assert.equal(info.context.contextWindow, model.contextWindow)
        if (model.maxTokens) assert.equal(info.defaultMaxTokens, model.maxTokens)
        if (model.reasoningEfforts) assert.deepEqual(new Set(info.reasoning.efforts.map(x => x.id)), new Set(Object.keys(model.reasoningEfforts)))
        models++
      }
      process.send({ models })
    }
    process.send('加载课堂示教')
    const api = ctx.loader.resolve('include:' + row).moduleNamespace.controller()
    assert.ok(api)
    assert.equal(api.snapshot(), null)
    if (browser) {
      process.send('专用浏览器登录')
      const entries = []
      ctx.emit(ctx.webServer, 'webserver/entry-url', origin, entries)
      const entry = entries.find(item => item.open)?.url
      assert.ok(entry && URL.canParse(entry) && new URL(entry).origin === origin, '缺少有效的同源登录入口')
      process.send({ entry }) // Private IPC only. Never print the handoff or save browser state.
      await stopped
      policy?.complete()
    }
    if (manual) { process.send(ready); await stopped }
    process.send('关闭 Web')
  } catch (error) {
    // The host can force exit during teardown. Send the original failure first.
    reportFailure(error)
    await shutdown.shutdown(1)
    return
  }
  await shutdown.shutdown(0)
  if (process.connected) process.send('完成')
}

// Only known metadata may leave the child. Never relay assertion values or raw errors.
function reportFailure(error) {
  if (!process.connected) return
  const name = ['AssertionError', 'TypeError', 'RangeError', 'TimeoutError', 'AbortError'].includes(error?.name)
    ? error.name : 'Error'
  const code = [error?.cause?.code, error?.code].find(value => ['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT',
    'EACCES', 'EADDRINUSE', 'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT', 'ERR_ASSERTION', 'ERR_INVALID_URL'].includes(value))
  const location = error?.stack?.match(/verify-web\.mjs:\d+:\d+/)?.[0]
  process.send({ failure: [name, code, location].filter(Boolean).join(' ') })
}

if (process.versions.electron && process.send) {
  try { await verify() }
  catch (error) {
    reportFailure(error)
    process.exitCode = 1
  } finally { if (process.connected) process.disconnect() }
} else if (import.meta.main) await launch()

export { launch }
