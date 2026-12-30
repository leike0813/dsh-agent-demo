import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import { browserOptions, liveMode } from '../examples/browser-profile.mjs'
import { area, inputs, report, draft, final, checkRows, workspacePolicy } from '../examples/workspace-case.mjs'
import { workspace } from '../probe/workspace.mjs'

test('多文件走查单独选择，拒绝截图及模式叠加，旧入口保持隔离', () => {
  for (const args of [[], ['--preflight'], ['--local-files']]) assert.equal(liveMode(browserOptions(args).mode), false)
  assert.throws(() => browserOptions(['--local-files', '--screenshots']))
  assert.throws(() => browserOptions(['--local-files', '--live-workspace']))
  assert.equal(browserOptions(['--live-materials']).files, true)
  assert.equal(browserOptions(['--live-resume', '--screenshots']).visual, true)
  const option = '--live-workspace'
  assert.equal(browserOptions([option]).mode, 'workspace')
  assert.ok(liveMode(browserOptions([option]).mode))
  for (const args of [[option, '--screenshots'], ['--live', option], [option, '--preflight'], ['--workspace']]) {
    assert.throws(() => browserOptions(args))
  }
})

const root = 'C:/walk'
const matches = inputs.map(({ path }) => ({ path: path.replaceAll('/', '\\'), lineNumber: 2 }))
const ok = value => ({ isError: false, value, content: [{ type: 'text', text: '完成' }] })
function fixture() {
  const session = {}, agent = { session }, checks = []
  let stopped = 0
  const workingDirectory = { get: () => root, host: () => undefined }
  const policy = workspacePolicy({ workingDirectory }, root, () => stopped++, (_, version) => checks.push(version))
  const plan = [
    ['grep', { path: area, pattern: '抗压强度', include: '*.txt' }],
    ...inputs.map(item => ['read', { file_path: item.path, offset: 2, limit: 1 }]),
    ['write', { file_path: report, content: draft }],
    ['edit', { file_path: report, old_string: draft, new_string: final, replace_all: false }],
    ['read', { file_path: report, offset: 1, limit: 1 }],
  ].map(([name, args], i) => ({ agent, name, arguments: args, token: Symbol(), callId: `t${i}`, rootCallId: `t${i}` }))
  return { policy, plan, session, workingDirectory, checks, stops: () => stopped }
}

test('多文件策略拒绝越权、错序、错目标和额外调用，失败后不再放行', () => {
  for (const [at, change] of [
    [0, e => { e.name = 'pwsh' }], [0, e => { e.arguments.path = '..' }],
    [1, e => { e.agent = { session: {} } }], [1, e => { e.host = { id: 'other' } }],
    [1, e => { e.arguments.offset = 1 }], [2, e => { e.arguments.file_path = inputs[0].path }],
    [3, e => { e.arguments.file_path = `../${report}` }], [3, e => { e.arguments.content = final }],
    [3, e => { e.arguments.sandbox_permissions = 'extra' }], [4, e => { e.arguments.replace_all = true }],
    [5, e => { e.arguments.file_path = inputs[1].path }], [6, () => {}],
  ]) {
    const { policy, plan, stops } = fixture()
    for (const exec of plan.slice(0, at)) {
      assert.equal(policy.guard(exec), undefined)
      policy.result(exec, ok({ matches }))
    }
    const bad = plan[at] ?? plan[0]
    change(bad)
    assert.ok(policy.guard(bad))
    assert.ok(policy.guard(plan[0]))
    assert.equal(stops(), 1)
    assert.throws(policy.complete)
  }
})

test('命中不全、工具失败、换根、未完成的读取不允许进入写入阶段', () => {
  for (const outcome of [ok({ matches: matches.slice(1) }), ok({ matches, incomplete: true }),
    ok({ matches: [matches[0], matches[0]] }), { isError: true }]) {
    const { policy, plan, stops } = fixture()
    assert.equal(policy.guard(plan[0]), undefined)
    policy.result(plan[0], outcome)
    assert.equal(stops(), 1)
    assert.ok(policy.guard(plan[1]))
  }
  for (const move of [true, false]) {
    const { policy, plan, workingDirectory } = fixture()
    assert.equal(policy.guard(plan[0]), undefined)
    policy.result(plan[0], ok({ matches }))
    for (const exec of plan.slice(1, 3)) {
      assert.equal(policy.guard(exec), undefined)
      if (move) policy.result(exec, ok({}))
    }
    if (move) workingDirectory.get = () => 'C:/other'
    assert.ok(policy.guard(plan[3]))
  }
})

test('同轮真实归并逻辑：匿名搜索、同名逆序读取、报告新建修改读回及过去帧', async () => {
  // Exercise production projection logic only. No browser, model, DOM or sample file I/O.
  const { focus } = runInNewContext(await readFile(new URL('../probe/client.js', import.meta.url), 'utf8'), { TextEncoder })
  const { session, policy, plan, checks, stops } = fixture()
  const files = workspace(session, { root: {}, cwd: root, fs: { contains: () => true, processPath: t => t.displayPath } })
  const records = [], requests = []
  function start(i) {
    const exec = plan[i]
    assert.equal(policy.guard(exec), undefined)
    const handle = files.request({ ...exec, arguments: JSON.stringify(exec.arguments) })
    requests[i] = { seq: records.length, handle }
    records.push({ seq: records.length, turn: 1, kind: 'tool_request', activities: handle.activities })
  }
  function finish(i) {
    const exec = plan[i], path = `${root}/${exec.arguments.file_path}`
    if (i) files.observed({ targetKey: path, displayPath: path }, { kind: 'present', version: String(i) }, exec)
    const offset = exec.arguments.offset
    const result = ok(!i ? { matches } : i === 3 ? { path, operation: 'create', before: null, after: draft } :
      i === 4 ? { path, before: draft, after: final } :
        { path, offset, totalLines: offset, lines: [{ number: offset, text: i === 5 ? final : inputs[i - 1].line }] })
    policy.result(exec, result)
    files.executed(exec, result)
    const { activities } = files.finish(requests[i].handle, { message: { role: 'tool', source: { kind: 'tool', callId: exec.callId },
      toolCallId: exec.callId, isError: false, content: result.content } })
    records.push({ seq: records.length, turn: 1, kind: 'tool_result_success', requestSeq: requests[i].seq, activities })
  }
  function rows(end = records.length) {
    const { resources } = focus(records.slice(0, end))
    return Array.from(resources, ({ id, history }) => {
      const { row, item } = history.at(-1)
      return { id: String(id), name: item.name ?? `对象 #${id}`, state: item.state, op: item.op, recent: row.seq === end - 1 }
    })
  }
  start(0); finish(0); start(1); start(2); finish(2); finish(1)
  for (const i of [3, 4, 5]) { start(i); finish(i) }
  policy.complete()
  assert.equal(stops(), 0)
  assert.deepEqual(checks.slice(-3), [undefined, draft, final])
  for (const [end, stage] of [[2, 'search'], [3, 'pending'], [8, 'create'], [10, 'edit'], [12, 'read']]) checkRows(rows(end), stage)
  assert.equal(focus(records).resources[0].history.length, 6)
  assert.throws(() => checkRows(rows(), 'create'))
  assert.throws(() => checkRows([rows()[0], ...rows(3)], 'pending'))
})
