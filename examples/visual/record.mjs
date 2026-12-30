// Explicit paid operation, separate from every offline command. No raw streams or screenshots.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { visit } from '../verify-browser.mjs'
import { inputs, report } from '../workspace-case.mjs'
import { fromTrace, recordPrompt, steps as plan } from './scenes.mjs'
import { localRoute } from '../local-file-case.mjs'

const local = process.argv[2] === '--local-check'
assert.deepEqual(process.argv.slice(2), [local ? '--local-check' : '--live-report'], '使用 --local-check；仅在确认外发和费用后指定 --live-report')
const fixture = { version: 1, scene: 'report', steps: [...plan], answer: '34.20 MPa' }
;[fixture.steps[1], fixture.steps[2]] = [fixture.steps[2], fixture.steps[1]]
let trace
await visit({ mode: local ? 'report' : 'workspace', trace: local ? fixture : undefined, async exercise({ page, send, step, waitForRound }) {
  step(local ? '本地模拟 · 逆序读取并核对采集' : '真实模型 · 一次报告任务，可能产生费用')
  const panel = page.locator('.tp-board'), history = panel.locator('.tp-history')
  await send(page, recordPrompt, local ? localRoute.model : undefined)
  await waitForRound(page, history.getByText('轮次结束', { exact: true }), 140000)
  const answer = (await panel.locator('[data-role=model] .tp-peek').innerText()).trim()
  const results = history.locator('[data-mark=ok]')
  assert.equal(await results.count(), 6)
  assert.equal(await history.locator('[data-mark=stack]').count(), 7)
  const steps = []
  // The host policy independently checks arguments, results and on-disk versions.
  // Read only public workspace rows, in reverse because pinning hides future events.
  for (let i = 5; i >= 0; i--) {
    await results.nth(i).click()
    const row = panel.locator('.tp-resource[data-recent=true]:not([data-op=hit])').first()
    const op = await row.getAttribute('data-op')
    const name = await row.locator('.tp-resource-name').textContent()
    const key = op !== 'read' ? op : name === report ? 'verify' :
      name === inputs[0].path ? 'read-a' : name === inputs[1].path ? 'read-b' : null
    steps.unshift(key === 'edit' ? 'revise' : key)
  }
  trace = { version: 1, scene: 'report', steps, answer }
  fromTrace(trace)
} })
assert.ok(trace)
if (local) assert.deepEqual(trace, fixture)
const root = resolve('artifacts/visual')
mkdirSync(root, { recursive: true })
const file = join(mkdtempSync(join(root, local ? 'fixture-' : 'trace-')), 'report.json')
writeFileSync(file, JSON.stringify(trace, null, 2), { flag: 'wx' })
console.log('本地归一化轨迹：', file)
