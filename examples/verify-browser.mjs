// Operator-side Windows Web acceptance. Never export login state or record a trace.
import assert from 'node:assert/strict'
import { randomInt } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { launch } from './verify-web.mjs'
import { model, sample } from './browser-profile.mjs'

function chromiumDriver() {
  for (const base of [import.meta.url, join(process.env.APPDATA, 'npm/node_modules/@playwright/cli/package.json')]) {
    try { return createRequire(base)('playwright').chromium } catch (error) {
      if (error.code !== 'MODULE_NOT_FOUND') throw Error('Playwright 无法加载')
    }
  }
  throw Error('需要本机已有的 Playwright 或全局 @playwright/cli')
}

const button = (page, name) => page.getByRole('button', { name, exact: true })
const dock = page => page.locator('.tp-entry button:not(.tp-guide)')
const setup = page => page.locator('.tp-setup')
const board = page => page.locator('.tp-board')
// Only the visible teaching board, never the host conversation, address bar or setup form.
async function capture(page, name) {
  if (!shots) return
  const panel = board(page)
  await page.mouse.move(1, 1)
  await panel.evaluate(async el => {
    await document.fonts.ready
    await Promise.allSettled(el.getAnimations({ subtree: true }).filter(a =>
      a.effect.getComputedTiming().endTime < 2000).map(a => a.finished))
  })
  assert.ok(!/https?:|[a-z]:\\|sample\.csv|@|\bsk-|api[_-]?key/i.test(await panel.innerText()))
  const png = await panel.screenshot({ type: 'png', scale: 'css' })
  writeFileSync(join(shots, `${name}.png`), png, { flag: 'wx' })
  console.log('示教区截图：', name)
}

// A match in the DOM can still be behind the excerpt mask or outside its own pane.
async function readable(items) {
  const checks = await items.evaluateAll(nodes => nodes.map(el => {
    const box = el.getBoundingClientRect(), pane = el.closest('.tp-scroll,.tp-evidence').getBoundingClientRect()
    return box.width > 0 && box.height > 0 && box.top >= pane.top - 1 && box.bottom <= pane.bottom + 1 &&
      box.left >= pane.left - 1 && box.right <= pane.right + 1 && el.scrollHeight <= el.clientHeight + 1 &&
      el.scrollWidth <= el.clientWidth + 1 && !el.classList.contains('tp-after')
  }))
  assert.ok(checks.length && checks.every(Boolean), '摘录或角色被裁切')
}

async function open(page) {
  await dock(page).click()
  await setup(page).waitFor()
  assert.equal(await page.locator('.tp-class').count(), 1)
  assert.equal(await setup(page).locator('input:checked').count(), 0)
}

async function authorize(page, materials = '') {
  const form = setup(page)
  await form.getByLabel('提问与公开回答').check()
  await form.getByLabel('请求组成与变化').check()
  if (materials) await form.locator('textarea').fill(materials)
  const start = button(form, '授权本次示教内容')
  assert.ok(await start.isDisabled())
  await form.getByLabel(/确认这是专用教学会话/).check()
  await start.click()
  await page.locator('.tp-class').getByText(/已连接|等待会话激活/).first().waitFor()
  assert.equal(await page.locator('.tp-history button').count(), 0)
}

async function dimensions(page, expected = [], inspectSize) {
  const panel = page.locator('.tp-class')
  for (const [width, height, target] of [[1920,1080,980], [1280,720,610], [1280,720,370]]) {
    await page.setViewportSize({ width, height })
    await button(page, '停止并清空').waitFor()
    await panel.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    const box = await panel.boundingBox()
    const handle = await panel.evaluate(el => {
      const { x, y, height } = el.getBoundingClientRect()
      for (let i = 0; i < 16; i++) {
        const at = document.elementFromPoint(x - i, y + height / 2)
        if (at && /^(col|ew)-resize$/.test(getComputedStyle(at).cursor)) return { x: x - i, y: y + height / 2 }
      }
    })
    assert.ok(handle)
    await page.mouse.move(handle.x, handle.y)
    await page.mouse.down()
    await page.mouse.move(handle.x + box.width - target, handle.y, { steps: 10 })
    await page.mouse.up()
    const size = await panel.evaluate(el => [el.clientWidth, el.scrollWidth, el.querySelectorAll('.tp-peek').length])
    console.log(`${width}×${height}：栏宽、内容宽、角色摘录数`, ...size)
    assert.ok(Math.abs(size[0] - target) < 60 && size[1] <= size[0] + 1)
    if (inspectSize) await inspectSize(size[0])
    if (expected.length) {
      const excerpts = panel.locator('.tp-peek .tp-excerpt')
      assert.deepEqual(await excerpts.allTextContents(), expected)
      await page.waitForFunction(() => [...document.querySelectorAll('.tp-peek .tp-excerpt')].every(el => {
        const box = el.getBoundingClientRect(), view = el.closest('.tp-scroll').getBoundingClientRect()
        return box.width > 0 && box.height > 0 && box.top >= view.top && box.bottom <= view.bottom &&
          el.classList.contains('tp-after') === (el.scrollHeight - el.clientHeight > 1)
      }), undefined, { timeout: 3000 })
      await capture(page, `question-${size[0]}`)
      await readable(excerpts)
    }
  }
}

