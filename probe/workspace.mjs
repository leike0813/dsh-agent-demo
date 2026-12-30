import { createHash } from 'node:crypto'
import { posix, win32 } from 'node:path'
import { publicText, workspaceBody, workspaceName } from './evidence.mjs'
import { budget } from './window.mjs'

const tools = new Map([['read', 'read'], ['read_image', 'read'], ['write', 'write'], ['edit', 'edit'],
  ['apply_patch', 'patch'], ['glob', 'list'], ['grep', 'search']])
const discovery = op => op === 'list' || op === 'search'
const patchOps = new Map([['add', 'write'], ['update', 'edit'], ['delete', 'delete'], ['move', 'move']])
const positive = n => Number.isSafeInteger(n) && n > 0
const bounded = s => typeof s === 'string' && s.length > 0 && s.length <= 4096
const maxInput = 256 * 1024

// A display spelling is never an authority. Reject ambiguous paths before
// relative() can collapse a parent traversal, a drive-relative path or a UNC.
function relative(cwd, path, absolute = false) {
  if (!bounded(cwd) || !bounded(path)) return
  const windows = /^[a-z]:[\\/]/iu.test(cwd)
  const api = windows ? win32 : posix
  if (!api.isAbsolute(cwd) || /^[\\/]{2}/u.test(cwd) || /^[\\/]{2}/u.test(path) ||
      /(?:^|[\\/])\.\.(?:[\\/]|$)/u.test(path) || (!windows && path.includes('\\'))) return
  const full = api.isAbsolute(path)
  if (absolute && !full) return
  if (windows && full && !/^[a-z]:[\\/]/iu.test(path)) return
  if (!full && path.includes(':')) return
  const name = full ? api.relative(cwd, path) : path.replace(/^(?:\.[\\/])+/u, '')
  return workspaceName(name.replaceAll('\\', '/') || '.')
}

function failure(code) {
  if (['APPROVAL_REJECTED', 'FS_PERMISSION_DENIED', 'FS_SANDBOX_DENIED'].includes(code)) return 'denied'
  if (['APPROVAL_CANCELLED', 'ABORTED', 'ABORTED_BEFORE_DISPATCH', 'FS_ABORTED'].includes(code)) return 'cancelled'
  return 'failed'
}

const own = (object, key) => object && Object.getOwnPropertyDescriptor(object, key)?.value
function textOf(result) {
  const blocks = own(result, 'content')
  if (!Array.isArray(blocks) || blocks.length !== 1) return
  const text = publicText(own(blocks, 0))
  if (text !== undefined && text.length <= maxInput) return text
}

// Compare the two live returns without retaining unscreened tool text while
// a parallel batch is still settling and the session has not committed it.
const fingerprint = text => createHash('sha256').update(text, 'utf16le').digest('hex')

function windowOf(item, value, requested) {
  const { offset, lines, totalLines } = value
  if (offset !== (requested.offset ?? 1) || !Array.isArray(lines) || lines.length > Math.min(requested.limit ?? 8192, 8192) ||
      !Number.isSafeInteger(totalLines) || totalLines < 0 || offset - 1 + lines.length > totalLines) return false
  let window = ''
  for (const [i, line] of lines.entries()) {
    const text = own(line, 'text')
    if (line?.number !== offset + i || typeof text !== 'string' || text.length + window.length > maxInput) return false
    window += `${line.number}: ${text}\n`
  }
  item.offset = offset
  if (lines.length) item.limit = lines.length
  if (offset > 1 || lines.length < totalLines || window.includes('... (line truncated to ')) item.partial = true
  const body = workspaceBody(window.slice(0, -1))
  if (body) item.body = body
  return true
}

function difference(item, change, call) {
  if (!item.name || call.remaining <= 0) return
  const before = own(change, 'before')
  if (typeof before !== 'string' || before.length > call.remaining) return
  const after = own(change, 'after')
  if (item.op === 'delete' ? after !== null : typeof after !== 'string') return
  if (before === after || before.length + (after?.length ?? 0) > call.remaining) return
  const text = `修改前\n${before}\n\n${after === null ? '已删除' : `修改后\n${after}`}`
  call.remaining -= text.length
  const body = workspaceBody(text)
  if (body) item.body = body
}

// Headers describe intent only. In particular, an Add can overwrite an
// existing file, and a Move can commit just its destination.
function patchRequests(input, intent) {
  if (typeof input !== 'string') return []
  const items = []
  for (const [, header, path] of input.matchAll(/^\*\*\* (Add File|Update File|Delete File|Move to): ([^\r\n]+)/gmu)) {
    const kind = header.split(' ')[0].toLowerCase()
    if (items.length === budget.perEvent) {
      if (kind === 'move') items.pop()
      items[0].partial = true
      break
    }
    if (kind === 'move') {
      if (items.at(-1)?.op !== 'edit') return []
      items.at(-1).op = 'move'
    }
    items.push(intent(patchOps.get(kind), path))
  }
  return items
}

