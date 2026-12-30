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
  assert.equal(await setup(page).locator('input[type=checkbox]').count(), 0)
  assert.equal(await board(page).count(), 0)
}

async function authorize(page, materials = '') {
  const form = setup(page)
  if (materials) await form.locator('textarea').fill(materials)
  await button(form, '启用本会话示教').click()
  await page.locator('.tp-class').getByText(/已连接|等待会话激活/).first().waitFor()
  assert.equal(await page.locator('.tp-history button').count(), 0)
}

async function revoke(page) {
  await button(page, '撤销授权').click()
  await setup(page).waitFor()
  assert.equal(await board(page).count(), 0)
}

async function reopen(page) {
  await button(page, '收起右侧边栏').click()
  await button(page, '撤销授权').waitFor({ state: 'detached' })
  // In the no-message run, outlast the reader lease before reattaching.
  if (mode === 'offline') await new Promise(resolve => setTimeout(resolve, 6500))
  await dock(page).click()
  await button(page, '撤销授权').waitFor()
  assert.equal(await setup(page).count(), 0)
}

// Only retain numeric progress and layout. Never capture RPC payloads, the
// native conversation, or prompt/definition text for diagnostics.
async function progress(page) {
  return board(page).evaluate(el => ({ revision: Number(el.dataset.revision), position: el.dataset.position,
    backlog: Number(el.dataset.backlog), fixed: el.dataset.fixed === 'true' }))
}
async function followRound(page, text, i) {
  const previous = await board(page).count() ? await progress(page) : { revision: -1 }
  assert.ok(!previous.fixed)
  await send(page, text)
  try {
    await page.locator('.tp-history').getByText('轮次结束', { exact: true }).nth(i).waitFor({ timeout: 60000 })
    await page.locator('.tp-board[data-backlog="0"]').waitFor()
    const current = await progress(page)
    assert.ok(!current.fixed && current.revision > previous.revision && current.position !== previous.position && !current.backlog)
  } catch (error) {
    const current = await progress(page).catch(() => null)
    console.log(!current ? '未接收可用快照，请检查连接或验包' : current.fixed ? '意外进入回放' :
      current.revision === previous.revision ? '无新修订或未送达，需离线核对宿主' : current.backlog ? '已接收，尚未播完' : '已接收，未见正常结束', previous, current)
    throw error
  }
}

async function geometry(page) {
  return page.locator('.tp-scene').evaluate(async el => {
    await document.fonts.ready
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    const root = el.getBoundingClientRect()
    return [...el.querySelectorAll('.tp-node,.tp-wires > g > circle')].map(node => {
      const r = node.getBoundingClientRect()
      return [r.x - root.x, r.y - root.y, r.width, r.height]
    })
  })
}
async function stable(page, baseline) {
  const actual = await geometry(page)
  assert.equal(actual.length, 13) // five chambers, two ports per wire
  assert.equal(baseline.length, actual.length)
  assert.ok(actual.every((r, i) => r.every((v, j) => Math.abs(v - baseline[i][j]) <= 1)), '相同尺寸下节点或端口移动')
}

