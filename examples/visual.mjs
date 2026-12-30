// Only the isolated Desktop host may execute these two bounded local scenarios.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { visit, resizeSidebar } from './verify-browser.mjs'
import { localRoute } from './local-file-case.mjs'
import { report, final } from './workspace-case.mjs'
import { scenes, fromTrace } from './visual/scenes.mjs'
import { writeGallery } from './visual/gallery.mjs'

const { values } = parseArgs({ options: {
  scene: { type: 'string' }, size: { type: 'string' }, ratio: { type: 'string' },
  full: { type: 'boolean' }, baseline: { type: 'string' }, help: { type: 'boolean' },
  trace: { type: 'string' },
} })
if (values.help) {
  console.log('node examples/visual.mjs [--full] [--scene report|recover] [--size 1080|1440|2160] [--ratio 30|50|70] [--baseline 旧批次目录] [--trace report.json]')
  process.exit(0)
}
function choose(value, allowed, standard) {
  if (value === undefined) return values.full ? allowed : standard
  const item = allowed.find(v => String(v) === value)
  assert.ok(item, `可选：${allowed.join(' / ')}`)
  return [item]
}
let trace
if (values.trace !== undefined) {
  assert.ok(!values.scene || values.scene === 'report')
  const stat = statSync(values.trace)
  assert.ok(stat.isFile() && stat.size < 4096)
  const { version, scene, steps, answer } = JSON.parse(readFileSync(values.trace, 'utf8'))
  trace = { version, scene, steps, answer }
  fromTrace(trace)
}
const ids = trace ? ['report'] : choose(values.scene, Object.keys(scenes), Object.keys(scenes))
const heights = choose(values.size, [1080, 1440, 2160], [1080])
const ratios = choose(values.ratio, [30, 50, 70], [50])
const root = resolve('artifacts/visual')
mkdirSync(root, { recursive: true })
const dir = mkdtempSync(join(root, 'run-'))
mkdirSync(join(dir, 'frames'))
console.log('本批演练：', dir)
const manifest = { createdAt: new Date().toISOString(), source: trace ? 'normalized-trace' : 'scripted-local', frames: [] }

async function exercise({ page, step, send, waitForRound }, scene, height, ratio) {
  const { title, prompt, calls } = trace ? fromTrace(trace) : scenes[scene]
  const width = height * 16 / 9
  const area = page.locator('.tp-class'), panel = area.locator('.tp-board')
  const history = panel.locator('.tp-history')
  const start = performance.now()
  const frame = async (key, label, moving = false) => {
    await page.mouse.move(1, 1)
    const metrics = await area.evaluate(async (el, moving) => {
      await document.fonts.ready
      if (!moving) await Promise.allSettled(el.getAnimations({ subtree: true })
        .filter(a => a.effect.getComputedTiming().endTime < 2000).map(a => a.finished))
      const box = el.getBoundingClientRect()
      return { actualWidth: Math.round(box.width), actualHeight: Math.round(box.height),
        overflow: Math.max(0, el.scrollWidth - el.clientWidth) }
    }, moving)
    assert.ok(!/https?:|[a-z]:\\|@|\bsk-|api[_-]?key/i.test(await area.innerText()), '示教区出现非演练内容')
    const image = `frames/${scene}-${height}-${ratio}-${key}.png`
    const elapsedMs = Math.round(performance.now() - start)
    const png = await area.screenshot({ type: 'png', scale: 'css', animations: 'allow' })
    writeFileSync(join(dir, image), png, { flag: 'wx' })
    manifest.frames.push({ scene, title, key, label, width, height, ratio, ...metrics, image, elapsedMs, moving })
  }
  step(`${title} · ${width}×${height} · ${ratio}%`)
  await resizeSidebar(page, width, height, Math.round(width * ratio / 100))
  await frame('idle', '启用示教，等待提问')
  await send(page, prompt, localRoute.model)
  const requests = history.locator('[data-mark=request]')
  step('实时跟随工具调用')
  await requests.first().waitFor()
  await frame('follow', '实时跟随 · 首次工具交接', true)
  await frame('transition', '实时跟随 · 交接连续帧', true)
  await frame('transition-end', '实时跟随 · 交接连续帧', true)
  await requests.nth(2).waitFor()
  await frame('working', '实时跟随 · 多次调用', true)
  await waitForRound(page, history.getByText('轮次结束', { exact: true }), 45000)
  assert.equal(await requests.count(), calls.length)
  await frame('answer', '完成任务，查看回答')
  step('暂停并回看首次交接')
  await requests.first().click()
  await panel.locator('.tp-resource[data-state=pending]').first().waitFor()
  await frame('request', '回看 · 首次请求，结果尚未返回')
  // History only contains events through the pinned cursor.
  await panel.press('l')
  const failed = scene === 'recover'
  await history.locator(failed ? '[data-mark=fail]' : '[data-mark=ok]').first().click()
  await frame('result', failed ? '回看 · 汇总表读取失败' : '回看 · 搜索命中两组记录')
  await panel.press('l')
  await area.locator('.tp-board[data-fixed=false][data-backlog="0"]').waitFor()
  step('核查文件和上下文')
  const file = failed ? panel.locator('.tp-resource[data-op=read][data-state=ok]').first()
    : panel.locator('.tp-resource').filter({ has: page.getByText(report, { exact: true }) })
  await file.click()
  const detail = panel.locator('.tp-resource-detail')
  await detail.locator('.tp-quote').filter({ hasText: failed ? '抗压强度' : final }).first().waitFor()
  await frame('evidence', failed ? '复核原始记录' : '核对报告读回内容')
  if (!failed) {
    await detail.locator('summary').filter({ hasText: /修改.*成功/ }).click()
    await frame('change', '查看修订前后差异')
  }
  await panel.press('Escape')
  await panel.locator('.tp-request-card').click()
  await panel.locator('.tp-parts').first().waitFor()
  await frame('context', '展开最后一次模型输入')
  await panel.getByRole('button', { name: '与上次对比', exact: true }).click()
  await frame('compare', '对比前后两次输入')
}

for (const scene of ids) for (const height of heights) for (const ratio of ratios) {
  await visit({ mode: scene, trace, exercise: session => exercise(session, scene, height, ratio) })
  // Keep only completed sessions browsable if a later viewport fails.
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2))
  writeGallery(dir, manifest, values.baseline && resolve(values.baseline))
}
console.log(`${manifest.frames.length} 帧：`, join(dir, 'index.html'))
