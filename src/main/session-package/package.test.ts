import { createHash } from 'node:crypto'
import { describe, it, expect } from 'vitest'
import type { AgentStatus } from '@shared/agent-host'
import { isThreadEntry } from '@shared/thread'
import { MOVE_PART_BYTES } from '@shared/session-move'
import { chatArg } from './args'
import { decode, encode, type Chat } from './codec'
import { adopt, collect, type Ask } from './conversation'

const chat: Chat = {
  title: 'History',
  agentId: 'codex',
  createdAt: 12345,
  messages: [
    { role: 'user', text: 'old question', at: 100, images: [] },
    { role: 'agent', text: 'old answer', at: 101, images: [] },
  ],
}
const agent = { id: 'codex' } as AgentStatus

function untrusted(data: unknown) {
  const json = JSON.stringify(data)
  const hex = createHash('sha256').update(json).digest('hex')
  return Buffer.from('KiteChat/1\n' + hex + '\n' + json)
}

describe('Portable conversation files', () => {
  it('validates the operation before presenting a native dialog', () => {
    expect(chatArg('save', 'id-123')).toEqual(['save', 'id-123'])
    expect(chatArg('open', '/folder')).toEqual(['open', '/folder'])
    for (const args of [
      ['save', '../x'],
      ['open', null],
      ['open', 'a\0b'],
      ['run', 'folder'],
    ]) {
      expect(() => chatArg(args[0], args[1])).toThrow()
    }
  })
  it('rejects corrupt or unsupported files and unsafe roles even with a correct checksum', () => {
    const saved = encode(chat)
    expect(() => decode(saved.subarray(0, saved.length - 1))).toThrow('damaged')
    expect(() => decode(Buffer.from('KiteChat/8\n'))).toThrow('version')
    expect(() => decode(Buffer.from('{}'))).toThrow('invalid')
    for (const entry of [
      { role: 'tool', text: 'run', images: [] },
      { role: 'agent', text: 'x', images: [{ mimeType: 'image/svg+xml', data: 'eA==' }] },
      { role: 'agent', text: 'x', images: [{ mimeType: 'image/png', data: 'not base64' }] },
    ]) {
      expect(() => decode(untrusted({ ...chat, messages: [entry] }))).toThrow('invalid')
    }
  })
  it('creates fresh passive messages and never trusts commands, permissions or local paths from a file', () => {
    const saved = untrusted({
      ...chat,
      projectPath: '/elsewhere',
      permissions: 'all',
      messages: [
        {
          ...chat.messages[0],
          id: 'owned',
          command: 'test',
          approval: true,
          attached: [{ path: 'private' }],
        },
        {
          ...chat.messages[1],
          streaming: true,
          attachments: [{ kind: 'device', deviceId: 'private' }],
        },
      ],
    })
    const result = JSON.parse(Buffer.from(decode(saved).bytes).toString())
    expect(result.entries).toEqual([
      { kind: 'user', id: 'e:1', content: [{ type: 'text', text: 'old question' }], at: 100 },
      {
        kind: 'agent',
        id: 'e:2',
        markdown: 'old answer',
        attachments: [],
        streaming: false,
        at: 101,
      },
    ])
    expect(result.entries.every(isThreadEntry)).toBe(true)
  })
  it('masks known secrets and preserves chronological order, timestamps and deduplicated pictures across pages', async () => {
    const secret = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123'
    const bytes = Buffer.from('image')
    const picture = { kind: 'image', blob: 'pic', mimeType: 'image/png' }
    const ask = (async (method: string) => {
      if (method === 'sessions.blob') return { mimeType: 'image/png', bytes }
      if (method === 'sessions.snapshot')
        return {
          session: chat,
          entries: [
            { kind: 'agent', at: 9, markdown: secret, attachments: [picture] },
            { kind: 'tool', title: 'not carried' },
          ],
          older: 7,
        }
      if (method === 'sessions.page')
        return {
          entries: [
            { kind: 'user', approval: true, content: [{ type: 'text', text: 'not carried' }] },
            {
              kind: 'user',
              at: 6,
              content: [
                { type: 'text', text: 'first' },
                { type: 'ref', ref: picture },
              ],
            },
          ],
          older: null,
        }
      throw Error(method)
    }) as Ask
    const source = await collect(ask, 'id')
    const encoded = encode(source.chat)
    expect(encoded.toString()).not.toContain(secret)
    const restored = JSON.parse(Buffer.from(decode(encoded).bytes).toString())
    expect(restored.entries.map((e: { at: number }) => e.at)).toEqual([6, 9])
    expect(restored.entries.every(isThreadEntry)).toBe(true)
    expect(restored.blobs).toHaveLength(1)
    expect(restored.blobs[0].data).toBe(bytes.toString('base64'))
  })
  it('stages only thread chunks and rolls back a failed import without finishing the source', async () => {
    const input = decode(encode(chat))
    const calls: string[] = []
    const ask = (async (method: string) => {
      calls.push(method)
      if (method === 'moves.apply') throw Error('rejected')
      return {}
    }) as Ask
    await expect(
      adopt(ask, { ...input, bytes: new Uint8Array(MOVE_PART_BYTES + 1) }, agent, '/path'),
    ).rejects.toThrow('rejected')
    expect(calls).toEqual([
      'moves.prepare',
      'moves.receive',
      'moves.receive',
      'moves.apply',
      'moves.undo',
    ])
  })
})
