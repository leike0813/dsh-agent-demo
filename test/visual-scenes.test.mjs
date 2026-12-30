import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempDisposableSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fromTrace, replayFiles, steps } from '../examples/visual/scenes.mjs'
import { localRoute } from '../examples/local-file-case.mjs'

test('本地轨迹可交换两组读取，不可另加命令、跳过读回或携带自由文本', () => {
  const trace = { version: 1, scene: 'report', steps, answer: '34.20 MPa' }
  const swapped = steps.slice().with(1, steps[2]).with(2, steps[1])
  assert.deepEqual(fromTrace({ ...trace, steps: swapped }).calls[2], fromTrace(trace).calls[1])
  for (const invalid of [steps.with(1, 'shell'), steps.slice(0, -1), steps.with(1, steps[2])]) {
    assert.throws(() => fromTrace({ ...trace, steps: invalid }))
  }
  assert.throws(() => fromTrace({ ...trace, answer: '34.20 MPa\n其他内容' }))
})

// The recovery branch alone tolerates one tool error. Never generalize it to a retry on denial.
test('缺表复核仅在首读确实缺失时继续，拒绝错目标和权限故障', async t => {
  await Promise.all(['missing', 'denied', 'redirected'].map(async mode => {
    const temp = mkdtempDisposableSync(join(tmpdir(), 'teaching-scene-'))
    t.after(() => temp.remove())
    const folder = realpathSync(temp.path)
    let adapter, guard, result
    const ctx = {
      llm: { registerAdapter(_, value) { adapter = value } },
      workingDirectory: { get: () => folder, host: () => undefined },
      tools: { guard(fn) { guard = fn } },
      on(_, fn) { result = fn },
    }
    const policy = replayFiles(ctx, class {}, folder, 'recover')
    const next = () => Array.fromAsync(adapter.stream({ ...localRoute, signal: AbortSignal.timeout(5000) }))
    const call = (await next()).find(event => event.type === 'block-end').block
    const args = JSON.parse(call.arguments)
    if (mode === 'redirected') args.file_path = '../other.txt'
    const exec = { agent: { session: {} }, name: call.name, arguments: args, token: Symbol() }
    if (mode === 'redirected') assert.ok(guard(exec))
    else {
      assert.equal(guard(exec), undefined)
      const code = mode === 'missing' ? 'FS_NOT_FOUND' : 'FS_PERMISSION_DENIED'
      result(exec, { isError: true, error: { info: { code } } })
    }
    if (mode === 'missing') assert.ok((await next()).some(event => event.block?.name === 'grep'))
    else await assert.rejects(next())
    assert.throws(policy.complete)
  }))
})
