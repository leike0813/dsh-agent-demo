// Operator-side acceptance fixture only. Nothing here is imported by the probe.
import assert from 'node:assert/strict'
import { lstatSync, mkdirSync, readFileSync, realpathSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

export const area = '试验资料'
export const inputs = ['甲组', '乙组'].map((group, i) => ({
  path: `${area}/${group}/试验记录.txt`, line: `${group}抗压强度：${i ? '35.8' : '32.6'} MPa`,
}))
export const report = `${area}/统计报告.md`
export const draft = '甲组 32.6 MPa，乙组 35.8 MPa，平均 34.2 MPa'
export const final = '甲组 32.60 MPa，乙组 35.80 MPa，平均 34.20 MPa'
const fixture = line => `虚构试验记录\n${line}\n`
const search = { pattern: '抗压强度', path: area, include: '*.txt' }
const read = (file_path, offset) => ({ file_path, offset, limit: 1 })
export const question = [
  '只按以下顺序完成这一次试验统计。使用原样的相对路径和正斜杠，不使用其他工具、不重试、不提权；任一步失败立即结束。',
  `先调用一次 grep，参数 ${JSON.stringify(search)}。收到两条命中后分别用 read 读取文件的第 2 行（offset=2，limit=1），每个文件一次。`,
  `计算两组抗压强度的算术平均值。用 write 新建 ${report}，仅写一行，不加标题、引号或换行，格式为「甲组 x MPa，乙组 y MPa，平均 z MPa」，三个数均保留一位小数。`,
  '新建成功后用一次 edit 把整行替换为相同格式但三个数均保留两位小数。修改成功后用 read 读回报告（offset=1，limit=1），简短回答平均值。',
].join('')

export function prepareWorkspace(folder) {
  mkdirSync(join(folder, area))
  for (const { path, line } of inputs) {
    const file = join(folder, path)
    mkdirSync(dirname(file))
    writeFileSync(file, fixture(line), { flag: 'wx' })
  }
}

// Only the dedicated runner checks the three known, small, disposable files.
export function knownFile(path, versions) {
  const stat = lstatSync(path)
  return stat.isFile() && stat.nlink === 1 && realpathSync(path) === path &&
    versions.some(text => stat.size === Buffer.byteLength(text)) && versions.includes(readFileSync(path, 'utf8'))
}

export function workspaceArtifacts(folder) {
  return new Map([...inputs.map(({ path, line }) => [join(folder, path), [fixture(line)]]),
    [join(folder, report), [draft, final]]])
}

export function checkWorkspace(folder, expectedReport) {
  function directory(path, names) {
    assert.ok(lstatSync(path).isDirectory() && realpathSync(path) === path)
    assert.ok(isDeepStrictEqual(readdirSync(path).sort(), names.sort()))
  }
  assert.ok(realpathSync(folder) === folder)
  directory(join(folder, area), [...inputs.map(item => basename(dirname(item.path))), ...(expectedReport ? [basename(report)] : [])])
  for (const { path, line } of inputs) {
    directory(dirname(join(folder, path)), [basename(path)])
    assert.ok(knownFile(join(folder, path), [fixture(line)]))
  }
  if (expectedReport) assert.ok(knownFile(join(folder, report), [expectedReport]))
}

// A hit is an anonymous result, never evidence that a named file was read.
// Compare the whole visible frame; the two input reads can finish in either order.
export function checkRows(rows, stage) {
  assert.equal(new Set(rows.map(row => row.id)).size, rows.length)
  assert.ok(rows.every(row => /^\d+$/.test(row.id)))
  const hits = rows.filter(row => row.op === 'hit')
  assert.equal(hits.length, inputs.length)
  assert.ok(hits.every(row => row.name === `对象 #${row.id}`))
  const expected = [['search', area], ...hits.map(row => ['hit', row.name])]
  if (stage === 'pending') {
    assert.ok(inputs.some(item => item.path === rows[0].name))
    expected.push(['read', rows[0].name])
  } else if (stage !== 'search') {
    assert.ok(['create', 'edit', 'read'].includes(stage))
    expected.push(...inputs.map(item => ['read', item.path]), [stage, report])
    assert.equal(rows[0].name, report)
  }
  assert.equal(rows.length, expected.length)
  for (const [op, name] of expected) {
    const matches = rows.filter(row => row.op === op && row.name === name)
    assert.equal(matches.length, 1)
    assert.equal(matches[0].state, stage === 'pending' && op === 'read' ? 'pending' : 'ok')
    assert.equal(matches[0].recent, stage === 'search' || matches[0] === rows[0])
  }
}

// This is the isolated Web host's deny-only policy, not an observer hook.
// It cannot grant approval. Once an operation fails, all remaining calls are denied.
export function workspacePolicy(ctx, folder, stop, check = checkWorkspace) {
  let owner, failed = false, count = 0
  const unread = new Set(inputs.map(item => item.path))
  const pending = new Set()
  const deny = '超出本次试验范围，停止走查。'
  function fail() {
    if (!failed) { failed = true; stop() }
    return deny
  }
  function matches(name, args) {
    const same = expected => isDeepStrictEqual({ ...args }, expected)
    if (count === 0) return name === 'grep' && same(search)
    if (unread.size) return name === 'read' && same(read(args.file_path, 2)) && unread.delete(args.file_path)
    if (count === 3) return name === 'write' && same({ file_path: report, content: draft })
    if (count === 4) {
      const edit = { file_path: report, old_string: draft, new_string: final }
      return name === 'edit' && (same(edit) || same({ ...edit, replace_all: false }))
    }
    return count === 5 && name === 'read' && same(read(report, 1))
  }
  function guard(exec) {
    if (failed) return deny
    try {
      const session = exec.agent?.session
      assert.ok(session && (!owner || owner === session) && exec.parent === undefined && exec.host === undefined &&
        ctx.workingDirectory.host(session) === undefined && ctx.workingDirectory.get(session) === folder)
      // Only the two independent input reads may overlap.
      assert.ok(!pending.size || count === 2)
      assert.ok(typeof exec.token === 'symbol' && !pending.has(exec.token) && matches(exec.name, exec.arguments))
      check(folder, count === 4 ? draft : count === 5 ? final : undefined)
      owner = session
      pending.add(exec.token)
      count++
    } catch { return fail() }
  }
  function result(exec, outcome) {
    if (!pending.delete(exec.token) || outcome.isError !== false) { fail(); return }
    if (exec.name !== 'grep') return
    const hits = outcome.value?.matches
    if (!Array.isArray(hits) || hits.length !== inputs.length || outcome.value.incomplete !== undefined ||
        outcome.meta?.truncated || !inputs.every(input => hits.some(hit => typeof hit?.path === 'string' &&
          hit.path.replaceAll('\\', '/') === input.path && hit.lineNumber === 2))) fail()
  }
  return { guard, result, complete() { assert.ok(!failed && !pending.size && count === 6) } }
}
