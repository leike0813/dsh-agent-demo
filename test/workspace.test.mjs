import test from 'node:test'
import assert from 'node:assert/strict'
import { workspace } from '../probe/workspace.mjs'
import { budget } from '../probe/window.mjs'

// Synthetic DSH events. Display names, opaque identities and operation-time
// paths are independent; the backend deliberately has no I/O methods.
function fixture(cwd = '/class') {
  const session = {}, root = { targetKey: 'root', displayPath: cwd }, accesses = []
  const path = name => `${cwd}/${name}`
  const fs = new Proxy({
    contains: (parent, child) => parent === root && child.inside,
    processPath: target => target.path,
  }, { get(object, key) { accesses.push(key); return object[key] } })
  const scope = { cwd, fs, root }, files = workspace(session, scope)
  let seq = 0
  function call(name, args) {
    const callId = `call-${++seq}`
    const exec = { name, callId, rootCallId: callId, agent: { session }, token: Symbol(), arguments: args }
    const handle = files.request({ callId, name, arguments: JSON.stringify(args) })
    function see(file, kind = 'present', overrides = {}, actor = exec) {
      const target = { targetKey: `opaque-${file}`, displayPath: path(file), path: path(file), inside: true, ...overrides }
      files.observed(target, kind === 'present' ? { kind, version: String(seq) } : { kind }, actor)
      return target
    }
    function finish(result, fields) {
      const message = { role: 'tool', source: { kind: 'tool', callId }, toolCallId: callId,
        isError: result.isError, content: result.content, ...fields }
      return files.finish(handle, { message, error: result.error?.info })
    }
    function complete(result) { files.executed(exec, result); return finish(result) }
    return { handle, exec, see, finish, complete }
  }
  return { files, call, scope, path, accesses }
}
const success = (value, text = '已完成') => ({ isError: false, value, content: [{ type: 'text', text }] })
const error = code => ({ isError: true, error: { info: { code } } })
const read = (path, text = '32.6 MPa') => success({ path, lines: [{ text, number: 1 }], offset: 1, totalLines: 1 }, text)

test('同名并行逆序、别名与换链：只按操作时目标合并，不再次解析或打开文件', () => {
  const { files, call, path, accesses } = fixture()
  const a = call('read', { file_path: '甲/试验.txt' }), b = call('read', { file_path: '乙/试验.txt' })
  const left = a.see('甲/试验.txt'), right = b.see('乙/试验.txt')
  const [second] = b.complete(read(right.path)).activities
  const [first] = a.complete(read(left.path)).activities
  assert.notEqual(first.id, second.id)
  const alias = call('read', { file_path: './入口.txt' })
  const link = alias.see('入口.txt', 'present', { targetKey: left.targetKey, path: left.path })
  link.path = '/elsewhere/PRIVATE'
  const [item] = alias.complete(read(left.path)).activities
  assert.equal(item.name, '甲/试验.txt')
  assert.equal(item.id, first.id)
  assert.equal(item.replaces, alias.handle.activities[0].id)
  assert.equal(alias.handle.activities[0].name, '入口.txt')
  const switched = call('read', { file_path: '入口.txt' })
  switched.see('入口.txt', 'present', { targetKey: right.targetKey, path: right.path })
  assert.equal(switched.complete(read(path('乙/试验.txt'))).activities[0].id, second.id)
  files.reset()
  const next = call('read', { file_path: '甲/试验.txt' })
  next.see('甲/试验.txt')
  assert.notEqual(next.complete(read(left.path)).activities[0].id, first.id)
  assert.deepEqual(new Set(accesses), new Set(['contains', 'processPath']))
})