export function workspace(session, scope) {
  const pending = new Map(), resources = new Map()
  const targets = new WeakMap()
  let serial = 0, evicted = new WeakSet()

  function request(data) {
    const op = tools.get(data?.name), key = data?.callId
    if (!op || !bounded(key) || key.length > 256) return
    if (pending.has(key)) { pending.delete(key); return }
    if (pending.size >= budget.perEvent) {
      const oldest = pending.keys().next().value
      evicted.add(pending.get(oldest).handle)
      pending.delete(oldest)
    }
    const root = scope?.root, cwd = root && scope.cwd
    let args
    try {
      const raw = own(data, 'arguments')
      if (typeof raw === 'string' && raw.length <= maxInput) args = JSON.parse(raw)
    } catch { /* The tool may still report an argument failure. */ }
    function intent(op, path) {
      const name = relative(cwd, path)
      return { id: ++serial, ...(name && { name }), op, state: 'pending' }
    }
    const activities = op === 'patch' ? patchRequests(args?.input, intent) : []
    if (!activities.length) {
      const file = discovery(op) ? args && (args.path ?? '.') : args?.file_path
      activities.push(intent(op, op === 'patch' ? undefined : file))
    }
    if (data.name === 'read') {
      for (const field of ['offset', 'limit']) if (positive(args?.[field])) activities[0][field] = args[field]
    }
    const handle = { activities }
    pending.set(key, { handle, root, cwd, tool: data.name, observations: [], remaining: 64 * 1024 })
    return handle
  }

  function execution(exec) {
    if (!session || exec?.agent?.session !== session || exec.host !== undefined || exec.parent !== undefined ||
        exec.rootCallId !== exec.callId || typeof exec.token !== 'symbol') return
    const call = pending.get(exec.callId)
    if (!call || call.tool !== exec.name || call.invalid) return
    if (call.done || (call.token && call.token !== exec.token) || call.root !== scope?.root) {
      call.invalid = true
      return
    }
    call.token = exec.token
    return call
  }

  function observed(target, observation, actor) {
    let call
    try {
      call = execution(actor)
      if (!call || !call.root || call.observations.length >= budget.perEvent) return
      const kind = observation.kind
      if (kind !== 'absent' && !(kind === 'present' && bounded(observation.version))) { call.invalid = true; return }
      const display = relative(call.cwd, target.displayPath)
      const fact = { kind, display }
      if (display && bounded(target.targetKey) && scope.fs.contains(call.root, target) === true) {
        const name = relative(call.cwd, scope.fs.processPath(target), true)
        if (name && name !== '.') Object.assign(fact, { name, key: target.targetKey })
      }
      call.observations.push(fact)
    } catch { if (call) call.invalid = true }
  }

  function confirmed(request, fact, op, state) {
    const item = { id: request.id, op, state }
    if (fact?.name && request.name === fact.display) {
      item.name = fact.name
      targets.set(item, fact.key)
    }
    return item
  }

  // Only a matching session return may establish an identity in the turn.
  function commit(activities) {
    for (const item of activities) {
      const key = targets.get(item)
      if (!key) continue
      targets.delete(item)
      const prior = resources.get(key)
      if (prior) {
        if (item.op !== 'hit') item.replaces = item.id
        item.id = prior
        resources.delete(key)
      } else if (resources.size >= budget.activities) resources.delete(resources.keys().next().value)
      resources.set(key, item.id)
    }
    return { activities }
  }

  function single(call, result) {
    const [request] = call.handle.activities, [fact] = call.observations
    if (call.observations.length !== 1 || fact.kind !== 'present' || request.name !== fact.display) return
    if (!fact.name) return [confirmed(request, fact, request.op, 'ok')]
    const value = result.value
    if (relative(call.cwd, value?.path, true) !== fact.name) return
    let op = request.op
    if (op === 'write') {
      if (value?.operation === 'create') op = 'create'
      if (value?.operation === 'update') op = 'edit'
    }
    const item = confirmed(request, fact, op, 'ok')
    if (call.tool === 'read' && !windowOf(item, value, request)) {
      item.partial = true
      return [item]
    }
    if (call.tool !== 'read_image') {
      const text = textOf(result)
      if (text !== undefined) {
        call.digest = fingerprint(text)
        // edit uses an unquoted path in a sentence; it may contain spaces.
        const masked = text.replaceAll(value.path, '【本地路径】')
        call.body = workspaceBody(masked)
        if (call.body && text !== masked) call.body.masked = true
      }
    }
    if (op === 'edit' || op === 'write') difference(item, value, call)
    return [item]
  }

  function patch(call, value) {
    const asks = call.handle.activities
    if (value?.phase !== 'commit' || !Array.isArray(value.operations)) return
    const items = []
    let cursor = 0
    function effect(ask, op, path, change, state) {
      const item = { id: ask.id, op, state }
      // Each committed change emits exactly one observation, in change order.
      const fact = state === 'ok' && call.observations[cursor++]
      if (ask.name !== relative(call.cwd, path)) return { ...item, state: 'unknown' }
      if (state !== 'ok') return item
      if (!change || ask.name !== fact?.display ||
          fact?.kind !== (op === 'delete' ? 'absent' : 'present') ||
          (fact.name && relative(call.cwd, change.path, true) !== fact.name)) return { ...item, state: 'unknown' }
      return confirmed(ask, fact, op, state)
    }
    for (let i = 0; i < value.operations.length && items.length < asks.length; i++) {
      const record = value.operations[i], ask = asks[items.length]
      const op = patchOps.get(record?.kind)
      if (record?.index !== i || op !== ask.op) return
      const state = record.status === 'completed' ? 'ok' : record.status === 'failed' ? failure(record.code)
        : record.status === 'skipped' ? 'skipped' : 'unknown'
      const changes = record.changes
      if (op === 'move') {
        const dest = asks[items.length + 1]
        if (dest?.op !== 'move') return
        const written = record.status === 'failed' && changes?.length === 1
        const to = effect(dest, 'write', record.destination, changes?.[0], written ? 'ok' : state)
        const from = effect(ask, state === 'ok' ? 'delete' : 'move', record.path, changes?.[1], state)
        if (to.state === 'ok' && from.state === 'ok') to.op = 'move'
        items.push(from, to)
      } else {
        const item = effect(ask, op, record.path, changes?.[0], state)
        if (item.state === 'ok') difference(item, changes[0], call)
        items.push(item)
      }
    }
    if (items.length !== asks.length) return
    if (asks[0].partial) items[0].partial = true
    return items
  }

  function search(call, result, args) {
    const [ask] = call.handle.activities, value = result.value, glob = ask.op === 'list'
    const entries = glob ? value?.paths : value?.matches
    if (!Array.isArray(entries) || relative(call.cwd, args?.path ?? '.') !== ask.name ||
        (glob && (!bounded(value.root) || relative(call.cwd, value.root) !== ask.name))) return
    const action = { ...ask, state: 'ok' }, items = [action], seen = new Set()
    if (Object.hasOwn(value, 'incomplete') || own(own(result, 'meta'), 'truncated') === true) action.partial = true
    // rg returns paths relative to its working directory, not canonical targets.
    // Without an independent observation a hit is anonymous and has no content.
    for (let i = 0; i < entries.length; i++) {
      if (items.length === budget.perEvent || i >= 256) { action.partial = true; break }
      const entry = entries[i], path = glob ? entry : entry?.path
      if (!bounded(path) || (!glob && !positive(entry.lineNumber))) { action.partial = true; continue }
      if (seen.has(path)) continue
      seen.add(path)
      const name = ask.name && relative(call.cwd, path)
      const matches = name && call.observations.filter(f => f.display === name)
      const fact = matches?.length === 1 && matches[0].kind === 'present' ? matches[0] : undefined
      items.push(confirmed({ id: ++serial, name }, fact, 'hit', 'ok'))
    }
    return items
  }

  function executed(exec, result) {
    let call
    try {
      call = execution(exec)
      if (!call) return
      call.done = true
      call.error = result.isError
      const [request] = call.handle.activities
      if (call.tool !== 'apply_patch' && !discovery(request.op) &&
          relative(call.cwd, exec.arguments?.file_path) !== request.name) {
        call.invalid = true
        return
      }
      if (result.isError === true) { call.code = result.error?.info?.code; return }
      if (!call.root || result.isError !== false) return
      if (call.tool === 'apply_patch') { call.items = patch(call, result.value); return }
      if (discovery(request.op)) { call.items = search(call, result, exec.arguments); return }
      call.items = single(call, result)
    } catch { if (call) call.invalid = true }
  }

  function finish(handle, data) {
    const fallback = (state, partial) => ({ activities: handle.activities.map(({ id, op }) => ({ id, op, state, ...(partial && { partial }) })) })
    if (evicted.delete(handle)) return fallback('unknown', true)
    const message = data?.message, key = message?.toolCallId, call = pending.get(key)
    if (!call || call.handle !== handle) return
    pending.delete(key)
    if (message.role !== 'tool' || message.source?.kind !== 'tool' || message.source.callId !== key || call.invalid ||
        call.root !== scope?.root || (call.done && call.error !== message.isError)) return fallback('unknown')
    if (message.isError === true) {
      const code = data.error?.code
      if (call.done && call.code !== code) return fallback('unknown')
      const [fact] = call.observations, [request] = handle.activities
      if (call.done && code === 'FS_NOT_FOUND' && request.op === 'read' &&
          call.observations.length === 1 && fact.kind === 'absent' && fact.display === request.name) {
        return commit([confirmed(request, fact, 'read', 'missing')])
      }
      const state = failure(code)
      return fallback(call.tool === 'apply_patch' && state === 'failed' ? 'unknown' : state)
    }
    if (!call.items || data.error !== undefined) return fallback('unknown')
    if (call.digest) {
      const text = textOf(message)
      if (text === undefined || fingerprint(text) !== call.digest) return fallback('unknown')
    }
    const result = commit(call.items)
    if (call.body) result.body = call.body
    return result
  }

  function reset() { pending.clear(); resources.clear(); evicted = new WeakSet() }
  return { request, observed, executed, finish, reset }
}
