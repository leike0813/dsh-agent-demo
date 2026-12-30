import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import { teaching } from '../probe/teaching.mjs'
import { observe } from '../probe/observe.mjs'

const { presentation } = runInNewContext(await readFile(new URL('../probe/client.js', import.meta.url), 'utf8'),
  { AbortController, AbortSignal, setTimeout, clearTimeout, TextEncoder })
const permission = { version: 2, dialogue: true, context: true, materials: [], verifiedAdditions: true }
const flush = () => new Promise(resolve => setImmediate(resolve))

function page(t) {
  const env = { sessionId: 'one', online: {} }, calls = []
  const content = { ...permission, materials: new Map() }
  const view = teaching(observe({ id: 'one', seq: 0 }, 'control', true, content).snapshot(), content)
  function send(method, payload, signal) {
    const pending = Promise.withResolvers()
    if (['keep', 'hide', 'stop', 'suspend', 'foreground'].includes(method)) pending.resolve(null)
    calls.push({ method, payload, signal, ...pending })
    return pending.promise
  }
  const stream = presentation(send, o => o.visible && !o.signal.aborted && o.online === env.online && o.sessionId === env.sessionId,
    () => env)
  const show = () => {
    const tab = new AbortController(), owner = { ...env, signal: tab.signal }
    return { owner, tab, leave: stream.show(owner) }
  }
  const packet = (reader, revision) => ({ view, reader, revision, phase: 'connected' })
  const last = method => {
    const call = calls.at(-1)
    assert.equal(call.method, method)
    return call
  }
  t.after(stream.clear)
  return { stream, show, env, calls, last, packet }
}

test('关闭已启用的等待页保留许可，重开直达最近修订；迟到的旧正文不再显示', async t => {
  const { stream, show, calls, last, packet } = page(t)
  const original = show()
  assert.equal(calls.length, 0)
  const running = stream.start(original.owner, permission)
  last('prepare').resolve({ key: 'grant' }); await flush()
  last('start').resolve({ reader: 'initial', revision: 0, phase: 'waiting' }); await flush()
  original.tab.abort(); await running
  assert.equal(last('hide').payload.reader, 'initial')
  assert.equal(stream.getSnapshot().phase, undefined)
  stream.keep()
  assert.equal(last('keep').payload.key, 'grant')
  const current = show()
  const request = last('resume')
  assert.equal(request.payload.key, 'grant')
  request.resolve(packet('second', 4)); await flush()
  const state = stream.getSnapshot()
  assert.equal(state.resumed, true)
  assert.equal(state.interrupted, false)
  const pendingPage = state.readPage({ id: 1, page: 0 })
  const pending = last('page')
  assert.deepEqual({ ...pending.payload }, { key: 'grant', reader: 'second', revision: 4, id: 1, page: 0 })
  current.leave()
  assert.ok(pending.signal.aborted)
  assert.equal(stream.getSnapshot().view, undefined)
  const fresh = show()
  last('resume').resolve(packet('third', 5)); await flush()
  pending.resolve({ text: '旧页' })
  await assert.rejects(pendingPage)
  await assert.rejects(state.readPage({ id: 1, page: 0 }))
  assert.equal(stream.getSnapshot().revision, 5)
  assert.equal(calls.filter(c => c.method === 'prepare').length, 1)
  stream.stop(fresh.owner)
  assert.equal(last('stop').payload.key, 'grant')
  fresh.leave(); show()
  assert.equal(last('stop').payload.key, 'grant')
})

test('没有示教页时也跟随前台信号；切回从新下界开始，断线后不恢复', async t => {
  const { stream, show, env, last, packet } = page(t)
  const first = show()
  const running = stream.start(first.owner, permission)
  last('prepare').resolve({ key: 'one-key' }); await flush()
  last('start').resolve(packet('first', 1)); await flush()
  first.leave(); await running
  env.sessionId = undefined; stream.check()
  assert.equal(last('suspend').payload.key, 'one-key')
  env.sessionId = 'two'; stream.check()
  const other = show()
  assert.equal(stream.getSnapshot().view, undefined)
  assert.equal(last('suspend').payload.key, 'one-key')
  other.leave()
  env.sessionId = 'one'; stream.check(); await flush()
  assert.equal(last('foreground').payload.key, 'one-key')
  const back = show(); await flush()
  last('resume').reject(Error('busy')); await flush()
  assert.equal(stream.getSnapshot().phase, 'busy')
  assert.equal(stream.getSnapshot().view, undefined)
  stream.retry(back.owner); await flush()
  assert.equal(last('resume').payload.key, 'one-key')
  last('resume').resolve(packet('back', 5)); await flush()
  assert.equal(stream.getSnapshot().interrupted, true)
  env.online = undefined; stream.check()
  assert.equal(stream.getSnapshot().view, undefined)
  assert.equal(last('stop').payload.key, 'one-key')
  back.leave(); env.online = {}; stream.check(); show(); await flush()
  assert.equal(last('stop').payload.key, 'one-key')
})

test('授权尚未完成就退出，或遇到旧端时，新许可不能留存', async t => {
  for (const phase of ['prepare', 'start', 'incompatible']) {
    const { stream, show, last, packet } = page(t)
    const tab = show()
    const task = stream.start(tab.owner, permission)
    const prepare = last('prepare')
    if (phase === 'prepare') tab.leave()
    prepare.resolve({ key: phase }); await flush()
    if (phase !== 'prepare') {
      const start = last('start')
      if (phase === 'start') tab.leave()
      start.resolve(packet(phase === 'incompatible' ? undefined : 'old', 1))
    }
    await task
    assert.equal(last('stop').payload.key, phase)
    assert.equal(stream.getSnapshot().view, undefined)
    show(); await flush()
    assert.equal(last('stop').payload.key, phase)
  }
})
