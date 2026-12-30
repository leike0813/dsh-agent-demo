// Isolated acceptance harness only: a local model drives the native tool loop.
import assert from 'node:assert/strict'
import { lstatSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { area, knownFile } from './workspace-case.mjs'

export const localRoute = { provider: 'local-lab', model: 'local-file-check' }
export const directory = `${area}/混凝土抗压强度试验记录与统计报告/第三批标准养护试件/加载与破坏过程记录/甲组与乙组复核资料/试验结果归档目录`
export const longFile = `${directory}/试件数据.txt`
export const original = '虚构记录：强度 32.6 MPa'
export const proposed = '拟写内容仅供失败测试'
const plan = [
  ['glob', { path: area, pattern: '*.txt' }],
  ['read', { file_path: longFile }],
  ['write', { file_path: directory, content: proposed }],
]

export function* reply(call, index) {
  if (call) {
    const block = { type: 'tool-call', id: `lab-${index}`, name: call[0], arguments: JSON.stringify(call[1]) }
    yield { type: 'block-start', index: 0, blockType: block.type }
    yield { type: 'tool-call-delta', index: 0, id: block.id, name: block.name, argumentsDelta: block.arguments }
    yield { type: 'block-end', index: 0, block }
    yield { type: 'finish', reason: { kind: 'tool-calls' } }
    return
  }
  const text = '核对完成。'
  yield { type: 'block-start', index: 0, blockType: 'text' }
  yield { type: 'text-delta', index: 0, text }
  yield { type: 'block-end', index: 0, block: { type: 'text', text } }
  yield { type: 'finish', reason: { kind: 'stop' } }
}

export function checkLocal(folder) {
  let root = folder
  for (const part of longFile.split('/')) {
    assert.ok(lstatSync(root).isDirectory() && realpathSync(root) === root)
    assert.deepEqual(readdirSync(root), [part])
    root = join(root, part)
  }
  assert.ok(knownFile(root, [original]))
}

export function localFiles(ctx, LlmAdapter, folder) {
  mkdirSync(join(folder, directory), { recursive: true })
  writeFileSync(join(folder, longFile), original, { flag: 'wx' })
  let count = 0, owner, pending, failed = false, code
  class Local extends LlmAdapter {
    async listModels(provider) { return [{ provider, id: localRoute.model, name: localRoute.model }] }
    async *stream({ provider, model, signal }) {
      signal.throwIfAborted()
      assert.ok(provider === localRoute.provider && model === localRoute.model && !failed && !pending && count <= plan.length)
      yield* reply(plan[count], count + 1)
    }
  }
  ctx.llm.registerAdapter([localRoute.provider], new Local())
  ctx.tools.guard(exec => {
    try {
      const session = exec.agent?.session
      assert.ok(session && (!owner || owner === session) && !failed && !pending && exec.host === undefined && !exec.parent)
      assert.ok(ctx.workingDirectory.get(session) === folder && ctx.workingDirectory.host(session) === undefined)
      assert.ok(isDeepStrictEqual([exec.name, { ...exec.arguments }], plan[count]))
      checkLocal(folder)
      owner = session
      pending = exec.token
    } catch { failed = true; return '超出本地走查范围' }
  })
  ctx.on('tools/result', (exec, result) => {
    if (!pending || pending !== exec.token || result.isError !== (count === 2)) failed = true
    if (count === 0) {
      const paths = result.value?.paths
      if (paths?.length !== 1 || typeof paths[0] !== 'string' || paths[0].replaceAll('\\', '/') !== longFile ||
          result.value.incomplete !== undefined) failed = true
    }
    if (count === 2) code = result.error?.info?.code
    pending = undefined
    count++
  })
  return { complete() {
    assert.ok(!failed && !pending && count === plan.length && code === 'FS_NOT_REGULAR_FILE')
  } }
}
