import { createHash } from 'node:crypto'

// Best effort on authorized public text only. Run before the display cut, never
// on the request, hidden context or historical messages. Keep replacements local.
const credentials = /((?:api[-_ ]?key|(?:access|refresh|auth)[-_ ]?token|\btoken|password|passwd|secret|authorization|密钥|口令|令牌|密码|验证码|身份证号?)['"`”]?\s*(?:[:：=]|是|为)\s*)(?:(?:bearer|basic)\s+)?(?:"[^"\n]*"|'[^'\n]*'|`[^`\n]*`|“[^”\n]*”|‘[^’\n]*’|[^\s,;，；。！？、）)\]}]+)/giu
const tokens = /\b(?:bearer\s+[\w.+/=-]+|(?:sk|pk|ghp|github_pat|xox[baprs])[-_][\w-]{8,}|eyJ[\w-]+\.[\w-]+\.[\w-]+)\b/giu
const links = /(?:\b(?:https?|ftp|file):\/\/|\bwww\.)[^\s<>"'`，。！？；、（）【】”’]+/giu
const quotedPaths = /(["'`“‘])(?:[a-z]:[\\/]|\\\\|~?\/)[^\n\r"'`”’]+["'`”’]/giu
const paths = /(?:[a-z]:[\\/]|\\\\|~\/|\/(?:home|Users|root|private|tmp|var|mnt|opt|etc)\/)[^\s"'`<>|,;，。！？；、（）”’]*/giu
const email = /[\w.+-]{1,64}@[\w.-]+\.[a-z]{2,}\b/giu
const phones = /(?<![\w.])(?:\+?86[ -]?)?1[3-9]\d[ -]?\d{4}[ -]?\d{4}(?!\w|\.\d)|(?:电话|手机|联系方式)[:： ]*\+?\d[\d -]{6,}\d/gu
// R6: match names, not arbitrary English units or mathematical notation.
const excluded = /(?<![a-z0-9])(?:open[ -]?ai|chat[ -]?gpt|gpt(?:-?\d[\w.-]*)?|anthropic|claude|codex|gemini|google|copilot|cursor|windsurf|open[ -]?code|aider|mistral|llama|grok|xai|meta ai|perplexity|cohere|github copilot|amazon bedrock|microsoft azure)(?![a-z0-9])|谷歌|微软|亚马逊/giu

export function fragment(id, source, text, limited = false) {
  let clean = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b\u202a-\u202e\u2066-\u2069\ufeff]/gu, '')
    .replace(credentials, '$1【已遮盖】').replace(tokens, '【凭据】')
    .replace(links, '【链接】').replace(quotedPaths, '【本地路径】').replace(paths, '【本地路径】')
  if (clean.includes('@')) clean = clean.replace(email, '【联系方式】')
  clean = clean.replace(phones, '【联系方式】').replace(excluded, '【名称】')
  // A whitespace-only excerpt would invalidate the entire client snapshot.
  if (!clean.slice(0, 512).trim()) clean = clean.trimStart()
  if (!clean.trim()) return
  const points = Array.from(clean)
  return { id, source, text: points.slice(0, 512).join(''), partial: limited || clean !== text || points.length > 512 }
}

export function reviewedResult(blocks, grant, range, seq) {
  if (!Array.isArray(blocks) || blocks.length !== 1 || blocks[0]?.type !== 'text') return
  const text = blocks[0].text
  if (typeof text !== 'string' || text.length > 8192) return
  const found = [], seen = new Set()
  for (const line of text.split(/\r?\n/)) {
    const match = /^([1-9]\d{0,5}): (.+)$/u.exec(line)
    if (!match) continue
    const n = Number(match[1]), value = match[2]
    if (!grant.lines.has(n) || n < (range.offset ?? 1) || n >= (range.offset ?? 1) + (range.limit ?? Infinity)) continue
    if (seen.has(n) || createHash('sha256').update(value).digest('hex') !== grant.lines.get(n)) return
    seen.add(n)
    found.push(`${n}: ${value}`)
  }
  // Do not split a line number, or leave an empty prefix at the cut.
  if (found.length) {
    const item = fragment(seq, '材料', found.join('\n'), true)
    item.text = item.text.replace(/\n\d{0,6}:? ?$/u, '')
    return item
  }
}

// Positions describe presence of ONE identified result, not a diff of arbitrary text.
export function added(before, after) {
  if (!before || !after || !before.run || before.run !== after.run ||
      before.turn !== after.turn || before.layer !== after.layer ||
      before.result !== after.result || !Number.isSafeInteger(before.seq) ||
      !Number.isSafeInteger(after.seq) || before.seq >= after.seq ||
      before.present !== false || after.present !== true) return null
  return { layer: after.layer, from: before.seq, to: after.seq, result: after.result }
}

export function evidence(records, actions, gaps) {
  const changes = []
  // One snapshot belongs to exactly one authorization epoch. Compare log membership
  // by source sequence, never the mutable surface at notification time.
  const run = Symbol()
  const positions = new Map(records.map(row => [row.seq, row]))
  for (const action of actions) {
    const request = positions.get(action.request), result = positions.get(action.result)
    if (gaps.length || !request || !(result?.text || result?.fragment?.source === '材料') || action.status !== '成功') continue
    const scope = { run, turn: request.turn, layer: '会话新增', result: result.seq }
    const change = added({ ...scope, seq: request.seq, present: false },
      { ...scope, seq: result.seq, present: true })
    if (change) changes.push(change)
  }
  return { changes, requestInclusion: '未知', coverage: gaps.length ? '有缺口' : '局部' }
}