async function send(page, text) {
  await page.getByText(model, { exact: true }).first().waitFor()
  await page.locator('[contenteditable=true][role=textbox]').fill(text)
  await button(page, '发送消息').click()
}

async function questions(page, step) {
  const n = randomInt(11, 41), m = randomInt(42, 80)
  const rounds = [
    [`仅答数值和单位，不使用工具。${n} 米加 7 米是多少米？`, n + 7],
    [`不使用工具。虚构路径 C:\\Demo\\sample.csv 的数据为 32.6 MPa、12.4%。另有 ${m} 个试件，每组 2 个，分成多少组？允许半组。仅答组数。`, m / 2],
    ['不使用工具。将上一题的组数翻倍，仅回答数字。', m],
  ]
  const history = page.locator('.tp-history'), user = page.locator('[data-role=user] .tp-peek')
  const answer = page.locator('[data-role=model] .tp-peek'), parts = page.locator('.tp-parts')
  const seen = []
  for (const [i, [text, value]] of rounds.entries()) {
    step(`真实问答 ${i + 1}：原生发送和完成`)
    await send(page, text)
    if (i === 1) {
      await page.getByRole('button', { name: /返回最新.*\+/ }).waitFor({ timeout: 30000 })
      assert.deepEqual(await parts.locator('.tp-quote').allTextContents(), seen.slice(0, 1))
      await button(page, '全屏').click()
      await button(page, '退出全屏').click()
      assert.equal(await board(page).getAttribute('data-fixed'), 'true')
      await page.getByRole('button', { name: /返回最新/ }).click()
    }
    await history.getByText('轮次结束', { exact: true }).nth(i).waitFor({ timeout: 60000 })
    step(`真实问答 ${i + 1}：角色摘录、请求引用和固定`)
    assert.equal(await history.locator('[data-mark=request]').count(), 0)
    assert.ok((await user.textContent()).includes(i === 0 ? `${n} 米` : i === 1 ? `${m} 个试件` : '上一题'))
    const excerpt = await answer.textContent()
    console.log('回答长度、含预期数值、公开回答条数', excerpt.length, excerpt.includes(String(value)), await history.getByText('公开回答').count())
    assert.ok(excerpt.trim() && await history.getByText('公开回答').count() === i + 1)
    const prompt = await user.textContent()
    seen.push(prompt)
    if (i === 1) {
      const visible = await user.textContent()
      assert.ok(visible.includes('32.6 MPa') && visible.includes('12.4%') && !visible.includes('sample.csv'))
      await dimensions(page, [prompt, excerpt])
      await user.click()
      assert.equal(await page.locator('.tp-evidence .tp-quote').textContent(), prompt)
      await capture(page, 'question-expanded')
      assert.equal(await answer.count(), 0) // Fixed at the question, before the reply.
      await readable(page.locator('.tp-evidence .tp-quote'))
      await button(page, '返回最新').click()
      await page.setViewportSize({ width: 1920, height: 1080 })
    }
    await page.locator('.tp-request-card').click()
    await parts.waitFor()
    assert.equal(await board(page).getAttribute('data-fixed'), 'true')
    const refs = await parts.locator('.tp-part .tp-quote').count()
    const changes = await parts.locator('[data-change=新增]').count()
    console.log('问答引用、已标新增、沿用、局部标识', refs, changes, await parts.locator('[data-change=沿用]').count(), (await parts.innerText()).includes('局部'))
    assert.deepEqual(await parts.locator('.tp-part .tp-quote').allTextContents(), seen)
    assert.deepEqual(await parts.locator('[data-change=新增] .tp-quote').allTextContents(), i ? seen.slice(-2) : [])
    assert.equal(changes, i ? 2 : 0)
    assert.ok(!(await board(page).textContent()).includes('sample.csv'))
    if (i === 1) {
      await button(page, '全屏').click()
      await page.locator('.tp-class[data-large=true]').waitFor()
      await capture(page, 'comparison-open')
      const roles = page.locator('.tp-scene .tp-node')
      assert.equal(await roles.count(), 5)
      await readable(roles)
      const additions = parts.locator('[data-change=新增] .tp-quote')
      await readable(additions)
      const group = parts.locator('details').filter({ hasText: '工具定义' }).last()
      if (await group.count()) {
        await group.locator('summary').click()
        await additions.first().evaluate(el => {
          const pane = el.closest('.tp-evidence')
          pane.scrollTop += el.getBoundingClientRect().top - pane.getBoundingClientRect().top - 120
        })
      }
      await capture(page, 'comparison-detail')
      await readable(roles)
      await readable(additions)
      await button(page, '退出全屏').click()
    }
    seen.push(excerpt)
    if (!i) continue // Keep the first request pinned through the next turn.
    await button(page, '返回最新').click()
    await answer.waitFor()
  }
  step('已有问答折叠清空')
  await answer.click()
  await page.locator('.tp-evidence .tp-quote').waitFor()
  await button(page, '收起右侧边栏').click()
  await open(page)
  assert.equal(await page.locator('.tp-fragment,.tp-evidence').count(), 0)
  console.log('通过：换题、续问、固定展开和折叠清空')
  step('重新授权不补历史、原生取消')
  await authorize(page)
  await send(page, '不要使用工具。请简要说明三点桥面养护常识。')
  await history.getByText('轮次开始').waitFor()
  await button(page, '停止生成').click()
  await history.locator('[data-mark=cancel]').waitFor({ timeout: 15000 })
  assert.equal(await history.locator('[data-mark=ok]').count(), 0)
  await button(page, '停止并清空').click()
  await setup(page).waitFor()
  console.log('通过：原生取消，右栏无成功残留')
}