async function dimensions(page, expected = [], inspectSize) {
  const panel = page.locator('.tp-class')
  for (const [width, height, target] of [[1920,1080,980], [1280,720,610], [1280,720,370]]) {
    await page.setViewportSize({ width, height })
    await button(page, '撤销授权').waitFor()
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
      await readable(excerpts.last())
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
  let layout, expandedLayout
  for (const [i, [text, value]] of rounds.entries()) {
    step(`自动跟随 ${i + 1}：原生发送和完成`)
    await followRound(page, text, i)
    assert.equal(await history.locator('[data-mark=request]').count(), 0)
    assert.equal(await page.locator('.tp-scene .tp-invoke,.tp-scene .tp-result,.tp-paper').count(), 0)
    assert.ok((await user.textContent()).includes(i === 0 ? `${n} 米` : i === 1 ? `${m} 个试件` : '上一题'))
    const excerpt = await answer.textContent()
    console.log('回答长度、含预期数值、公开回答条数', excerpt.length, excerpt.includes(String(value)), await history.getByText('公开回答').count())
    assert.ok(excerpt.trim() && await history.getByText('公开回答').count() === i + 1)
    const prompt = await user.textContent()
    seen.push(prompt)
    if (!i) {
      layout = await geometry(page)
      await page.locator('.tp-request-card').click()
      expandedLayout = await geometry(page)
    } else await stable(page, expandedLayout)
    await parts.waitFor()
    // After the first question no interaction is needed to select a new request.
    assert.deepEqual(await parts.locator('.tp-part .tp-quote').allTextContents(), seen)
    if (i) await button(page, '与上次对比').click()
    assert.deepEqual(await parts.locator('[data-change=新增] .tp-quote').allTextContents(), i ? seen.slice(-2) : [])
    assert.ok(!(await board(page).textContent()).includes('sample.csv'))
    if (!i) {
      const system = parts.locator('.tp-part[data-role=system]').first()
      await system.locator('summary').click()
      await system.locator('.tp-body .tp-quote').filter({ hasNotText: /读取中/ }).waitFor()
      await system.getByRole('searchbox').fill('test')
      await system.getByRole('searchbox').clear()
      await system.locator('summary').click()
      await parts.locator('.tp-tools > summary').click()
      const definition = parts.locator('.tp-part[data-role=definition]').first()
      await definition.locator('summary').click()
      await definition.locator('.tp-body .tp-quote').filter({ hasNotText: /读取中/ }).waitFor()
      await button(page, '放大正文').click()
      await stable(page, expandedLayout)
      await board(page).press('e')
      await stable(page, layout)
      await board(page).press('e')
    } else if (i === 1) {
      assert.ok(prompt.includes('32.6 MPa') && prompt.includes('12.4%') && !prompt.includes('sample.csv'))
      await user.click()
      await page.locator('.tp-evidence .tp-body .tp-quote').filter({ hasText: '32.6 MPa' }).waitFor()
      assert.equal(await answer.count(), 1)
      await button(page, '收起模型上下文').click()
      await stable(page, layout)
      await page.locator('.tp-request-card').click()
    }
    assert.equal((await progress(page)).fixed, false)
    seen.push(excerpt)
  }
  console.log('通过：连续三轮自动跟随，未追至实时')
  step('独立回放：定位过去输入、单步、重播、追至实时')
  await replay(page, seen)
  step('重开不补播、原生取消')
  await reopen(page)
  await history.getByText('轮次结束', { exact: true }).nth(2).waitFor()
  assert.equal((await progress(page)).backlog, 0)
  await send(page, '不要使用工具。请简要说明三点桥面养护常识。')
  await button(page, '停止生成').click()
  await history.locator('[data-mark=cancel]').waitFor({ timeout: 15000 })
  assert.equal(await history.locator('[data-mark=ok]').count(), 0)
  await revoke(page)
  console.log('通过：原生取消，右栏无成功残留')
}

async function replay(page, seen) {
  const panel = board(page), latest = await progress(page)
  await button(panel, '暂停').click()
  await panel.locator('.tp-history button').filter({ hasText: '组装请求 2' }).click()
  assert.ok((await progress(page)).fixed)
  assert.equal(await panel.locator('.tp-scene [data-role=model] .tp-peek').count(), 0)
  assert.deepEqual(await panel.locator('.tp-part .tp-quote').allTextContents(), seen.slice(0, 3))
  await panel.press('r')
  await button(page, '全屏').click()
  await page.locator('.tp-class[data-large=true]').waitFor()
  await button(page, '退出全屏').click()
  await page.locator('.tp-class[data-large=false]').waitFor()
  assert.equal((await progress(page)).position, 'R2')
  await panel.press('ArrowLeft')
  assert.notEqual((await progress(page)).position, 'R2')
  await panel.press('ArrowRight')
  assert.equal((await progress(page)).position, 'R2')
  await panel.press('ArrowRight')
  assert.ok((await progress(page)).fixed)
  await panel.press('Escape')
  await dimensions(page, seen.slice(2, 4))
  await panel.press('l')
  assert.deepEqual(await progress(page), latest)
  assert.equal(await panel.locator('.tp-scene [data-role=model] .tp-peek').textContent(), seen.at(-1))
}

async function resumedQuestions(page, step) {
  const panel = board(page), history = panel.locator('.tp-history'), card = panel.locator('.tp-request-card')
  const parts = panel.locator('.tp-parts'), additions = parts.locator('[data-change=新增]')
  const answer = panel.locator('[data-role=model] .tp-peek')
  const ask = async (text, index = 0) => {
    await followRound(page, text, index)
    assert.equal(await history.locator('[data-mark=request]').count(), 0)
    assert.equal((await panel.locator('[data-role=user] .tp-peek').textContent()).trim(), text)
    const reply = await answer.textContent()
    assert.ok(reply.trim())
    return reply
  }
  step('已有一轮历史，折叠重开免重复启用')
  const seed = '不使用工具，算出 91 加 6，仅答数字。'
  await ask(seed)
  const latestSeed = await progress(page)
  await button(panel, '暂停').click()
  await reopen(page)
  await history.getByText('轮次结束', { exact: true }).waitFor()
  assert.deepEqual(await progress(page), latestSeed)
  await revoke(page)
  await authorize(page)
  step('新授权不补交接；首份输入允许包含真实历史，不报新增')
  const first = `不使用工具。${randomInt(11, 40)} 米加 7 米是多少米？仅答数值和单位。`
  const prior = await ask(first)
  await card.click()
  await parts.waitFor()
  const firstPartial = (await parts.innerText()).includes('未关联')
  assert.deepEqual(await parts.locator('.tp-quote').allTextContents(), [first])
  assert.equal(await additions.count(), 0)
  assert.equal(await panel.locator('.tp-counts').count(), 0)
  await capture(page, 'resume-first')
  assert.ok(await button(panel, '与上次对比').isDisabled())
  step('核实局部对照仅有上次回答和新问题')
  const second = '按刚才的长度，往返多少米？不使用工具，仅答数值和单位。'
  const latest = await ask(second, 1)
  await card.locator('.tp-counts').waitFor()
  await capture(page, 'resume-latest')
  await button(panel, '与上次对比').click()
  await additions.first().waitFor()
  assert.equal(await panel.getAttribute('data-fixed'), 'false')
  assert.equal(await answer.textContent(), latest)
  assert.deepEqual(await parts.locator('.tp-quote').allTextContents(), [first, prior, second])
  assert.deepEqual(await additions.locator('.tp-quote').allTextContents(), [prior, second])
  assert.equal(await parts.locator('.tp-part:not([data-change=""])').count(), 2)
  assert.ok(firstPartial || (await parts.innerText()).includes('未关联'), '两次均完整，缺少局部对照样本')
  for (const row of [card, panel.locator('.tp-evidence')]) {
    const summary = await row.locator('.tp-counts').innerText()
    assert.ok(summary.includes('局部') && summary.includes('2') && !/沿用|移除|变化/.test(summary))
  }
  step('三档栏宽：逐项核对新增摘录，必要时只滚动模型上下文')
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
  step('跳转前次组装与交接、返回实时、撤权清空')
  await button(panel, '上次 · 请求 1').click()
  assert.ok((await progress(page)).fixed)
  assert.equal(await answer.count(), 0)
  assert.deepEqual(await parts.locator('.tp-quote').allTextContents(), [first])
  await button(panel, '返回实时').click()
  await button(panel, '与上次对比').click()
  await additions.first().locator('summary').click()
  await additions.first().getByRole('button', { name: /定位交接/ }).click()
  await panel.locator('.tp-evidence .tp-body .tp-quote').filter({ hasText: prior }).waitFor()
  await button(panel, '返回实时').click()
  assert.equal(await answer.textContent(), latest)
  await revoke(page)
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
    const result = board(page).locator('.tp-result')
    assert.ok((await result.innerText()).includes(outcome))
    if (i) assert.ok(!(await space.innerText()).includes(sample))
    assert.ok((await page.locator('[data-role=model] .tp-peek').textContent()).trim())
    const baseline = await geometry(page)
    await capture(page, i ? 'missing-answer' : 'reading-answer')
    await history.locator('[data-mark=request]').nth(i).click()
    assert.equal(await result.count(), 0)
    assert.equal(await space.locator('.tp-paper').count(), 0)
    await stable(page, baseline)
    await capture(page, i ? 'missing-request' : 'reading-request')
    await button(page, '下一条').click()
    await result.waitFor()
    await stable(page, baseline)
    await capture(page, i ? 'missing-result' : 'reading-result')
    await result.click()
    await page.locator('.tp-evidence').getByText(outcome, { exact: false }).first().waitFor()
    await capture(page, i ? 'missing-detail' : 'reading-detail')
    await button(page, '返回实时').click()
    await page.locator('.tp-request-card').click()
    await page.locator('.tp-part').filter({ hasText: '工具返回' }).filter({ hasText: outcome }).first().waitFor()
    await button(page, '收起模型上下文').click()
    console.log('本次返回已在下一请求核实；未观察到人工审批等待')
  }
  await revoke(page)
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
      await revoke(page)
      return
    }
    step('输入区重复打开、引导卡复用')
    await open(page)
    await open(page)
    await button(page, '新标签页').click()
    await page.locator('.tp-guide').click()
    await setup(page).waitFor()
    assert.equal(await page.locator('.tp-class').count(), 1)
    step('一键启用、第二窗口争用')
    await authorize(page)
    const second = await context.newPage()
    await second.goto(origin, { waitUntil: 'domcontentloaded' })
    await open(second)
    await button(second, '启用本会话示教').click()
    await setup(second).getByText('已占用').waitFor()
    await page.bringToFront()
    await revoke(page)
    step('释放后取得授权、停止、清屏')
    await second.bringToFront()
    await authorize(second)
    await revoke(second)
    await second.close()
    step('折叠重开免重复启用')
    await authorize(page)
    await reopen(page)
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
    assert.equal(await board(page).count(), 0)
    await button(page, '启用本会话示教').click()
    const busy = setup(page).getByText('已占用')
    await button(page, '撤销授权').or(busy).first().waitFor()
    if (await busy.isVisible()) {
      assert.equal(await board(page).count(), 0)
      console.log('重连未自动恢复，旧许可仍占用；重新启用待复核')
      return
    }
    await revoke(page)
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
