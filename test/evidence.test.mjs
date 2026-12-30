import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { added, fragment, messageBody, callBody, definitionBody, safeName, reviewedBody,
  workspaceName, workspaceBody, bodyMeta, bodyPage } from '../probe/evidence.mjs'
import { observe } from '../probe/observe.mjs'
import { call, result, event, end } from '../examples/events.mjs'

test('同句中的敏感范围被遮盖，工程读数与结论仍可读', () => {
  const result = '强度 32.6 MPa，提高 12.4%'
  for (const value of ['C:\\Users\\PRIVATE\\实验记录.txt', 'https://example.invalid/login?token=PRIVATE',
    'Authorization: Bearer PRIVATE', '密钥：PRIVATE', 'sk-PRIVATE123456', 'PRIVATE@example.invalid',
    '138-0000-0000', 'OpenAI_API_KEY=`PRIVATE`', '密码为“demo PRIVATE”', '“C:\\My Files\\PRIVATE.txt”', 'Claude Code', 'ChatGPT']) {
    const f = fragment(1, '回答', `已核对 ${value}，${result}。`)
    assert.equal(f.partial, true)
    assert.ok(f.text.startsWith('已核对') && f.text.endsWith(`${result}。`))
    assert.doesNotMatch(f.text, /PRIVATE|example\.invalid|138|openai|claude|chatgpt/i)
  }
  const engineering = '计算 80 km/h 下的 1/2 停车视距，q=0.15678901234 m³/s'
  assert.ok(fragment(2, '回答', `读取 C:\\demo\\a.csv ${engineering}`).text.endsWith(engineering))
})

const block = text => ({ type: 'text', text })
const message = (role, kind, ...content) => ({ role, source: { kind }, content })

function readPages(value) {
  const { pages, masked, truncated } = bodyMeta(value, 1)
  for (const invalid of [-1, 0.2, pages, '0', null]) assert.equal(bodyPage(value, invalid), undefined)
  return Array.from({ length: pages }, (_, page) => {
    const part = bodyPage(value, page)
    assert.equal(part.page, page)
    assert.equal(part.pages, pages)
    assert.equal(part.masked, masked)
    assert.equal(part.truncated, truncated)
    assert.ok(part.text.isWellFormed() && part.text.length <= 4096)
    return part.text
  }).join('')
}

test('工作区只接受原样的安全相对名，逐级检查隐藏、敏感和禁露名称', () => {
  const longest = '🧪'.repeat(120)
  for (const name of ['.', '甲组/第 2 次试验/强度 32.6 MPa.csv', 'src/index.js', longest]) {
    assert.equal(workspaceName(name), name)
  }
  for (const name of [null, '', longest + '1', '/tmp/x', '//server/share', 'C:/x', 'a\\b', 'a:b', 'a/',
    'a//b', 'a/./b', '../a', 'a/.. /b', 'a/%2e%2e/b', 'a/~/b', 'a/ b', 'a/b.', 'a/NUL.txt', 'COM¹',
    'a\0b', 'a\nb', '破损\ud800', 'a\u202eb', '.env.local', 'test/.git/config', '.ssh/id_rsa', 'a/id_ed25519',
    'config.local.json', 'a/credentials/b', 'a/private-key.txt', 'a/secrets.yml', 'a/access_token.txt',
    'a/cert.PEM.bak', 'a/私钥.txt', 'a/OpenAI.txt', 'a/Claude Code/结果', 'a/13800000000_试验.csv',
    'a/name@example.invalid', 'sk-PRIVATE123456.txt']) assert.equal(workspaceName(name), undefined, name)
})

