import { readFileSync } from 'node:fs'

export const lines = readFileSync(new URL('./s1/课程安排表.txt', import.meta.url), 'utf8').trim().split(/\r?\n/)
export const text = lines.map((line, i) => `${i + 1}: ${line}`).join('\n')
export const event = (seq, type, data = {}) => ({ seq, type, data: { turn: 1, step: 1, ...data } })
export const call = (seq, callId = 'c', args = {}) => event(seq, 'tool/call', {
  callId, name: 'read', arguments: JSON.stringify({ file_path: '课程安排表.txt', ...args }),
})
export const result = (seq, callId = 'c', isError = false, body = text) => event(seq, 'tool/result', {
  message: { role: 'tool', source: { kind: 'tool', callId }, toolCallId: callId, isError,
    content: [{ type: 'text', text: body }] },
  ...(isError ? { error: { code: 'FS_NOT_FOUND' } } : {}),
})
export const end = (seq, kind = 'completed') => event(seq, 'turn/end', { reason: { kind } })
