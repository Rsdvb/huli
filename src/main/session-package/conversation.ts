import { randomBytes } from 'node:crypto'
import type { AgentStatus, HostMethod, HostParams, HostResult } from '@shared/agent-host'
import type { ContentRef, ThreadEntry } from '@shared/thread'
import { MOVE_PART_BYTES } from '@shared/session-move'
import {
  ChatError,
  MAX_BYTES,
  MAX_MESSAGES,
  type Chat,
  type Message,
  type Picture,
  type Prepared,
} from './codec'

export type Ask = <M extends HostMethod>(method: M, params: HostParams<M>) => Promise<HostResult<M>>

/** Page all the way back, retaining only the message fields and image data. */
export async function collect(
  ask: Ask,
  sessionId: string,
): Promise<{ chat: Chat; omitted: number }> {
  const snapshot = await ask('sessions.snapshot', { sessionId, from: 0 })
  let omitted = 0,
    size = 0,
    count = 0,
    pictures = 0
  const pages: Message[][] = []
  const picture = async (ref: ContentRef): Promise<Picture | null> => {
    let mimeType: string | undefined
    let blob: string | undefined
    let data: string | undefined
    if (ref.kind === 'image') {
      mimeType = ref.mimeType
      if ('data' in ref) data = ref.data
      else blob = ref.blob
    } else if (ref.kind === 'attachment' && ref.attachment.type === 'image') {
      mimeType = ref.attachment.mimeType ?? undefined
      blob = ref.attachment.blob ?? undefined
    }
    if (blob) {
      const stored = await ask('sessions.blob', { sessionId, hash: blob }).catch(() => null)
      if (!stored) return null
      mimeType = stored.mimeType || mimeType
      data = Buffer.from(stored.bytes).toString('base64')
    }
    if (!data || !mimeType || !/^image\/(png|jpe?g|webp|avif|bmp|gif)$/.test(mimeType)) return null
    size += data.length
    if (++pictures > 2000 || size > MAX_BYTES) throw new ChatError('large')
    return { mimeType, data }
  }
  const page = async (entries: ThreadEntry[]) => {
    const messages: Message[] = []
    for (const entry of entries) {
      if (entry.kind !== 'user' && entry.kind !== 'agent') continue
      if (entry.kind === 'user' && (entry.approval || entry.kettu)) continue
      const text =
        entry.kind === 'agent'
          ? entry.markdown
          : entry.content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n')
      size += Buffer.byteLength(text)
      if (size > MAX_BYTES) throw new ChatError('large')
      const refs =
        entry.kind === 'agent'
          ? entry.attachments
          : entry.content.flatMap((c) => (c.type === 'ref' ? [c.ref] : []))
      const images: Picture[] = []
      for (const ref of refs) {
        const pic = await picture(ref)
        if (pic) images.push(pic)
        else omitted++
      }
      if (!text && !images.length) continue
      if (++count > MAX_MESSAGES) throw new ChatError('large')
      messages.push({ role: entry.kind, text, images, at: entry.at })
    }
    pages.push(messages)
  }
  await page(snapshot.entries)
  let before = snapshot.older
  while (before !== null) {
    const older = await ask('sessions.page', { sessionId, before })
    if (older.older !== null && older.older >= before) throw new ChatError('invalid')
    await page(older.entries)
    before = older.older
  }
  const { title, agentId, createdAt } = snapshot.session
  return {
    chat: { title: title ?? '', agentId, createdAt, messages: pages.reverse().flat() },
    omitted,
  }
}

/** Never install software, restore an account or enable an agent on a file's say-so. */
export function candidates(agents: AgentStatus[], pack: Prepared): AgentStatus[] {
  const ready = agents.filter(
    (a) =>
      a.registered !== false &&
      !a.uninstalled &&
      !a.disabled &&
      a.signIn !== 'required' &&
      (a.state === 'available' || a.state === 'starting' || a.state === 'ready'),
  )
  const rank = (a: AgentStatus) => (a.harnessId === pack.agentId ? 0 : 2) + (a.isDefault ? 0 : 1)
  return ready.sort((a, b) => rank(a) - rank(b))
}

/** Import a new independent copy using the same first-turn carry as a session handoff.
 * Only the user-selected, registered project may receive it. No source move is finished. */
export async function adopt(ask: Ask, pack: Prepared, agent: AgentStatus, projectPath: string) {
  const moveId = randomBytes(16).toString('hex')
  const name = 'thread'
  const { bytes, sha256 } = pack
  const size = bytes.byteLength
  try {
    await ask('moves.prepare', {
      moveId,
      project: { path: projectPath, conversationOnly: true },
      url: null,
    })
    for (let offset = 0; offset < size; offset += MOVE_PART_BYTES) {
      await ask('moves.receive', {
        moveId,
        name,
        offset,
        size,
        bytes: bytes.slice(offset, offset + MOVE_PART_BYTES),
      })
    }
    const result = await ask('moves.apply', {
      moveId,
      files: [{ name, size, sha256 }],
      git: null,
      worktree: null,
      conversation: {
        kind: 'carry',
        acpSessionId: '',
        cwd: projectPath,
        platform: process.platform,
      },
      agentId: agent.id,
      title: pack.title || null,
      createdAt: pack.createdAt,
    })
    await ask('moves.commit', { moveId })
    return result
  } catch (error) {
    await ask('moves.undo', { moveId }).catch(() => {})
    throw error
  }
}
