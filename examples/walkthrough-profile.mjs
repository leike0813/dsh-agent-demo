// Offline preparation only. Neither the plugin nor the interactive launch imports this module.
import { spawnSync } from 'node:child_process'
import { lstatSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { importRoutes, sources, teachingRef } from './provider-import.mjs'

const requireValid = condition => { if (!condition) throw Error() }
const selection = { provider: 'minimax-cn', model: 'deepseek-flash' }

export function profileRows(providers) {
  requireValid(providers[selection.provider].models.some(m => m.id === selection.model))
  return [
    { id: 'llm-pi-ai', config: { providers } },
    { id: 'agent-default-model', name: '@deepseek-ai/dsh-agent-default-model', config: { ...selection } },
  ]
}

// Only fixed reference names enter the command. Values travel through a private pipe,
// never argv, the Web environment, IPC, YAML configuration or an error message.
function userKeys() {
  const shell = join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe')
  const reads = Object.values(sources).map(name => `[Environment]::GetEnvironmentVariable('${name}', 'User')`)
  const result = spawnSync(shell, ['-NoProfile', '-NonInteractive', '-Command',
    `[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); [Console]::Write((ConvertTo-Json -Compress -InputObject @(${reads.join(';')})))`],
    { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], timeout: 10000, encoding: 'utf8' })
  requireValid(result.status === 0)
  try { return JSON.parse(result.stdout) } catch { throw Error() }
}

export async function withStore(req, home, action) {
  const { Context, Service } = req('@deepseek-ai/cordis')
  const { LocalCredentialProvider, CREDENTIALS_FILENAME } = req('@deepseek-ai/dsh-credentials-local')
  const file = lstatSync(join(home, CREDENTIALS_FILENAME), { throwIfNoEntry: false })
  requireValid(realpathSync(home) === home && (!file || (file.isFile() && file.nlink === 1)))
  const store = new LocalCredentialProvider(new Context(), { dshHome: home, watch: false })
  const exits = []
  try {
    for await (const close of store[Service.init]()) exits.push(close)
    return await action(store)
  } finally { for (const close of exits.reverse()) await close() }
}

export async function provision(store, publish, keys = userKeys()) {
  const refs = Object.keys(sources).map(teachingRef)
  requireValid(Array.isArray(keys) && keys.length === refs.length && keys.every(k => typeof k === 'string' && k.trim()))
  for (const ref of refs) requireValid(!await store.resolve(ref))
  const added = []
  try {
    for (const [i, ref] of refs.entries()) {
      await store.set(ref, keys[i])
      added.push(ref)
      const saved = await store.resolve(ref)
      requireValid(saved?.source === 'file' && saved.value === keys[i])
    }
    await publish()
  } catch {
    for (const ref of added.reverse()) await store.unset(ref)
    throw Error()
  }
}

export async function prepareProfile(req, home, source) {
  const patch = join(home, 'profiles/teaching-walkthrough/cordis.patch.yml')
  requireValid(realpathSync(dirname(patch)) === dirname(patch))
  // Serialize the two credential writes and create-only publication across preparers.
  return req('@deepseek-ai/dsh-atomic-write').withFileLock(patch, async () => {
    requireValid(!lstatSync(patch, { throwIfNoEntry: false }))
    const yaml = req('yaml')
    const providers = await importRoutes(source, yaml)
    const text = yaml.stringify(profileRows(providers))
    await withStore(req, home, store => provision(store, () => writeFileSync(patch, text, { flag: 'wx' })))
    return providers
  })
}