test('越界、联接、敏感配置和未知目标不触碰行文、差异或消息', () => {
  const { call, files } = fixture('C:\\class')
  let accesses = 0
  for (const [file, path, inside = true] of [
    ['../outside', 'C:/outside'], ['a.txt', 'C:/classroom/a.txt'], ['a.txt', 'D:/class/a.txt'],
    ['a.txt', 'C:/class/a.txt', false], ['a.txt', 'C:/elsewhere/PRIVATE'], ['a.txt', 'C:/class/.env'],
    ['a.txt', 'C:/class/server.config.json'], ['password.txt', 'C:/class/other.txt'],
    ['file.txt:ads', 'C:/class/a.txt'], ['CON.txt', 'C:/class/a.txt'], ['\\\\server\\file', 'C:/class/a.txt'],
    ['https://example.invalid/PRIVATE', 'C:/class/a.txt'], ['C:relative', 'C:/class/a.txt'],
  ]) {
    for (const tool of ['read', 'edit']) {
      const c = call(tool, { file_path: file })
      c.see(file, 'present', { path, inside })
      const trap = () => { accesses++; throw Error() }
      const value = { path, get lines() { return trap() }, get before() { return trap() }, get after() { return trap() } }
      const result = { isError: false, value, get content() { return trap() } }
      files.executed(c.exec, result)
      const out = c.finish({ isError: false })
      assert.equal(out.body, undefined)
      assert.equal(out.activities[0].body, undefined)
      assert.equal(out.activities[0].name, undefined)
      assert.doesNotMatch(JSON.stringify([c.handle, out]), /PRIVATE|password|outside|CON\.txt|server|:ads|C:/)
    }
  }
  assert.equal(accesses, 0)
})

test('Windows 同盘成功、根尚未就绪不追溯、作用域变化不复活', () => {
  const { call, scope } = fixture('C:\\class')
  const root = scope.root
  delete scope.root
  const early = call('read', { file_path: 'folder\\sample.txt' })
  assert.equal(early.handle.activities[0].name, undefined)
  scope.root = root
  for (const c of [early, call('read', { file_path: 'folder\\sample.txt' })]) {
    c.see('folder/sample.txt')
    const out = c.complete(read('C:\\class\\folder\\sample.txt'))
    assert.equal(out.activities[0].name, c === early ? undefined : 'folder/sample.txt')
    assert.equal(!!out.body, c !== early)
  }
  const late = call('read', { file_path: 'a' })
  late.see('a')
  scope.root = { ...root }
  assert.equal(late.complete(read('C:/class/a')).body, undefined)
})

test('同会话、同主机、同调用、同执行以及同一条返回缺一不可；观察异常不向工具抛出', () => {
  for (const change of [{ agent: { session: {} } }, { host: { id: 'remote' } }, { token: Symbol() },
    { parent: {} }, { callId: 'another' }, { rootCallId: 'another' }, { name: 'write' }]) {
    const { call, path } = fixture(), c = call('read', { file_path: 'a' })
    c.see('a', 'present', {}, { ...c.exec, ...change })
    assert.equal(c.complete(read(path('a'))).body, undefined)
  }
  const { files, call, path, scope } = fixture()
  const result = read(path('a'))
  for (const mode of ['mismatch', 'late', 'reordered', 'duplicate', 'conflict', 'throw']) {
    const c = call('read', { file_path: 'a' })
    if (mode === 'throw') scope.fs.contains = () => { throw Error() }
    if (mode === 'reordered') files.executed(c.exec, result)
    c.see('a')
    if (mode === 'conflict') c.see('b')
    if (mode === 'duplicate') files.executed(c.exec, result)
    files.executed(c.exec, result)
    if (mode === 'late') files.reset()
    const out = c.finish(result, mode === 'mismatch' ? { content: [{ type: 'text', text: 'PRIVATE' }] } : {})
    assert.equal(out?.body, undefined)
    assert.equal(out?.activities[0].body, undefined)
    assert.equal(c.finish(result), undefined)
  }
})