async function resumedQuestions(page, step) {
  const panel = board(page), history = panel.locator('.tp-history'), card = panel.locator('.tp-request-card')
  const parts = panel.locator('.tp-parts'), additions = parts.locator('[data-change=新增]')
  const answer = panel.locator('[data-role=model] .tp-peek')
  const ask = async (text, index = 0) => {
    await send(page, text)
    await history.getByText('轮次结束', { exact: true }).nth(index).waitFor({ timeout: 60000 })
    assert.equal(await history.locator('[data-mark=request]').count(), 0)
    assert.equal((await panel.locator('[data-role=user] .tp-peek').textContent()).trim(), text)
    const reply = await answer.textContent()
    assert.ok(reply.trim())
    return reply
  }
  step('建立一轮虚构历史，折叠后重新授权')
  const seed = '不使用工具，算出 91 加 6，仅答数字。'
  await ask(seed)
  await button(page, '收起右侧边栏').click()
  await open(page)
  await authorize(page)
  step('新授权首次组装，无旧题正文和新增标记')
  const first = `不使用工具。${randomInt(11, 40)} 米加 7 米是多少米？仅答数值和单位。`
  const prior = await ask(first)
  await card.click()
  await parts.waitFor()
  const firstPartial = (await parts.innerText()).includes('未关联')
  assert.deepEqual(await parts.locator('.tp-quote').allTextContents(), [first])
  assert.equal(await additions.count(), 0)
  assert.equal(await panel.locator('.tp-counts').count(), 0)
  await capture(page, 'resume-first')
  await button(page, '返回最新').click()
  step('核实局部对照仅有上次回答和新问题')
  const second = '按刚才的长度，往返多少米？不使用工具，仅答数值和单位。'
  const latest = await ask(second, 1)
  assert.ok(!(await panel.innerText()).includes(seed))
  await card.locator('.tp-counts').waitFor()
  await capture(page, 'resume-latest')
  await card.click()
  await additions.first().waitFor()
  assert.equal(await panel.getAttribute('data-fixed'), 'true')
  assert.equal(await answer.count(), 0)
  assert.deepEqual(await parts.locator('.tp-quote').allTextContents(), [first, prior, second])
  assert.deepEqual(await additions.locator('.tp-quote').allTextContents(), [prior, second])
  assert.equal(await parts.locator('.tp-part:not([data-change=""])').count(), 2)
  assert.ok(firstPartial || (await parts.innerText()).includes('未关联'), '两次均完整，缺少局部对照样本')
  for (const row of [card, panel.locator('.tp-evidence')]) {
    const summary = await row.locator('.tp-counts').innerText()
    assert.ok(summary.includes('局部') && summary.includes('2') && !/沿用|移除|变化/.test(summary))
  }
  step('三档栏宽：逐项核对新增摘录，必要时只滚动依据')
  await dimensions(page, [], async width => {
    const quotes = additions.locator('.tp-quote')
    for (let i = 0; i < 2; i++) {
      const quote = quotes.nth(i)
      const moved = await quote.evaluate(el => {
        const pane = el.closest('.tp-evidence'), box = pane.getBoundingClientRect(), r = el.getBoundingClientRect()
        if (r.top >= box.top + 10 && r.bottom <= box.bottom - 12) return false
        pane.scrollTop += el.closest('.tp-part').getBoundingClientRect().top - box.top - 14
        return true
      })
      if (!i || moved) await capture(page, `resume-${width}-${i + 1}`)
      await readable(quote)
    }
  })
  step('跳转前次组装与交接、返回最新、撤权清空')
  await button(panel, '对照请求 1').click()
  assert.deepEqual(await parts.locator('.tp-quote').allTextContents(), [first])
  await button(page, '返回最新').click()
  await card.click()
  await additions.first().getByRole('button').click()
  assert.equal(await panel.locator('.tp-evidence .tp-quote').textContent(), prior)
  await button(page, '返回最新').click()
  assert.equal(await answer.textContent(), latest)
  await button(page, '停止并清空').click()
  await setup(page).waitFor()
  assert.equal(await panel.count(), 0)
  console.log('通过：重新授权首个请求无标记，下一请求仅核实两条新增，已清屏')
}

