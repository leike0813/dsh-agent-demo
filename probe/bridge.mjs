import { randomUUID } from 'node:crypto'
import { teaching } from './teaching.mjs'

const denied = { ok: false, error: { code: 'teaching/closed', message: '未授权或已结束', details: {} } }
const busy = { ok: false, error: { code: 'teaching/busy', message: '示教已占用', details: {} } }
const ok = value => ({ ok: true, value })
const only = (input, ...keys) => Object.keys(input).every(key => keys.includes(key))
const index = n => Number.isSafeInteger(n) && n >= 0

// The page names reviewed lines; paths and fingerprints only come from local config.
function grant(input, catalog) {
  if (!input || ![1, 2].includes(input.version) || !only(input, 'version', 'dialogue', 'context', 'materials', 'verifiedAdditions') ||
      input.version === 2 && !(input.dialogue === true && input.context === true && input.verifiedAdditions === true) ||
      Object.hasOwn(input, 'verifiedAdditions') && (!input.context || input.verifiedAdditions !== true) ||
      typeof input.dialogue !== 'boolean' || typeof input.context !== 'boolean' ||
      !Array.isArray(input.materials) || input.materials.length > 8 ||
      !(input.dialogue || input.context || input.materials.length)) return null
  const materials = new Map()
  if (input.materials.length) {
    if (!Array.isArray(catalog) || catalog.length > 8) return null
    const aliases = new Map(), paths = new Set()
    for (const item of catalog) {
      const { alias, file, lines } = item
      if (!only(item, 'alias', 'file', 'lines') || typeof alias !== 'string' || !/^[\u4e00-\u9fff]{1,16}[0-9]{0,2}$/u.test(alias) ||
          aliases.has(alias) || typeof file !== 'string' || !/^[\p{L}\d_-]{1,64}\.(txt|md|csv)$/u.test(file) ||
          paths.has(file.toLowerCase()) || !lines || Array.isArray(lines) || typeof lines !== 'object' ||
          Object.keys(lines).length > 32 || !Object.entries(lines).every(([n, hash]) =>
            /^[1-9]\d{0,5}$/.test(n) && typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash))) return null
      paths.add(file.toLowerCase())
      aliases.set(alias, item)
    }
    for (const choice of input.materials) {
      const { alias, lines } = choice, item = aliases.get(alias)
      if (!item || materials.has(item.file) || !only(choice, 'alias', 'lines') || !Array.isArray(lines) ||
          !lines.length || lines.length > 32 || new Set(lines).size !== lines.length ||
          !lines.every(n => index(n) && Object.hasOwn(item.lines, n))) return null
      materials.set(item.file, { alias, lines: new Map(lines.map(n => [n, item.lines[n]])) })
    }
  }
  return { version: input.version, dialogue: input.dialogue, context: input.context, materials,
    verifiedAdditions: Object.hasOwn(input, 'verifiedAdditions') }
}

// Keep only the identity and replay boundary, never the reader or its log.
function identity({ header, seq, persistedEventCount }, id) {
  if (header?.id !== id || !index(header.createdAt) || !index(seq) || persistedEventCount !== seq) return null
  return { createdAt: header.createdAt, version: header.version, isSeeded: header.isSeeded, seq }
}
function restored(session, cold) {
  const h = session.header
  // Session.fromData may append one end-seed marker before announcement.
  return h?.id === session.id && h.createdAt === cold.createdAt && h.version === cold.version &&
    h.isSeeded === cold.isSeeded && session.firstLiveSeq === cold.seq &&
    (session.seq === cold.seq || session.seq === cold.seq + 1)
}

