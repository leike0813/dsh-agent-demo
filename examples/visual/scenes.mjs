// Scripted model responses only. The Desktop host performs every tool call.
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'
import { localRoute, reply } from '../local-file-case.mjs'
import { area, inputs, draft, final, report, prepareWorkspace, checkWorkspace, workspacePolicy, question } from '../workspace-case.mjs'

const read = (file_path, offset = 1) => ['read', { file_path, offset, limit: 1 }]
const survey = [
  ['grep', { path: area, pattern: '抗压强度', include: '*.txt' }],
  ...inputs.map(({ path }) => read(path, 2)),
]

export const scenes = {
  report: {
    title: '试验室交班 · 编制与修订统计报告',
    prompt: '帮我整理试验资料里的两组抗压强度。先查原始记录，算出平均值，写进统计报告.md。初稿按原始精度写，再按交班要求统一改成两位小数，最后读回来核对。',
    calls: [...survey,
      ['write', { file_path: report, content: draft }],
      ['edit', { file_path: report, old_string: draft, new_string: final, replace_all: false }],
      read(report)],
    answer: ['已读回统计报告，三处数值均保留两位小数。', `\n\n${final}。`, '\n\n平均值按两组等权计算，原始试验记录未修改。'],
  },
  recover: {
    title: '归档复核 · 汇总表缺失后追查原始记录',
    prompt: '请先看试验资料里的强度汇总表.txt。若找不到，就从两组原始记录复核：哪组强度更高，相差多少？交代数据来源，不要改动文件。',
    calls: [read(`${area}/强度汇总表.txt`), ...survey],
    answer: ['未找到强度汇总表，以下数值来自甲、乙两组各自的试验记录第 2 行。', '\n\n甲组为 32.6 MPa，乙组为 35.8 MPa。', '\n\n乙组较高，差值为 35.8 − 32.6 = 3.2 MPa。', '未补写汇总表。'],
  },
}

// A recording selects known operations, never executable arguments from disk.
export const recordPrompt = question + '每次只调用一个工具，等返回后再继续。最后只答平均值和单位，例如 30.00 MPa。'
export const steps = ['search', 'read-a', 'read-b', 'create', 'revise', 'verify']
export function fromTrace(trace) {
  assert.ok(trace.version === 1 && trace.scene === 'report' && Array.isArray(trace.steps))
  const order = trace.steps.map(key => steps.indexOf(key))
  assert.ok(isDeepStrictEqual(order, [0, 1, 2, 3, 4, 5]) || isDeepStrictEqual(order, [0, 2, 1, 3, 4, 5]), '轨迹与受控试验不符')
  assert.ok(typeof trace.answer === 'string' && /^34\.20? ?MPa$/u.test(trace.answer) && !/\s$/.test(trace.answer), '公开结果不符合试验数值或格式')
  return { ...scenes.report, prompt: recordPrompt, calls: order.map(i => scenes.report.calls[i]), answer: [trace.answer] }
}

export function replayFiles(ctx, LlmAdapter, folder, id, trace) {
  assert.ok(Object.hasOwn(scenes, id))
  assert.ok(!trace || id === 'report')
  const { calls, answer } = trace ? fromTrace(trace) : scenes[id]
  prepareWorkspace(folder)
  let index = 0, owner, pending, failed = false, finished = false, issued = false
  const policy = workspacePolicy(ctx, folder, () => { failed = true })
  const missing = () => id === 'recover' && index === 0

  class Replay extends LlmAdapter {
    async listModels(provider) { return [{ provider, id: localRoute.model, name: localRoute.model }] }
    async *stream({ provider, model, signal }) {
      assert.ok(provider === localRoute.provider && model === localRoute.model && !issued && !failed && !finished)
      issued = true
      await delay(2900 / (calls.length + 1), undefined, { signal })
      if (index < calls.length) {
        yield* reply(calls[index], index + 1)
        return
      }
      yield { type: 'block-start', index: 0, blockType: 'text' }
      for (const text of answer) {
        await delay(1000 / answer.length, undefined, { signal })
        yield { type: 'text-delta', index: 0, text }
      }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: answer.join('') } }
      finished = true
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
  ctx.llm.registerAdapter([localRoute.provider], new Replay())
  ctx.tools.guard(exec => {
    try {
      const session = exec.agent?.session
      assert.ok(issued && !failed && !pending && typeof exec.token === 'symbol' && session && (!owner || owner === session))
      assert.ok(isDeepStrictEqual([exec.name, { ...exec.arguments }], calls[index]))
      // Recovery adds one missing-file read before the shared search + read policy.
      if (missing()) {
        assert.ok(exec.host === undefined && exec.parent === undefined && ctx.workingDirectory.host(session) === undefined)
        assert.equal(ctx.workingDirectory.get(session), folder)
        checkWorkspace(folder)
      } else assert.equal(policy.guard(exec), undefined)
      owner = session
      pending = exec.token
    } catch { failed = true; return '超出本地演练范围' }
  })
  ctx.on('tools/result', (exec, result) => {
    if (!pending || pending !== exec.token) { failed = true; return }
    if (missing()) {
      if (!result.isError || result.error?.info?.code !== 'FS_NOT_FOUND') failed = true
    } else policy.result(exec, result)
    pending = undefined
    issued = false
    index++
  })
  return { complete() {
    assert.ok(finished && !failed && !pending && index === calls.length)
    if (id === 'report') policy.complete()
    checkWorkspace(folder, id === 'report' ? final : undefined)
  } }
}