async function materials(page, step) {
  const history = page.locator('.tp-history'), space = page.locator('.tp-node[data-role=space]')
  for (const [i, file] of ['test-beam.txt', 'missing-beam.txt'].entries()) {
    step(i ? '缺文件对照' : '读取登记材料')
    await send(page, `仅调用一次 read 工具，file_path 使用相对文件名 ${file}，offset 为 2，limit 为 1。不要使用其他工具，不要重试。成功时用一句话概括读数，失败时只说文件未找到。`)
    await history.locator('[data-mark=request]').nth(i).waitFor({ timeout: 45000 })
    const completed = history.getByText('轮次结束', { exact: true }).nth(i)
    const approval = page.getByRole('button', { name: /^(允许一次|批准一次|仅本次允许|仅本次批准)$/ })
    await completed.or(approval).first().waitFor({ timeout: 50000 })
    if (await approval.isVisible()) throw Error('须核对原生审批的范围')
    step('核对工具返回、工作空间、后续请求与公开总结')
    const ok = await history.locator('[data-mark=ok]').count(), failed = await history.locator('[data-mark=fail]').count()
    console.log('成功、失败、组装请求数', ok, failed, await history.locator('[data-mark=stack]').count())
    const alias = i ? '缺失记录' : '实验记录'
    const outcome = i ? '文件未找到' : sample
    assert.equal(ok, 1)
    assert.equal(failed, i)
    assert.ok((await space.innerText()).includes(alias))
    assert.ok((await space.innerText()).includes(outcome))
    if (i) assert.ok(!(await space.innerText()).includes(sample))
    assert.ok((await page.locator('[data-role=model] .tp-peek').textContent()).trim())
    await readable(space.locator('.tp-peek'))
    if (shots) {
      await capture(page, i ? 'missing-answer' : 'reading-answer')
      if (!i) {
        await history.locator('[data-mark=request]').first().click()
        await capture(page, 'reading-request')
        await button(page, '返回最新').click()
      }
      await history.locator(i ? '[data-mark=fail]' : '[data-mark=ok]').click()
      await capture(page, i ? 'missing-result' : 'reading-result')
      await readable(space.locator('.tp-peek'))
      if (!i) await readable(page.locator('.tp-result .tp-excerpt, [data-role=space] .tp-excerpt'))
      await button(page, '展开依据').click()
      await capture(page, i ? 'missing-detail' : 'reading-detail')
      await readable(page.locator('.tp-scene .tp-cap'))
      await button(page, '返回最新').click()
    }
    await page.locator('.tp-request-card').click()
    await page.locator('.tp-part').filter({ hasText: '工具返回' }).filter({ hasText: outcome }).first().waitFor()
    await button(page, '返回最新').click()
    console.log('本次返回已在下一请求核实；未观察到人工审批等待')
  }
  await button(page, '停止并清空').click()
  await setup(page).waitFor()
  assert.equal(await page.locator('.tp-fragment,.tp-evidence').count(), 0)
}