export function bridge(ctx, api, catalog = []) {
  // Only lease may own the observer. Dormant grants retain identity, not snapshots.
  const grants = new Map()
  let lease, disposed = false
  function allowed(peer) {
    return !disposed && peer?.principal?.kind === 'owner' && peer.signal?.aborted === false &&
      ctx.connection.allowsRemoteAuthorities === false && ['127.0.0.1', 'localhost', '::1'].includes(ctx.webServer.host)
  }
  function hide(run) {
    clearTimeout(run.readerExpiry)
    run.reader = run.pages = undefined
    run.wake?.()
  }
  function suspend(run) {
    if (lease !== run) return
    lease = undefined
    hide(run)
    if (run.phase === 'connected') api.clear()
    run.full = undefined
    run.phase = 'dormant'
    run.revision++
  }
  function close(run) {
    if (!run || !grants.delete(run.key)) return denied
    suspend(run)
    clearTimeout(run.expiry)
    run.peer.signal.removeEventListener('abort', run.cancel)
    for (const remove of run.off) {
      try { remove() } catch { /* detached callbacks also check grant identity */ }
    }
    return denied
  }
  function reset() { for (const run of grants.values()) close(run) }
  function observing(owner) {
    const run = lease
    if (!run || run.session !== owner) return false
    try {
      if (allowed(run.peer) && ctx.sessions.get(run.id) === owner) return true
    } catch { /* fail closed for this observer, not unrelated dormant grants */ }
    close(run)
    return false
  }
  function renew(run) {
    // A login Peer can outlive one browser page. The plugin, not the reader,
    // renews a short crash backstop even when no sidebar body is mounted.
    clearTimeout(run.expiry)
    run.expiry = setTimeout(run.cancel, run.modern && run.phase ? 180000 : 6000)
    run.expiry.unref?.()
  }
  function renewReader(run) {
    clearTimeout(run.readerExpiry)
    run.readerExpiry = setTimeout(() => hide(run), 6000)
    run.readerExpiry.unref?.()
  }
  function notify(owner) {
    if (lease?.phase !== 'connected' || owner !== lease.session) return
    lease.revision++
    lease.pages = undefined
    lease.wake?.()
  }
  function connect(run, session) {
    if (lease !== run) return
    if (!allowed(run.peer) || session.id !== run.id || ctx.sessions.get(run.id) !== session ||
        run.session !== session || (run.cold && (!restored(session, run.cold) || session.seq !== run.initialSeq)) ||
        !api.attach(session, run.material, '实测', run.content, ctx.sessions)) return close(run)
    run.cold = undefined
    run.phase = 'connected'
    notify(session)
  }
  // Guard identity even during the asynchronous read. No event subscription until start.
  function reserve(run) {
    run.off.push(ctx.on('session/disposed', session => {
      try {
        if (session.id !== run.id) return
        if (!run.session || run.session === session || ctx.sessions.get(run.id) !== run.session) close(run)
      } catch { close(run) }
    }))
    run.off.push(ctx.on('session/created', session => {
      try {
        if (!grants.has(run.key) || session.id !== run.id) return
        if (run.session) {
          if (ctx.sessions.get(run.id) !== run.session) close(run)
          return // Duplicate or late announcement for a previous occurrence.
        }
        run.session = session
        run.initialSeq = session.seq
        if (run.phase === 'waiting') connect(run, session)
        else if (run.phase === 'dormant' && run.cold) {
          if (!restored(session, run.cold)) return close(run)
          run.cold = undefined
        }
      } catch { close(run) }
    }))
    run.session = ctx.sessions.get(run.id) ?? undefined
  }
  function start(run) {
    lease = run
    run.phase = 'waiting'
    const live = ctx.sessions.get(run.id)
    if (live) connect(run, live)
    else if (run.session) close(run)
  }
  function wait(run, signal) {
    return new Promise(resolve => {
      const timeout = setTimeout(finish, 1800)
      function finish() {
        clearTimeout(timeout)
        signal.removeEventListener('abort', cancel)
        run.wake = undefined
        resolve()
      }
      const cancel = run.modern ? finish : run.cancel
      signal.addEventListener('abort', cancel, { once: true })
      run.wake = finish
    })
  }
  async function handle(method, input, signal, peer) {
    let run
    try {
      if (!allowed(peer)) {
        for (const grant of grants.values()) if (grant.peer === peer) close(grant)
        return denied
      }
      if (signal?.aborted !== false || !input || typeof input !== 'object' || Array.isArray(input)) return denied
      if (method === 'prepare') {
        const { sessionId: id, allowApprovedLine = false } = input
        const contentMode = Object.hasOwn(input, 'content')
        if (!only(input, 'sessionId', contentMode ? 'content' : 'allowApprovedLine') || typeof allowApprovedLine !== 'boolean' ||
            typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,256}$/.test(id)) return denied
        if (lease || grants.size >= 8 || [...grants.values()].some(grant => grant.id === id)) return busy
        if (!api.available()) return denied
        const content = contentMode ? grant(input.content, catalog) : undefined
        if (contentMode && !content) return denied
        run = lease = { id, peer, content, modern: content?.version === 2, epoch: 0,
          material: content ? 'control' : allowApprovedLine ? 'A' : 'B', key: randomUUID(), revision: 0, off: [] }
        grants.set(run.key, run)
        run.cancel = () => close(run)
        peer.signal.addEventListener('abort', run.cancel, { once: true })
        renew(run)
        reserve(run)
        if (!run.session) {
          signal.addEventListener('abort', run.cancel, { once: true })
          try {
            const cancelled = new Promise(resolve => { run.wake = resolve })
            const data = await Promise.race([ctx.sessionData.open(id, { mode: 'read' }), cancelled])
            if (lease !== run) return denied
            run.cold = identity(data, id)
          } finally {
            run.wake = undefined
            signal.removeEventListener('abort', run.cancel)
          }
          if (!run.cold || lease !== run || signal.aborted || !allowed(peer)) return close(run)
        } else if (run.session.id !== id || !index(run.session.seq)) return close(run)
        return ok({ key: run.key })
      }
      run = grants.get(input.key)
      if (!run || run.peer !== peer) return denied
      if (method === 'stop' && only(input, 'key')) { close(run); return ok(null) }
      if ((ctx.sessions.get(run.id) ?? undefined) !== run.session) return close(run)
      if (method === 'start' && !run.phase && only(input, 'key')) {
        start(run)
        if (run.modern) run.reader = randomUUID()
      } else if (run.modern && run.phase && method === 'keep' && only(input, 'key')) {
        renew(run)
        return ok(null)
      } else if (run.modern && run.phase && ['suspend', 'foreground', 'resume'].includes(method) &&
          only(input, 'key', 'epoch') && index(input.epoch) && input.epoch > run.epoch) {
        run.epoch = input.epoch
        if (method === 'suspend') { suspend(run); return ok(null) }
        if (lease && lease !== run) return busy
        if (!lease) {
          if (!api.available()) return denied
          start(run)
        }
        if (lease !== run) return denied
        if (method === 'foreground') return ok(null)
        hide(run)
        run.reader = randomUUID()
      } else if (lease !== run || !run.phase || (run.modern && (!run.reader || input.reader !== run.reader))) return denied
      else if (run.modern && method === 'hide' && only(input, 'key', 'reader')) {
        hide(run)
        return ok(null)
      } else if (run.modern && method === 'page' && only(input, 'key', 'reader', 'revision', 'id', 'page')) {
        if (input.revision !== run.revision || !run.pages?.has(input.id) || !index(input.page)) return denied
        const result = api.page(input.id, input.page)
        return result ? ok(result) : denied
      } else if (method === 'watch' && !run.wake && only(input, 'key', 'revision', ...(run.modern ? ['reader'] : [])) &&
          index(input.revision) && input.revision <= run.revision) {
        if (input.revision === run.revision) await wait(run, signal)
        if (run.modern && (signal.aborted || input.reader !== run.reader)) return denied
      } else return denied
      if (lease !== run) return denied
      if (signal.aborted || !allowed(peer) || (ctx.sessions.get(run.id) ?? undefined) !== run.session) return close(run)
      renew(run)
      const state = { phase: run.phase, revision: run.revision }
      if (run.modern) {
        renewReader(run)
        state.reader = run.reader
      }
      if (run.phase === 'connected' && input.revision !== run.revision) {
        state.view = run.full ?? teaching(api.snapshot(), run.content)
        if (state.view?.source !== '实测' || run.modern && state.view.version !== 2) return close(run)
        if (run.modern) {
          // Never allow enumeration of bodies missing from this reader's projection.
          run.pages = new Set()
          const include = row => { if (index(row.body?.id) && row.body.id) run.pages.add(row.body.id) }
          for (const row of state.view.records) { include(row); row.originals?.forEach(include) }
          for (const request of state.view.requests) request.parts.forEach(include)
        }
        if (run.content && state.view.stopped && !run.full) {
          run.full = state.view
          api.halt()
        }
      }
      return ok(state)
    } catch { return close(run) }
  }
  return { handle, reset, observing, occupied: () => grants.size > 0, notify,
    dispose() { disposed = true; reset() } }
}