test('区间保留实返行窗；未找到需缺失观察，拒绝、取消、越界分别处理', () => {
  const { call, path } = fixture()
  const c = call('read', { file_path: 'a', offset: 2, limit: 10 })
  c.see('a')
  const line = '抗压强度 32.6 MPa，口令=PRIVATE'
  const out = c.complete(success({ path: path('a'), offset: 2, lines: [{ number: 2, text: line }], totalLines: 2 }, `${line}\n工具尾注`))
  const [item] = out.activities
  assert.equal(c.handle.activities[0].limit, 10)
  assert.equal(item.limit, 1)
  assert.equal(item.offset, 2)
  assert.equal(item.partial, true)
  assert.match(out.body.text, /工具尾注/)
  assert.match(item.body.text, /32\.6 MPa/)
  assert.doesNotMatch(item.body.text, /工具尾注/)
  assert.doesNotMatch(JSON.stringify(out), /PRIVATE/)
  for (const [code, state] of [['FS_NOT_FOUND', 'missing'], ['FS_NOT_FOUND', 'failed'], ['FS_PERMISSION_DENIED', 'denied'],
    ['APPROVAL_REJECTED', 'denied'], ['APPROVAL_CANCELLED', 'cancelled'], ['ABORTED_BEFORE_DISPATCH', 'cancelled']]) {
    const failed = call('read', { file_path: 'a', offset: 900 })
    if (state === 'missing') failed.see('a', 'absent')
    assert.equal(failed.complete(error(code)).activities[0].state, state)
  }
})

test('写入不靠提议或空基线推断新建；多次修改展示各自的结果差异', () => {
  const { call, path } = fixture('C:/class PRIVATE')
  let id
  for (const [tool, operation, op] of [['write', undefined, 'write'], ['write', 'create', 'create'], ['write', 'update', 'edit'], ['edit', undefined, 'edit']]) {
    const c = call(tool, { file_path: 'a', content: 'PRIVATE提议', new_string: 'PRIVATE拟改' })
    c.see('a')
    const out = c.complete(success({ path: path('a'), operation, before: op === 'edit' ? '原文' : null, after: `结果${tool}` },
      `The file ${path('a')} has been updated successfully.`))
    const [item] = out.activities
    assert.match(out.body.text, /successfully/)
    assert.doesNotMatch(out.body.text, /PRIVATE|原文|结果/)
    assert.equal(out.body.masked, true)
    id ??= item.id
    assert.equal(item.id, id)
    assert.equal(item.op, op)
    assert.equal(item.state, 'ok')
    if (op === 'edit') {
      assert.match(item.body.text, /原文/)
      assert.ok(item.body.text.includes(`结果${tool}`))
    } else assert.equal(item.body, undefined)
    assert.doesNotMatch(JSON.stringify([item, c.handle]), /PRIVATE/)
  }
})

test('结果未确认不登记身份，待配对超限时退回局部未知，不挤掉新请求', () => {
  const { call, files, path } = fixture()
  const early = call('read', { file_path: 'a' }), result = read(path('a'))
  early.see('a')
  files.executed(early.exec, result)
  let latest
  for (let i = 0; i < budget.perEvent; i++) latest = call('read', { file_path: 'a' })
  const [expired] = early.finish(result).activities
  assert.equal(expired.state, 'unknown')
  assert.equal(expired.partial, true)
  latest.see('a')
  const [item] = latest.complete(result).activities
  assert.equal(item.id, latest.handle.activities[0].id)
  assert.equal(item.replaces, undefined)
  assert.equal(item.state, 'ok')
})

