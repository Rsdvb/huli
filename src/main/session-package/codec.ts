// A file can come from anyone. Only exchange text and embedded raster images.
// Never replay tool calls, permission decisions, local file references or agent configuration.
import { createHash } from 'node:crypto'
import { isAgentId, harnessOf } from '@shared/agents'
import type { AgentId, ContentRef, ThreadEntry, UserContent } from '@shared/thread'
import { maskSecrets } from '../session-export/mask'

export const MAX_BYTES = 96 * 1024 * 1024
export const MAX_MESSAGES = 50_000
const MAGIC = 'KiteChat/1\n'
const HEADER = MAGIC.length + 65
const RASTER = /^image\/(?:png|jpeg|jpg|gif|webp|avif|bmp)$/
export type Picture = { mimeType: string; data: string }
export interface Message {
  role: 'user' | 'agent'
  text: string
  images: Picture[]
  at?: number
}
export interface Chat {
  title: string
  agentId: AgentId
  createdAt: number
  messages: Message[]
}
export type Prepared = Omit<Chat, 'messages'> & {
  count: number
  bytes: Uint8Array
  sha256: string
}
export class ChatError extends Error {
  constructor(readonly reason: 'invalid' | 'version' | 'large' | 'empty' | 'damaged') {
    super(reason)
  }
}

function digest(data: Uint8Array) {
  return createHash('sha256').update(data).digest('hex')
}

function check(ok: unknown): asserts ok {
  if (!ok) throw new ChatError('invalid')
}

function titleOf(title: string): string {
  return title
    .replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, ' ')
    .trim()
    .slice(0, 256)
}

/** Encode only the selected fields. The checksum detects damage, not authorship. */
export function encode(chat: Chat): Buffer {
  if (!chat.messages.length) throw new ChatError('empty')
  if (chat.messages.length > MAX_MESSAGES) throw new ChatError('large')
  const safe: Chat = {
    title: titleOf(maskSecrets(chat.title)),
    createdAt: chat.createdAt,
    agentId: harnessOf(chat.agentId),
    messages: chat.messages.map(({ role, text, images, at }) => ({
      role,
      text: maskSecrets(text),
      at,
      images: images.map(({ mimeType, data }) => ({ mimeType, data })),
    })),
  }
  const body = Buffer.from(JSON.stringify(safe))
  if (body.length + HEADER > MAX_BYTES) throw new ChatError('large')
  return Buffer.concat([Buffer.from(MAGIC + digest(body) + '\n'), body])
}

function time(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= 8640000000000000
  )
}

export function decode(file: Buffer): Prepared {
  if (file.length > MAX_BYTES) throw new ChatError('large')
  const head = file.subarray(0, HEADER).toString('utf8')
  check(head.startsWith('KiteChat/'))
  if (!head.startsWith(MAGIC)) throw new ChatError('version')
  const body = file.subarray(HEADER)
  if (head !== MAGIC + digest(body) + '\n') throw new ChatError('damaged')
  let chat: Chat
  try {
    chat = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)) as Chat
  } catch {
    throw new ChatError('invalid')
  }
  check(
    chat &&
      typeof chat.title === 'string' &&
      chat.title.length <= 256 &&
      isAgentId(chat.agentId) &&
      time(chat.createdAt),
  )
  check(Array.isArray(chat.messages) && chat.messages.length <= MAX_MESSAGES)
  if (!chat.messages.length) throw new ChatError('empty')
  const blobs = new Map<string, { hash: string; mime: string; data: string }>()
  let imageCount = 0
  const entries = chat.messages.map((msg, index): ThreadEntry => {
    check(msg && (msg.role === 'user' || msg.role === 'agent') && typeof msg.text === 'string')
    check(msg.at === undefined || time(msg.at))
    check(Array.isArray(msg.images) && (msg.text.length || msg.images.length))
    imageCount += msg.images.length
    check(imageCount <= 2000)
    const refs = msg.images.map((image): ContentRef => {
      check(image && typeof image.mimeType === 'string' && RASTER.test(image.mimeType))
      check(typeof image.data === 'string' && image.data.length > 0)
      const bytes = Buffer.from(image.data, 'base64')
      check(bytes.toString('base64') === image.data)
      const hash = digest(bytes)
      blobs.set(hash, { hash, mime: image.mimeType, data: image.data })
      return { kind: 'image', mimeType: image.mimeType, blob: hash }
    })
    const meta = { id: 'e:' + (index + 1), ...(msg.at !== undefined ? { at: msg.at } : {}) }
    if (msg.role === 'agent')
      return { ...meta, kind: 'agent', markdown: msg.text, streaming: false, attachments: refs }
    const content: UserContent[] = msg.text ? [{ type: 'text', text: msg.text }] : []
    for (const ref of refs) content.push({ type: 'ref', ref })
    return { ...meta, kind: 'user', content }
  })
  const bytes = Buffer.from(JSON.stringify({ entries, blobs: [...blobs.values()] }))
  if (bytes.length > MAX_BYTES) throw new ChatError('large')
  return {
    title: titleOf(chat.title),
    createdAt: chat.createdAt,
    agentId: harnessOf(chat.agentId),
    count: entries.length,
    bytes,
    sha256: digest(bytes),
  }
}
