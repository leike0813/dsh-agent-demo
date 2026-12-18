import { observe } from './observe.mjs'

// One local controller per plugin instance. No IPC, RPC or automatic session lookup.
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

export function apply(ctx) {
  ctx.effect(() => {
    let active, off, generation = 0
    function revoke() {
      generation++
      active = undefined
      const remove = off
      off = undefined
      try { remove?.() } catch { /* generation already invalid */ }
    }
    // A queued callback must not capture the old Session or its observation scope.
    function listener(epoch) {
      return (owner, event) => {
        if (epoch === generation) active?.accept(owner, event)
      }
    }
    function authorize(session, material, source = '模拟') {
      revoke()
      if (controller() !== api || !['模拟', '实测'].includes(source)) return false
      const epoch = generation
      try {
        active = observe(session, material, source === '实测')
        if (!active) return false
        off = ctx.on('session/event', listener(epoch))
        return true
      } catch {
        revoke()
        return false
      }
    }
    function snapshot() {
      try { return active ? freeze(active.snapshot()) : null }
      catch { return null }
    }
    const api = Object.freeze({ authorize, snapshot, revoke, disconnect: () => active?.disconnect() })
    for (const existing of instances) existing.revoke()
    instances.add(api)
    return () => {
      instances.delete(api)
      revoke()
    }
  })
}