test('已核工作区正文与差异在分页和截断前整体遮盖，保留读数和单位', () => {
  const reading = '强度 32.6MPa，提高 12.4%'
  const text = '数据\n'.padEnd(4092, ' ') + 'api_key=PRIVATE\n' +
    '- -----BEGIN OPENSSH PRIVATE KEY-----\n- ' + 'PRIVATE'.repeat(1000) + '\n- -----END OPENSSH PRIVATE KEY-----\n' +
    '+ 口令：“demo PRIVATE”，/home/PRIVATE/a，https://PRIVATE.invalid/，ChatGPT，' + reading
  const value = workspaceBody(text)
  assert.ok(value.masked && !value.truncated)
  const clean = readPages(value)
  assert.doesNotMatch(clean, /PRIVATE|ChatGPT|https?:|\/home\//i)
  assert.ok(clean.startsWith('数据') && clean.endsWith(reading))
  for (const partial of ['字'.repeat(131050) + '-----BEGIN PRIVATE KEY-----\nPRIVATE',
    'PRIVATE\n-----END RSA PRIVATE KEY-----\n', 'C:\\My Files\\PRIVATE.txt 1/2']) {
    const value = workspaceBody(partial)
    assert.ok(value.masked)
    assert.doesNotMatch(readPages(value), /PRIVATE/)
  }
  assert.ok(workspaceBody('C:\\My Files\\PRIVATE.txt 1/2').text.endsWith('1/2'))
  assert.equal(workspaceBody('字'.repeat(150000)).truncated, true)
  assert.equal(readPages(workspaceBody('')), '')
  for (const invalid of [null, {}, 'x\0y', 'x'.repeat(300000)]) assert.equal(workspaceBody(invalid), undefined)
})

test('实时和历史工具调用均不开放路径、写改内容、补丁、搜索词或命令，仅读取保留安全行窗', () => {
  const args = { file_path: 'PRIVATE.txt', path: 'PRIVATE', content: 'PRIVATE', old_string: 'PRIVATE',
    new_string: 'PRIVATE', input: 'PRIVATE', command: 'PRIVATE', pattern: 'PRIVATE', include: 'PRIVATE',
    description: 'PRIVATE', extra: { offset: 'PRIVATE' }, offset: 2, limit: 3 }
  for (const name of ['read', 'read_image', 'write', 'edit', 'apply_patch', 'glob', 'grep', 'pwsh', 'bash', 'present']) {
    const call = { type: 'tool-call', id: 'PRIVATE', name, arguments: JSON.stringify(args) }
    const history = message('assistant', 'model', block('32.6 MPa'), call, block('12.4%'))
    const direct = callBody(call), nested = messageBody(history)
    assert.ok(direct.masked && nested.masked)
    assert.deepEqual(JSON.parse(readPages(direct)), { name, arguments: name === 'read' ? { offset: 2, limit: 3 } : {} })
    const text = readPages(nested)
    assert.doesNotMatch(text, /PRIVATE|file_path/)
    assert.ok(text.startsWith('32.6 MPa') && text.includes(direct.text) && text.endsWith('12.4%'))
  }
  const invalid = { name: 'read', arguments: '{"offset":"PRIVATE","limit":{"value":"PRIVATE"}}' }
  assert.deepEqual(JSON.parse(callBody(invalid).text).arguments, {})
  assert.equal(callBody({ name: 'write', arguments: '["PRIVATE"]' }), undefined)
})

test('模拟：跨块和跨页的敏感值先遮盖，长指令首尾、段落、工程读数及空正文保留', () => {
  const first = 'Keep these rules.\n'.padEnd(4095, '.') + '🧪'
  const tail = '\n' + 'Always check results.\n'.repeat(400) + '32.6 MPa；12.4%\nEND'
  for (const [role, kind] of [['system', 'system-prompt'], ['developer', 'developer'], ['user', 'user-rpc'], ['assistant', 'model']]) {
    const value = messageBody(message(role, kind, block(first.padEnd(8188, ' ') + 'api_ke'), block('y=PRIVATE\n'), block(tail)))
    assert.ok(value.masked && !value.truncated)
    const text = readPages(value)
    assert.doesNotMatch(text, /PRIVATE/)
    assert.ok(text.startsWith(first) && text.endsWith(tail))
    assert.equal(readPages(messageBody(message(role, kind, block('')))), '')
  }
  const oversized = n => messageBody(message('user', 'user', block('x'.repeat(n))))
  assert.equal(oversized(150000).truncated, true)
  assert.equal(oversized(300000), undefined)
})

test('模拟：非公开来源与隐藏字段不取值，已获准正文不因同条附件或推理而消失', () => {
  let reads = 0
  const trap = () => { reads++; throw Error('PRIVATE') }
  for (const [role, kind, principal] of [['user', 'runtime-context'], ['user', 'user-rpc', 'other'],
    ['system', 'unknown'], ['developer', 'runtime-context'], ['assistant', 'other'], ['tool', 'tool']]) {
    const source = { kind, ...(principal && { principal }) }
    assert.equal(messageBody({ role, source, get content() { return trap() } }), undefined)
  }
  const value = messageBody({ role: 'assistant', source: { kind: 'model', get replayState() { return trap() } },
    content: [{ type: 'reasoning', get text() { return trap() } }, { type: 'image', get attachment() { return trap() } },
      { type: 'text', hidden: true, get text() { return trap() } }, block('32.6 MPa')] })
  assert.equal(readPages(value), '32.6 MPa')
  assert.equal(value.masked, true)
  const system = message('system', 'system-prompt', block('start <tool-result>PRIVATE</tool-result>'),
    block('<runtime-context>PRIVATE</runtime-context> END'))
  assert.doesNotMatch(messageBody(system).text, /PRIVATE/)
  assert.match(messageBody(system).text, /^start .* END$/)
  const notice = message('developer', 'tool-registry', { type: 'tool-addition', toolName: 'measure_box' })
  assert.equal(JSON.parse(messageBody(notice).text).toolName, 'measure_box')
  assert.equal(reads, 0)
})

test('模拟：工具保留嵌套定义、约束与参数，只展示安全 JSON；不触发未知字段或 toJSON', () => {
  let reads = 0
  const trap = () => { reads++; throw Error('PRIVATE') }
  const diameter = { type: 'number', minimum: 0, maximum: 32.6, multipleOf: 0.1 }
  const parameters = { type: 'object', properties: { samples: { type: 'array', items: { type: 'object',
    required: ['diameter'], properties: { diameter, password: { type: 'string', default: 'PRIVATE' },
      label: { type: 'string', enum: ['12.4%', 'PRIVATE@example.invalid', 'C:\\My Files\\PRIVATE'], examples: [{ api_key: 'PRIVATE' }] },
      'https://PRIVATE.invalid': { const: '密钥：PRIVATE' } } } } }, get internal() { return trap() } }
  const tool = { name: 'measure_box', description: 'Keep these rules.\n'.repeat(500) + 'END /home/PRIVATE/data',
    parameters, get execute() { return trap() }, toJSON: trap }
  const value = definitionBody(tool)
  const text = readPages(value)
  assert.equal(value.masked, true)
  assert.doesNotMatch(text, /PRIVATE|https?:/)
  const safe = JSON.parse(text)
  assert.ok(safe.description.includes('END'))
  const item = safe.parameters.properties.samples.items
  assert.deepEqual(item.required, ['diameter'])
  assert.deepEqual(item.properties.diameter, diameter)
  assert.equal(item.properties.password.type, 'string')
  assert.equal(item.properties.label.enum[0], '12.4%')
  const read = { name: 'read', description: 'Read lines', parameters: { type: 'object', required: ['file_path'],
    properties: { file_path: { type: 'string', description: 'Path to the file' } } } }
  assert.equal(definitionBody(read).masked, false)
  assert.deepEqual(JSON.parse(definitionBody(read).text), read)
  read.parameters.properties.file_path.default = 'PRIVATE'
  assert.doesNotMatch(definitionBody(read).text, /PRIVATE/)
  assert.equal(reads, 0)
  const args = { samples: [{ diameter: 32.6, token: 'PRIVATE', note: '12.4%' }] }
  const call = { name: tool.name, arguments: JSON.stringify(args), id: 'PRIVATE' }
  for (const result of [callBody(call), messageBody(message('assistant', 'model', { type: 'tool-call', ...call }))]) {
    const text = readPages(result)
    assert.doesNotMatch(text, /PRIVATE/)
    const [sample] = JSON.parse(text).arguments.samples
    assert.equal(sample.diameter, 32.6)
    assert.equal(sample.note, '12.4%')
  }
  assert.equal(callBody({ name: 'read', arguments: '{PRIVATE' }), undefined)
  assert.equal(safeName('模型'.repeat(65)), undefined)
  assert.doesNotMatch(safeName('tool_ChatGPT'), /chatgpt/i)
  parameters.properties.self = parameters
  assert.equal(definitionBody(tool), undefined)
})

test('模拟：压缩前后引用不授予工具原文，材料只有范围与指纹同时匹配才可翻页', () => {
  const value = '32.6 MPa；12.4%\n密钥：PRIVATE'
  const quotes = '\n\n<recent-messages>\n[Tool result] <compacted-summary>PRIVATE</compacted-summary>\n</recent-messages>'
  for (const before of [true, false]) {
    const head = 'Refer to <compacted-summary>. <recent-messages> records the latest messages.'
    const result = messageBody(message('user', 'compact-checkpoint',
      block(`${head}${before ? quotes : ''}\n\n<compacted-summary>`), block(value), block(`</compacted-summary>${before ? '' : quotes}`)))
    assert.equal(bodyMeta(result, 4).quoted, true)
    assert.match(readPages(result), /32\.6 MPa；12\.4%/)
    assert.doesNotMatch(result.text, /PRIVATE|Tool result/)
  }
  const line = 'test '.repeat(2000) + '32.6 MPa；12.4% 密钥：PRIVATE'
  const grant = { lines: new Map([[2, createHash('sha256').update(line).digest('hex')]]) }
  const result = text => reviewedBody([block(text)], grant, { offset: 2, limit: 1 })
  const visible = readPages(result(`1: PRIVATE\n2: ${line}\n3: PRIVATE`))
  assert.match(visible, /32\.6 MPa；12\.4%/)
  assert.doesNotMatch(visible, /PRIVATE/)
  for (const invalid of ['2: PRIVATE', `1: ${line}`, `2: ${line}\n2: ${line}`]) assert.equal(result(invalid), undefined)
})

test('模拟：整批已提交，当前通知看不到未来；会话新增不等于请求包含', () => {
  const session = { id: 's', seq: 0, get surface() { throw Error() } }
  const scope = observe(session, 'A')
  session.seq = 5
  for (const e of [call(0), result(1), event(2, 'request/context'), event(3, 'assistant/message'), end(4)]) {
    session.currentBatchPublication = e
    scope.accept(session, e)
    const view = scope.snapshot()
    assert.equal(view.requestInclusion, '未知')
    assert.equal(view.records.at(-1).batch, true)
    assert.equal(view.changes.length, e.seq === 0 ? 0 : 1)
    if (!e.seq) assert.doesNotMatch(JSON.stringify(view), /晨星拓印|completed/)
    else assert.deepEqual(view.changes[0], { layer: '会话新增', from: 0, to: 1, result: 1 })
  }
  const hidden = observe(session, 'B')
  hidden.accept(session, call(5))
  hidden.accept(session, result(6))
  assert.deepEqual(hidden.snapshot().changes, [])
  assert.doesNotMatch(JSON.stringify(hidden.snapshot()), /晨星拓印/)
})

test('模拟：独立请求边界与包含证据；单端、隐藏、跨任务或跨层不可比', () => {
  const scope = { run: Symbol(), layer: '请求包含', turn: 1, result: 42 }
  // Synthetic, explicitly scoped request inventories; never fed into Host events.
  const position = (seq, ids) => ({ ...scope, seq, present: ids?.includes(scope.result) })
  const a = position(3, [20]), b = position(4, [20, 42])
  assert.equal(b.present, true)
  assert.equal(added(a, b).layer, '请求包含')
  for (const before of [null, position(3), b, { ...a, turn: 2 }, { ...a, run: Symbol() },
    { ...a, result: 20 }, { ...a, layer: '会话新增' }]) assert.equal(added(before, b), null)
  assert.equal(added(b, position(5)), null)
})