test('多文件补丁逐项确认：删除、移动目的已写而来源残留、跳过、未知与敏感项', () => {
  const { call, path } = fixture()
  const input = ['*** Begin Patch', '*** Delete File: a', '*** Update File: b', '*** Move to: c',
    '*** Update File: d', '*** End Patch'].join('\n')
  for (const state of ['completed', 'failed', 'unknown']) {
    const c = call('apply_patch', { input })
    c.see('a', 'absent')
    const changes = []
    if (state !== 'unknown') { c.see('c'); changes.push({ path: path('c'), before: null, after: '新' }) }
    if (state === 'completed') { c.see('b', 'absent'); changes.push({ path: path('b'), before: '旧', after: null }); c.see('d') }
    const out = c.complete(success({ phase: 'commit', operations: [
      { index: 0, kind: 'delete', path: path('a'), status: 'completed', changes: [{ path: path('a'), before: '旧文', after: null }] },
      { index: 1, kind: 'move', path: path('b'), destination: path('c'), status: state, changes },
      { index: 2, kind: 'update', path: path('d'), status: state === 'completed' ? 'completed' : 'skipped',
        changes: state === 'completed' ? [{ path: path('d'), before: '甲', after: '乙' }] : [] },
    ] }))
    const [del, source, dest, last] = out.activities
    assert.equal(del.op, 'delete')
    assert.match(del.body.text, /旧文/)
    assert.equal(source.state, state === 'completed' ? 'ok' : state)
    assert.equal(source.op, state === 'completed' ? 'delete' : 'move')
    assert.equal(dest.state, state === 'unknown' ? 'unknown' : 'ok')
    if (state !== 'unknown') assert.equal(dest.op, state === 'completed' ? 'move' : 'write')
    assert.equal(last.state, state === 'completed' ? 'ok' : 'skipped')
    assert.ok(c.handle.activities.every(a => a.state === 'pending' && !a.body))
  }
  const c = call('apply_patch', { input: '*** Begin Patch\n*** Add File: a\n+PRIVATE\n*** End Patch' })
  c.see('a', 'present', { path: path('config.json') })
  let touched = false
  const change = { path: path('config.json'), get before() { touched = true } }
  const [hidden] = c.complete(success({ phase: 'commit', operations: [
    { index: 0, kind: 'add', path: path('a'), status: 'completed', changes: [change] },
  ] })).activities
  assert.equal(hidden.name, undefined)
  assert.equal(touched, false)
})

test('搜索只认结构化命中，不读行、外部结果或命令回显；空集与局部结果可区分', () => {
  const { call } = fixture()
  assert.equal(call('pwsh', { command: 'mkdir example; Write-Output ok' }).handle, undefined)
  const empty = call('glob', { pattern: '*' }).complete(success({ root: '.', paths: [] }))
  assert.equal(empty.activities.length, 1)
  assert.equal(empty.activities[0].op, 'list')
  assert.equal(empty.activities[0].state, 'ok')
  assert.equal(empty.activities[0].partial, undefined)
  let touched = false
  const grep = call('grep', { path: '.', pattern: 'PRIVATE' })
  const hit = { path: 'a', lineNumber: 3, get line() { touched = true } }
  const result = grep.complete(success({ matches: [hit, hit], incomplete: 'PRIVATE' }, 'https://example.invalid/PRIVATE'))
  assert.equal(touched, false)
  assert.equal(result.activities.length, 2)
  assert.equal(result.activities[0].partial, true)
  assert.equal(result.activities[1].op, 'hit')
  assert.equal(result.activities[1].name, undefined)
  assert.doesNotMatch(JSON.stringify([grep.handle, result]), /PRIVATE/)
  const glob = call('glob', { path: '目录', pattern: '*' })
  glob.see('目录/a')
  const many = glob.complete(success({ root: '目录', paths: ['目录/a', ...Array.from({ length: 100 }, (_, i) => `目录/${i}`)] }))
  assert.equal(many.activities.length, budget.perEvent)
  assert.equal(many.activities[0].partial, true)
  assert.equal(many.activities[1].name, '目录/a')
  assert.ok(many.activities.every(a => !a.body))
})

test('目录检索只核实本次范围，命中身份冲突时不选用第一次观察', () => {
  const { call } = fixture()
  const list = () => call('glob', { path: '甲组', pattern: '*.txt' })
  for (const root of ['乙组', undefined]) {
    const { activities } = list().complete(success({ root, paths: ['乙组/记录.txt'] }))
    assert.deepEqual(activities.map(a => a.state), ['unknown'])
  }
  const query = list(), file = '甲组/记录.txt'
  query.see(file)
  query.see(file, 'absent')
  const { activities } = query.complete(success({ root: '甲组', paths: [file] }))
  assert.deepEqual(activities.map(a => [a.op, a.name, a.state]), [['list', '甲组', 'ok'], ['hit', undefined, 'ok']])
})
