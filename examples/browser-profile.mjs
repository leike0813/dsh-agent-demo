// Desktop child only: one reviewed route, a disposable workspace, no stored API key.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { importRoutes } from './provider-import.mjs'

export const model = 'deepseek-v4.1-flash-eco'
export const sample = '试件乙：抗压强度 32.6 MPa，增长 12.4%。'
export async function browserProfile(req, layers, mode) {
  const { opendesign } = await importRoutes(process.env.TEACHING_SOURCE, req('yaml'))
  delete process.env.TEACHING_SOURCE
  const selected = opendesign.models.find(m => m.id === model)
  assert.ok(selected)
  const ref = opendesign.apiKeyEnv
  if (mode === 'live') {
    assert.ok(process.env[ref]?.trim())
    layers.push({ source: 'process', values: { [ref]: process.env[ref] } })
    delete process.env[ref]
  }
  const folder = join(process.cwd(), 'deepseek-harness/default-workspace')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'test-beam.txt'), `虚构试验记录\n${sample}\n`, { flag: 'wx' })
  const lines = { 2: createHash('sha256').update(sample).digest('hex') }
  const providers = { opendesign: { ...opendesign, models: [selected], retryPolicy: { mode: 'normal', maxRetries: 0 } } }
  const overlay = [
    { id: 'llm-pi-ai', config: { providers } },
    { id: 'agent-default-model', name: '@deepseek-ai/dsh-agent-default-model', config: { provider: 'opendesign', model } },
    { id: 'teaching-probe', config: { materials: [
      { alias: '实验记录', file: 'test-beam.txt', lines }, { alias: '缺失记录', file: 'missing-beam.txt', lines },
    ] } },
  ]
  return { providers, overlay }
}
