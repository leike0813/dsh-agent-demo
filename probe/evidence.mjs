import { createHash } from 'node:crypto'

// Only after source and block checks. Never scan a whole request for secrets.
const keyMarker = /-----(BEGIN|END) (?:[A-Z0-9-]+ )?PRIVATE KEY(?: BLOCK)?-----/giu
const credentials = /((?:(?:api|private|access)[-_ ]?key(?:[-_ ]?id)?|token|password|passwd|passphrase|secret|authorization|cookie|密钥|私钥|口令|令牌|密码|验证码|身份证号?)['"`”]?\s*(?:[:：=]|是|为)\s*)(?:(?:bearer|basic)\s+)?(?:"[^"\n]*"|'[^'\n]*'|`[^`\n]*`|“[^”\n]*”|‘[^’\n]*’|[^\s,;，；。！？、）)\]}]+)/giu
const tokens = /\b(?:bearer\s+[\w.+/=-]+|(?:sk|pk|ghp|github_pat|xox[baprs])[-_][\w-]{8,}|eyJ[\w-]+\.[\w-]+\.[\w-]+)\b/giu
const links = /(?:\b(?:https?|ftp|file):\/\/|\bwww\.)[^\s<>"'`，。！？；、（）【】”’]+/giu
const quotedPaths = /["'`“‘](?:[a-z]:[\\/]|\\\\|~[\\/]|\/)[^\n\r"'`”’]+["'`”’]/giu
// JSON.parse removes the surrounding quotes, including for paths with spaces.
const pathValue = /^(?:[a-z]:[\\/]|\\\\|~?\/|\.\.?[\\/])/iu
const paths = /(?:[a-z]:[\\/]|\\\\|~[\\/]|(?<![\w./])\/[^\s/"'`<>|,;，。！？；、（）”’]+\/)[^\s"'`<>|,;，。！？；、（）”’]*(?:[ \t]+[^\s\\"'`<>|,;，。！？；、（）”’]*\\[^\s"'`<>|,;，。！？；、（）”’]*)*/giu
const email = /[\w.+-]{1,64}@[\w.-]+\.[a-z]{2,}\b/giu
const phones = /(?<![a-z0-9.])(?:\+?86[ -]?)?1[3-9]\d[ -]?\d{4}[ -]?\d{4}(?![a-z0-9]|\.\d)|(?:电话|手机|联系方式)[:： ]*\+?\d[\d -]{6,}\d/giu
// R6: match names, not arbitrary English units or mathematical notation.
const excluded = /(?<![a-z0-9])(?:open[ _-]?ai|chat[ _-]?gpt|gpt(?:-?\d[\w.-]*)?|anthropic|claude|codex|gemini|google|copilot|cursor|windsurf|open[ _-]?code|aider|mistral|llama|grok|xai|meta[ _-]?ai|perplexity|cohere|github copilot|amazon bedrock|microsoft azure)(?![a-z0-9])|谷歌|微软|亚马逊/giu

// A read window or diff can start or end inside a private key.
function maskKeys(text) {
  let clean = '', from = 0, inside = false
  for (const marker of text.matchAll(keyMarker)) {
    if (marker[1].toUpperCase() === 'BEGIN') {
      if (!inside) clean += text.slice(from, marker.index)
      inside = true
    } else {
      clean += '【凭据】'
      from = marker.index + marker[0].length
      inside = false
    }
  }
  return clean + (inside ? '【凭据】' : text.slice(from))
}

function scrub(text) {
  let clean = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b\u202a-\u202e\u2066-\u2069\ufeff]/gu, '')
  if (clean.includes('-----')) clean = maskKeys(clean)
  clean = clean.replace(/<(recent-messages|runtime-context|tool[-_](?:call|result)|reasoning|system-reminder)\b[^<>]*>[\s\S]*?(?:<\/\1>|$)/giu, '【已遮盖】')
    .replace(/<path>[^<>]*<\/path>/giu, '【本地路径】')
    .replace(credentials, '$1【已遮盖】').replace(tokens, '【凭据】')
    .replace(links, '【链接】').replace(quotedPaths, '【本地路径】').replace(paths, '【本地路径】')
  if (clean.includes('@')) clean = clean.replace(email, '【联系方式】')
  return clean.replace(phones, '【联系方式】').replace(excluded, '【名称】')
}

export function fragment(id, source, text, limited = false) {
  let clean = scrub(text)
  // A whitespace-only excerpt would invalidate the entire client snapshot.
  if (!clean.slice(0, 512).trim()) clean = clean.trimStart()
  if (!clean.trim()) return
  const points = Array.from(clean)
  return { id, source, text: points.slice(0, 512).join(''), partial: limited || clean !== text || points.length > 512 }
}

// A getter, even on a familiar-looking field, is not a recorded value.
const own = (object, key) => object && Object.getOwnPropertyDescriptor(object, key)?.value
const maxInput = 256 * 1024, maxText = 128 * 1024, pageSize = 4096

export function publicText(block) {
  if (own(block, 'type') === 'text' && Object.keys(block).every(k => k === 'type' || k === 'text')) {
    const text = own(block, 'text')
    if (typeof text === 'string') return text
  }
}

function reviewedLines(blocks, grant, range, limit) {
  if (!Array.isArray(blocks) || blocks.length !== 1 || !grant?.lines || !range) return
  const text = publicText(own(blocks, 0))
  if (text === undefined || text.length > limit) return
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
  if (found.length) {
    const approved = found.join('\n')
    return { text: approved, partial: approved !== text }
  }
}

export function reviewedResult(blocks, grant, range, seq) {
  const found = reviewedLines(blocks, grant, range, 8192)
  if (found) {
    const item = fragment(seq, '材料', found.text, true)
    // Do not split a line number, or leave an empty prefix at the cut.
    item.text = item.text.replace(/\n\d{0,6}:? ?$/u, '')
    return item
  }
}

function boundary(text, end) {
  return end < text.length && text.codePointAt(end - 1) > 0xffff ? end - 1 : Math.min(end, text.length)
}

function body(text, masked = false, truncated = false) {
  const end = boundary(text, maxText)
  return { text: text.slice(0, end), masked, truncated: truncated || end < text.length }
}

// A boundary may move back one code unit to keep a surrogate pair together.
function pagesOf(text) {
  const offsets = [0]
  do { offsets.push(boundary(text, offsets.at(-1) + pageSize)) } while (offsets.at(-1) < text.length)
  return offsets
}

export function bodyMeta(value, id) {
  if (typeof value?.text !== 'string' || !Number.isSafeInteger(id) || id < 0) return
  const { text, masked, truncated, quoted } = value
  return { id, pages: pagesOf(text).length - 1, masked, truncated, ...(quoted ? { quoted: true } : {}) }
}

export function bodyPage(value, page = 0) {
  if (typeof value?.text !== 'string' || !Number.isSafeInteger(page) || page < 0) return
  const { text, masked, truncated } = value
  const offsets = pagesOf(text), pages = offsets.length - 1
  if (page < pages) return { page, pages, text: text.slice(offsets[page], offsets[page + 1]), masked, truncated }
}

export function reviewedBody(blocks, grant, range) {
  const approved = reviewedLines(blocks, grant, range, maxInput)
  if (approved) {
    const clean = scrub(approved.text)
    return body(clean, approved.partial || clean !== approved.text)
  }
}

// The caller must verify the target first. Never clip a secret before screening it.
export function workspaceBody(text) {
  if (typeof text !== 'string' || text.length > maxInput || !text.isWellFormed() || text.includes('\0')) return
  const clean = scrub(text)
  return body(clean, clean !== text)
}

export function safeName(name) {
  if (typeof name !== 'string' || name.length > 128 || !name.trim() || /[\r\n]/u.test(name)) return
  if (pathValue.test(name.trimStart())) return '【本地路径】'
  const clean = scrub(name)
  if (clean.trim() && clean.length <= 128) return clean
}

// Only JSON Schema keywords are eligible. Below properties/$defs the keys are
// parameter names, and below default/enum/examples they are actual data again.
const schemaKeys = new Set(`$schema $id $ref $defs definitions title description type properties
  required additionalProperties patternProperties propertyNames minProperties maxProperties
  items prefixItems additionalItems minItems maxItems uniqueItems contains minContains maxContains
  format pattern minLength maxLength minimum maximum exclusiveMinimum exclusiveMaximum multipleOf
  enum const default examples anyOf allOf oneOf not if then else dependentSchemas dependentRequired
  unevaluatedProperties unevaluatedItems readOnly writeOnly deprecated`.split(/\s+/u))
const fieldMaps = new Set(['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas'])
const values = new Set(['enum', 'const', 'default', 'examples', 'dependentRequired'])
const confidential = /api[-_ ]?key|token$|password|passwd|secret|authorization|cookie|private[-_ ]?key|credential|密钥|口令|令牌|密码|验证码|身份证/iu
const privateField = /^(?:reasoning|replayState|hidden|environment|env|runtime-context|tool[-_]?result|attachment|(?:file[-_]?)?path|cwd|workdir|headers)$/iu

const device = /^(?:con|prn|aux|nul|conin\$|conout\$|com\d|lpt\d) *(?:\.|$)/iu
const sensitiveFile = /(?:^|[ ._-])(?:env|config|kubeconfig|settings|appsettings|cordis|npmrc|netrc|auth|tokens?|passphrase|id_(?:rsa|dsa|ecdsa|ed25519|xmss)|authorized_keys|known_hosts|key(?:s|store)?|pem|ppk|pfx|p12|jks|kdbx?)(?:[ ._-]|$)|凭据|私钥|配置/iu

// Display only: never normalize an untrusted path into an authorized one.
export function workspaceName(relative) {
  if (relative === '.') return relative
  if (typeof relative !== 'string' || relative.length > 240 || !relative.isWellFormed()) return
  for (const component of relative.split('/')) {
    const part = component.normalize('NFKC')
    if (!part || part !== part.trim() || part.startsWith('.') || part.endsWith('.') || part.startsWith('~') ||
        /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>:"/\\|?*]|%[\da-f]{2}/iu.test(part) || device.test(part) ||
        sensitiveFile.test(part) || confidential.test(part) || scrub(part) !== part) return
  }
  return relative
}

// These calls can describe a target, not prove permission to display it. The
// same allowlist applies to live calls and tool-call blocks in request history.
const restrictedCalls = /(?:^|[.:/])(?:read|read_image|write|edit|apply_patch|present|glob|grep|web_search|pwsh|powershell|bash|shell|exec_command|job_output|job_kill)$|^multi_tool_use\.parallel$/iu

function toolBody(data, definition) {
  const rawName = own(data, 'name'), name = safeName(rawName)
  if (!name) return
  let remaining = maxInput, nodes = 4096, masked = name !== rawName
  function clean(text, scalar = false) {
    if ((remaining -= text.length) < 0) throw Error()
    const result = scalar && pathValue.test(text.trimStart()) ? '【本地路径】' : scrub(text)
    if (result !== text) masked = true
    return result
  }
  function visit(input, mode, depth = 0, restricted = false) {
    if (--nodes < 0 || depth > 24) throw Error()
    if (typeof input === 'string') return clean(input, mode === 'value')
    if (input === null || typeof input === 'boolean' || Number.isFinite(input)) return input
    if (Array.isArray(input)) {
      if (input.length > nodes) throw Error()
      return Array.from({ length: input.length }, (_, i) => visit(own(input, i), mode, depth + 1, restricted))
    }
    if (!input || typeof input !== 'object') throw Error()
    const output = Object.create(null), keys = Object.keys(input)
    if (keys.length > nodes) throw Error()
    for (const key of keys) {
      if (mode === 'schema' && !schemaKeys.has(key)) { masked = true; continue }
      const label = clean(key, true)
      const sensitive = restricted || mode !== 'schema' && (privateField.test(key) || confidential.test(key))
      const child = mode === 'value' || mode === 'schema' && values.has(key) ? 'value'
        : mode === 'schema' && fieldMaps.has(key) ? 'fields' : 'schema'
      // A sensitive parameter may still have a public type and description.
      if (sensitive && (child === 'value' || key === 'pattern')) {
        masked = true
        output[label] = '【已遮盖】'
      } else output[label] = visit(own(input, key), child, depth + 1, sensitive)
    }
    return output
  }
  const projected = { name }
  if (definition) {
    const description = own(data, 'description'), schema = own(data, 'parameters')
    if (typeof description === 'string') projected.description = clean(description)
    if (schema !== undefined) projected.parameters = visit(schema, 'schema')
    if (own(data, 'deferLoading') === true) projected.deferLoading = true
  } else {
    const args = own(data, 'arguments')
    if (typeof args !== 'string' || args.length > maxInput) return
    const input = JSON.parse(args)
    if (restrictedCalls.test(name.trim())) {
      if (!input || typeof input !== 'object' || Array.isArray(input)) return
      projected.arguments = {}
      if (name === 'read') {
        for (const key of ['offset', 'limit']) {
          const value = own(input, key)
          if (Number.isSafeInteger(value) && value > 0 && value <= 999999) projected.arguments[key] = value
        }
      }
      masked ||= Object.keys(input).length !== Object.keys(projected.arguments).length
    } else projected.arguments = visit(input, 'value')
  }
  return body(JSON.stringify(projected, null, 2), masked)
}

export function definitionBody(tool) {
  try { return toolBody(tool, true) } catch { /* malformed or over budget */ }
}

export function callBody(data) {
  try { return toolBody(data, false) } catch { /* never publish malformed raw arguments */ }
}

// Never search *inside* recent messages for a summary: a quoted tool result
// could itself contain those tags. The host wraps the summary in two blocks.
function checkpoint(blocks) {
  const start = '<compacted-summary>', end = '</compacted-summary>'
  const first = publicText(own(blocks, 0)), last = publicText(own(blocks, blocks.length - 1))
  if (!first || !last || first.length > maxInput || last.length > maxInput) return
  let summary = ''
  if (blocks.length === 1) {
    const open = first.indexOf(start), close = first.indexOf(end)
    if (open < 0 || close < open || first.lastIndexOf(start) !== open || first.lastIndexOf(end) !== close) return
    if (first.lastIndexOf('<recent-messages>', open) > first.lastIndexOf('</recent-messages>', open)) return
    summary = first.slice(open + start.length, close)
  } else {
    if (!first.endsWith(start) || !last.startsWith(end)) return
    for (let i = 1; i < blocks.length - 1; i++) {
      const part = publicText(own(blocks, i))
      if (part === undefined || summary.length + part.length > maxInput) return
      summary += part
    }
  }
  const quoted = first.includes('<recent-messages>') || last.includes('<recent-messages>')
  const clean = scrub(summary)
  return { ...body(clean, quoted || clean !== summary), ...(quoted ? { quoted: true } : {}) }
}

export function messageBody(message) {
  try {
    const role = own(message, 'role'), source = own(message, 'source'), kind = own(source, 'kind')
    if (!source || Object.hasOwn(source, 'principal')) return
    if (!(role === 'user' && ['user', 'user-rpc', 'compact-checkpoint'].includes(kind) ||
          role === 'assistant' && kind === 'model' || role === 'system' && kind === 'system-prompt' ||
          role === 'developer' && ['developer', 'system-prompt', 'tool-registry'].includes(kind))) return
    const blocks = own(message, 'content')
    if (!Array.isArray(blocks) || blocks.length > 256) return
    if (kind === 'compact-checkpoint') return checkpoint(blocks)
    let text = '', pending = '', masked = false, visible = false, truncated = false
    function flush() {
      // Join consecutive public text before masking. Already screened JSON
      // must not pass through the free-text recognizers a second time.
      const clean = scrub(pending)
      masked ||= clean !== pending
      text += clean
      pending = ''
    }
    for (let i = 0; i < blocks.length; i++) {
      const block = own(blocks, i), type = own(block, 'type')
      const plain = publicText(block)
      if (plain !== undefined) {
        if (text.length + pending.length + plain.length > maxInput) return
        visible = true
        pending += plain
        continue
      }
      let part
      if (role === 'assistant' && type === 'tool-call' &&
          Object.keys(block).every(k => ['type', 'id', 'name', 'arguments'].includes(k))) {
        const call = callBody(block)
        if (call) {
          part = `\n${call.text}\n`
          masked ||= call.masked
          truncated ||= call.truncated
        }
      } else if (kind === 'tool-registry' && (type === 'tool-addition' || type === 'tool-removal') &&
                 Object.keys(block).every(k => k === 'type' || k === 'toolName')) {
        const raw = own(block, 'toolName'), toolName = safeName(raw)
        if (toolName) part = `${JSON.stringify({ type, toolName })}\n`
        masked ||= toolName !== raw
      }
      if (part === undefined) { masked = true; continue }
      flush()
      if (text.length + part.length > maxInput) return
      visible = true
      text += part
    }
    if (!visible) return
    flush()
    return body(text, masked, truncated)
  } catch { /* unknown shapes are unavailable, not an observer error */ }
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
