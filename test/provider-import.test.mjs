import test from 'node:test'
import assert from 'node:assert/strict'
import { selectRoutes, projectRoute } from '../examples/provider-import.mjs'
import { profileRows, provision } from '../examples/walkthrough-profile.mjs'

const block = ['- id: llm-pi-ai', '  config:', '    providers:', '      opendesign:']
const builtin = ['      "minimax-cn":', '        models:', '          - id: deepseek-flash']
const route = { api: 'example-api', baseURL: 'https://example.test/v1', models: [{ id: 'demo' }] }

test('只选择两份模型目录，跳过旧服务、请求头和原凭据引用', async () => {
  const selected = await selectRoutes([
    '- id: other', ...block.slice(1), '        api: unrelated', ...block,
    '        api: example-api', '        apiKeyEnv: unrelated', '        headers:',
    '          id: unrelated', '        models:', '          - id: demo',
    '      opencodex-hub:', '        api: unrelated', ...builtin,
    '- id: other', ...block.slice(1), '        api: unrelated',
  ])
  assert.deepEqual(Object.keys(selected).sort(), ['minimax-cn', 'opendesign'])
  assert.match(selected.opendesign, /id: demo/)
  assert.match(selected['minimax-cn'], /id: deepseek-flash/)
  for (const text of Object.values(selected)) assert.doesNotMatch(text, /unrelated|apiKeyEnv|headers/)
  const model = { id: 'demo', contextWindow: 8192, input: ['text'], reasoningEfforts: { low: 'low' } }
  const design = projectRoute('opendesign', { ...route, apiKeyEnv: 'unrelated', headers: {}, models: [{ ...model, headers: {} }] })
  assert.deepEqual(design, { ...route, apiKeyEnv: 'TEACHING_OPENDESIGN_API_KEY', models: [model] })
  const mini = projectRoute('minimax-cn', { models: [{ id: 'deepseek-flash' }] })
  assert.deepEqual(mini, { apiKeyEnv: 'TEACHING_MINIMAX_CN_API_KEY', models: [{ id: 'deepseek-flash' }] })
  const rows = profileRows({ 'minimax-cn': mini, opendesign: design })
  assert.deepEqual(rows.find(r => r.id === 'agent-default-model').config, { provider: 'minimax-cn', model: 'deepseek-flash' })
  assert.throws(() => profileRows({ 'minimax-cn': route, opendesign: design }))
})

test('拒绝缺项、重复、表达式、非预期地址和无效模型目录', async () => {
  await assert.rejects(selectRoutes([...block, '        api: example-api']))
  await assert.rejects(selectRoutes([...block, '        api: example-api', ...builtin, ...builtin]))
  await assert.rejects(selectRoutes([...block, '        api: ${placeholder}', ...builtin]))
  assert.throws(() => projectRoute('opencodex-hub', route))
  assert.throws(() => projectRoute('minimax-cn', route))
  for (const baseURL of ['http://example.test', 'https://user@example.test', 'https://example.test/?q=1', 'https://example.test/#a', []]) {
    assert.throws(() => projectRoute('opendesign', { ...route, baseURL }))
  }
  for (const models of [[], [...route.models, ...route.models], [{ id: 'demo', reasoningEfforts: { low: {} } }]]) {
    assert.throws(() => projectRoute('opendesign', { ...route, models }))
  }
})

test('凭据不全或发布失败不留下半套配置，已有凭据不覆盖', async () => {
  const values = new Map()
  const store = {
    resolve: ref => values.get(ref),
    set: (ref, value) => values.set(ref, { source: 'file', value }),
    unset: ref => values.delete(ref),
  }
  let published = false
  const publish = () => { published = true }
  await assert.rejects(provision(store, publish, ['sample', ' ']))
  assert.equal(published, false)
  assert.equal(values.size, 0)
  const keys = ['sample-a', 'sample-b']
  await assert.rejects(provision(store, () => { throw Error() }, keys))
  assert.equal(values.size, 0)
  await provision(store, publish, keys)
  assert.equal(published, true)
  await assert.rejects(provision(store, publish, keys.toReversed()))
  assert.equal(values.get('TEACHING_MINIMAX_CN_API_KEY').value, keys[0])
  assert.equal(values.get('TEACHING_OPENDESIGN_API_KEY').value, keys[1])
})
