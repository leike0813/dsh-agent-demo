// Provisioning and offline checks only. Not shipped in the plugin or used by normal launches.
import { createReadStream } from 'node:fs'
import { createInterface } from 'node:readline'

export const sources = Object.freeze({ 'minimax-cn': 'MINIMAX_CN_API_KEY', opendesign: 'OPENDESIGN_API_KEY' })
export const teachingRef = id => 'TEACHING_' + sources[id]
const requireValid = condition => { if (!condition) throw Error() }
const levels = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
const fields = new Set(['api', 'baseURL', 'models', 'defaultContextWindow', 'defaultMaxTokens',
  'defaultInput', 'reasoning', 'id', 'input', 'contextWindow', 'maxTokens', 'reasoningEfforts', ...levels])

// Select only block-form dictionary entries emitted by Desktop Settings. Never
// parse the surrounding document, evaluate tags, or forward unknown subtrees.
export async function selectRoutes(lines) {
  let adapter = false, config = false, providers = false, selected, skip = Infinity
  const blocks = new Map()
  for await (const line of lines) {
    if (/^\s*(#|$)/.test(line)) continue
    const depth = line.length - line.trimStart().length
    if (depth <= 6) selected = undefined
    if (depth >= skip) continue
    skip = Infinity
    if (!depth) {
      adapter = /^- id: ['"]?llm-pi-ai['"]?\s*$/.test(line)
      config = providers = false
    } else if (adapter && !selected) {
      if (depth === 2) config = /^  config:\s*$/.test(line)
      if (depth <= 4) providers = config && /^    providers:\s*$/.test(line)
      const id = providers && /^      (['"]?)([\w-]+)\1:\s*$/.exec(line)?.[2]
      if (Object.hasOwn(sources, id)) {
        requireValid(!blocks.has(id))
        selected = []
        blocks.set(id, selected)
      }
    } else if (selected) {
      const key = /^ +(?:- )?([\w-]+):/.exec(line)?.[1]
      if (!fields.has(key) && !/^ +- (text|image)\s*$/.test(line)) {
        skip = depth + 1
        continue
      }
      if (/[!&*`$]|\s[|>]/.test(line) || line.length > 1024 || selected.length > 8192) throw Error()
      selected.push(line.slice(8))
    }
  }
  return Object.fromEntries(Object.keys(sources).map(id => {
    requireValid(blocks.get(id)?.length)
    return [id, blocks.get(id).join('\n')]
  }))
}

function connection(route) {
  requireValid(typeof route?.baseURL === 'string' && URL.canParse(route.baseURL))
  const endpoint = new URL(route.baseURL)
  requireValid(endpoint.protocol === 'https:' && !endpoint.username && !endpoint.password &&
    !endpoint.search && !endpoint.hash && /^\/(?:[a-z0-9_-]{1,20}\/)*[a-z0-9_-]{0,20}$/i.test(endpoint.pathname) &&
    [endpoint.href, endpoint.origin].includes(route.baseURL))
  requireValid(typeof route.api === 'string' && /^[a-z][a-z0-9-]{1,48}$/.test(route.api))
  return { api: route.api, baseURL: route.baseURL }
}

export function projectRoute(provider, route) {
  requireValid(Object.hasOwn(sources, provider))
  if (provider === 'minimax-cn') requireValid(route.api === undefined && route.baseURL === undefined)
  function limits(source, context, max, input) {
    const result = {}
    for (const key of [context, max]) if (source[key] !== undefined) {
      requireValid(Number.isSafeInteger(source[key]) && source[key] > 0)
      result[key] = source[key]
    }
    if (source[input] !== undefined) {
      requireValid(Array.isArray(source[input]) && source[input].length && source[input].every(x => ['text', 'image'].includes(x)))
      result[input] = source[input]
    }
    return result
  }
  requireValid(Array.isArray(route.models) && route.models.length > 0)
  const models = route.models.map(({ id, reasoningEfforts, ...model }) => {
    requireValid(typeof id === 'string' && /^[a-zA-Z0-9][\w.:/-]{0,127}$/.test(id))
    const entry = { id, ...limits(model, 'contextWindow', 'maxTokens', 'input') }
    if (reasoningEfforts === false) entry.reasoningEfforts = false
    else if (reasoningEfforts !== undefined) {
      const pairs = Object.entries(reasoningEfforts)
      requireValid(pairs.length && pairs.every(([level, value]) => levels.includes(level) &&
        (levels.includes(value) || (level === 'off' && value === null) || value === 'none')))
      entry.reasoningEfforts = Object.fromEntries(pairs)
    }
    return entry
  })
  requireValid(new Set(models.map(model => model.id)).size === models.length)
  return { apiKeyEnv: teachingRef(provider), ...(provider === 'opendesign' && connection(route)),
    ...limits(route, 'defaultContextWindow', 'defaultMaxTokens', 'defaultInput'),
    ...(levels.includes(route.reasoning) && { reasoning: route.reasoning }), models }
}

export async function importRoutes(path, yaml) {
  const stream = createReadStream(path, { highWaterMark: 1024 })
  try {
    const blocks = await selectRoutes(createInterface({ input: stream, crlfDelay: Infinity }))
    return Object.fromEntries(Object.entries(blocks).map(([id, text]) => {
      const doc = yaml.parseDocument(text, { schema: 'core', prettyErrors: false, logLevel: 'silent' })
      requireValid(!doc.errors.length && !doc.warnings.length)
      return [id, projectRoute(id, doc.toJS({ maxAliasCount: 0 }))]
    }))
  } finally { stream.destroy() }
}