async function run(entry, origin, signal) {
  let browser, page, stage = '启动 Chrome'
  const step = name => { stage = name; console.log('检查：' + name) }
  const close = () => browser?.close().catch(() => {})
  try {
    assert.equal(new URL(entry).origin, origin)
    const { SystemRoot, TEMP, TMP, LOCALAPPDATA, ProgramFiles } = process.env
    browser = await chromiumDriver().launch({ channel: 'chrome', headless: true, chromiumSandbox: true, timeout: 20000, handleSIGINT: false,
      env: { SystemRoot, TEMP, TMP, LOCALAPPDATA, ProgramFiles } })
    signal.throwIfAborted()
    signal.addEventListener('abort', close, { once: true })
    const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1920, height: 1080 },
      acceptDownloads: false, serviceWorkers: 'block' })
    context.setDefaultTimeout(10000)
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    page = await context.newPage()
    step('宿主登录')
    await page.goto(entry, { waitUntil: 'domcontentloaded', timeout: 20000 })
    await page.getByText('预览版说明', { exact: true }).waitFor()
    await button(page, '继续').click()
    if (mode !== 'offline') {
      step(mode === 'preflight' ? '预检模型配置与双材料授权，不发送消息' : '专用会话内容授权')
      await open(page)
      await authorize(page, mode === 'live' && !files ? '' : '实验记录：2\n缺失记录：2')
      if (files) return await materials(page, step)
      if (resume) return await resumedQuestions(page, step)
      if (mode === 'live') return await questions(page, step)
      await button(page, '停止并清空').click()
      await setup(page).waitFor()
      return
    }
    step('输入区重复打开、引导卡复用')
    await open(page)
    await open(page)
    await button(page, '新标签页').click()
    await page.locator('.tp-guide').click()
    await setup(page).waitFor()
    assert.equal(await page.locator('.tp-class').count(), 1)
    step('仅观察状态、第二窗口争用')
    await button(page, '仅观察状态').click()
    await page.locator('.tp-class').getByText(/已连接|等待会话激活/).first().waitFor()
    const second = await context.newPage()
    await second.goto(origin, { waitUntil: 'domcontentloaded' })
    await open(second)
    await button(second, '仅观察状态').click()
    await setup(second).getByText('已占用').waitFor()
    await button(page, '停止并清空').click()
    await setup(page).waitFor()
    step('释放后取得授权、停止、清屏')
    await authorize(second)
    await button(second, '停止并清空').click()
    await setup(second).waitFor()
    await second.close()
    step('折叠、重开、重新授权')
    await authorize(page)
    await button(page, '收起右侧边栏').click()
    await page.locator('.tp-class').waitFor({ state: 'hidden' })
    await open(page)
    await authorize(page)
    step('放大还原与视口尺寸')
    await button(page, '全屏').click()
    await page.locator('.tp-class[data-large=true]').waitFor()
    await button(page, '退出全屏').click()
    await page.locator('.tp-class[data-large=false]').waitFor()
    await dimensions(page)
    step('断连与空白重开')
    await context.setOffline(true)
    await page.locator('.tp-class').getByText('已断开').waitFor({ timeout: 15000 })
    await context.setOffline(false)
    await setup(page).waitFor({ timeout: 15000 })
    await setup(page).getByText('已重连，请重新授权').waitFor()
    await authorize(page)
    await button(page, '停止并清空').click()
    await setup(page).waitFor()
    console.log('通过：浏览器授权与释放，未发送消息')
  } catch (error) {
    if (page && !page.isClosed()) console.log('时间轨类别', await page.locator('.tp-history button').evaluateAll(rows => rows.map(r => r.dataset.mark)).catch(() => []))
    console.error('未通过：', stage, error?.name === 'TimeoutError' ? '超时' : '检查失败',
      error?.stack?.match(/verify-browser\.mjs:\d+:\d+/)?.[0] ?? '')
    throw Error('浏览器检查失败')
  } finally {
    signal.removeEventListener('abort', close)
    await browser?.close()
  }
}

const files = process.argv[2] === '--live-materials'
const resume = process.argv[2] === '--live-resume'
const mode = files || resume || process.argv[2] === '--live' ? 'live' : process.argv[2] === '--preflight' ? 'preflight' : 'offline'
const visual = mode === 'live' && process.argv[3] === '--screenshots'
assert.ok(process.argv.length === (visual ? 4 : mode === 'offline' ? 2 : 3) && !process.env.DEBUG && !process.env.PWDEBUG && !process.env.NODE_DEBUG,
  '请关闭调试输出；用法：node examples/verify-browser.mjs [--preflight | (--live | --live-materials | --live-resume) [--screenshots]]')
if (mode === 'live') assert.ok(process.env.OPENDESIGN_API_KEY?.trim(), '需要已获准的 OPENDESIGN_API_KEY 环境变量')
const shots = visual && mkdtempSync(files ? 'visual-materials-' : 'visual-dialogue-')
if (shots) console.log('本次示教区截图目录：', shots)
await launch({ run, mode })
