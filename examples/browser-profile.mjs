// Shared mode selection; only the Desktop child loads a route and prepares samples.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { importRoutes } from './provider-import.mjs'
import { prepareWorkspace } from './workspace-case.mjs'

export const model = 'deepseek-v4.1-flash-eco'
export const sampleFile = 'test-beam.txt'
export const sample = '试件乙：抗压强度 32.6 MPa，增长 12.4%。'
export const workspaceFolder = 'deepseek-harness/default-workspace'
export const liveMode = mode => mode === 'live' || mode === 'workspace'

export function browserOptions(args) {
  const [option, flag] = args
  const files = option === '--live-materials', resume = option === '--live-resume'
  const mode = option === '--live-workspace' ? 'workspace' : files || resume || option === '--live' ? 'live' :
    option === '--preflight' ? 'preflight' : option === '--local-files' ? 'local' : 'offline'
  const visual = mode === 'live' && flag === '--screenshots'
  assert.ok(args.length === (visual ? 2 : mode === 'offline' ? 0 : 1),
    '用法：node examples/verify-browser.mjs [--local-files | --preflight | --live-workspace | (--live | --live-materials | --live-resume) [--screenshots]]')
  return { files, resume, mode, visual }
}

export async function browserProfile(req, layers, mode) {
  const { opendesign } = await importRoutes(process.env.TEACHING_SOURCE, req('yaml'))
  delete process.env.TEACHING_SOURCE
  const selected = opendesign.models.find(m => m.id === model)
  assert.ok(selected)
  const ref = opendesign.apiKeyEnv
  if (liveMode(mode)) {
    assert.ok(process.env[ref]?.trim())
    layers.push({ source: 'process', values: { [ref]: process.env[ref] } })
    delete process.env[ref]
  }
  const folder = join(process.cwd(), workspaceFolder)
  mkdirSync(folder, { recursive: true })
  if (mode === 'workspace') prepareWorkspace(folder)
  else writeFileSync(join(folder, sampleFile), `虚构试验记录\n${sample}\n`, { flag: 'wx' })
  const providers = { opendesign: { ...opendesign, models: [selected], retryPolicy: { mode: 'normal', maxRetries: 0 } } }
  const overlay = [
    { id: 'llm-pi-ai', config: { providers } },
    { id: 'agent-default-model', name: '@deepseek-ai/dsh-agent-default-model', config: { provider: 'opendesign', model } },
  ]
  return { providers, overlay }
}
