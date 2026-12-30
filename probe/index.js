import { observe } from './observe.mjs'
import { bridge } from './bridge.mjs'
import { tap } from './context.mjs'

// The in-process verifier and the Web lease share a single observation scope.
const instances = new Set()
export function controller() {
  return instances.size === 1 ? instances.values().next().value : null
}

function freeze(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child)
    Object.freeze(value)
  }
  return value
}

export function apply(ctx, config = {}) {
  ctx.effect(() => {
    let active, bound, channel, generation = 0
    const off = []
    function clear() {
      generation++
      active = undefined
      bound = undefined
      for (const remove of off.splice(0)) {
        try { remove() } catch { /* generation already invalid */ }
      }
    }
    function revoke() {
      channel?.reset()
      clear()
    }
    // A queued callback must not capture the old Session or its observation scope.
    function listener(epoch, sessions) {
      return (owner, event) => {
        if (epoch !== generation || !active || active.stopped || owner !== bound.session) return
        try {
          if (sessions && !channel?.observing(owner)) return
          const revision = active.revision
          active.accept(owner, event)
          if (revision !== active.revision) channel?.notify(owner)
        } catch { revoke() }
      }
    }
    // Both notifications run on the tool's stack. Never await, return the
    // observer's value, or let a malformed actor fail the actual tool call.
    function tools(epoch) {
      function receive(method, actor, ...args) {
        try {
          if (epoch !== generation || !active || active.stopped || actor?.agent?.session !== bound.session ||
              !channel?.observing(bound.session) || epoch !== generation) return
          const revision = active.revision
          active[method](...args)
          if (epoch === generation && revision !== active.revision) channel.notify(bound.session)
        } catch { /* missing evidence is not an execution outcome */ }
      }
      off.push(ctx.on('fs/observed', (target, observation, actor) => receive('observed', actor, target, observation, actor)))
      off.push(ctx.on('tools/result', (exec, result) => receive('executed', exec, exec, result)))
    }
    function subscribe(epoch, sessions) {
      const modules = [...ctx.loader.entries()].filter(e => e.options.name === '@deepseek-ai/dsh-llm')
      const marked = modules.length === 1 && modules[0].moduleNamespace?.isAgentLoopRequest
      if (typeof marked !== 'function') throw Error()
      const valid = () => epoch === generation && active && !active.stopped && channel?.observing(bound.session)
      const failed = () => {
        if (!valid()) return
        active.gap()
        channel?.notify(bound.session)
      }
      off.push(ctx.on('agent/request', tap(value => {
        if (valid()) active.boundary.prepare(value)
      }, failed)))
      off.push(ctx.on('llm/stream', tap(value => {
        if (valid() && active.boundary.capture(value, marked, () => sessions.get(bound.session.id))) channel?.notify(bound.session)
      }, failed)))
    }
    function attach(session, material, source, content, sessions) {
      if (active || controller() !== api || !['模拟', '实测'].includes(source)) return false
      try {
        active = observe(session, material, source === '实测', content)
        if (!active) return false
        bound = { session, material, sessions }
        off.push(ctx.on('session/event', listener(generation, sessions)))
        if (active.boundary) subscribe(generation, sessions)
        if (content?.version === 3) tools(generation)
        return true
      } catch {
        clear()
        return false
      }
    }
    function snapshot() {
      try {
        if (bound?.sessions && !channel?.observing(bound.session)) return null
        return active ? freeze(active.snapshot()) : null
      } catch { return null }
    }
    const api = Object.freeze({
      authorize(session, material, source = '模拟') {
        if (channel?.occupied()) return false
        clear()
        return attach(session, material, source)
      },
      snapshot, revoke,
      isBound: (session, material) => !!bound && bound.session === session && bound.material === material,
      disconnect() {
        if (channel?.occupied()) return revoke()
        active?.disconnect()
      },
    })
    for (const existing of instances) existing.revoke()
    instances.add(api)
    ctx.inject?.(['connection', 'sessions', 'webServer', 'sessionData'], web => {
      let workspace
      const current = bridge(web, { attach, clear, snapshot, page: (id, page) => active?.page(id, page),
        workspace: () => workspace,
        directory: () => workspace?.directory ?? web.get('workingDirectory'),
        halt: () => active?.gap('容量已满'),
        available: () => controller() === api && !active }, config.materials)
      // The RPC remains available for dialogue when any optional service is
      // absent. Replacing a provider ends its generation, even for dormant grants.
      web.inject(['workingDirectory', 'workspaceRegistry', 'fs'], scope => {
        const services = { directory: scope.workingDirectory, registry: scope.workspaceRegistry, fs: scope.fs }
        workspace = services
        return () => {
          if (workspace === services) workspace = undefined
          current.workspaceLost(services)
        }
      })
      web.connection.rpc.handle('/teaching-probe', current.handle)
      channel = current
      return () => {
        current.dispose()
        if (channel === current) channel = undefined
      }
    })
    return () => {
      instances.delete(api)
      revoke()
    }
  })
}
