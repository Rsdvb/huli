import { RECALL_CONTENT_CHARS, RECALL_MEMORIES_MAX, type RecalledMemory } from '@shared/thread'
import { toLf } from './session-updates'

const clip = (text: string, limit: number): string =>
  text.length > limit ? `${text.slice(0, limit - 1)}\u2026` : text

/** Huli: the memories of a `memory_recall`, checked and cut to size. */
export function recalledMemories(value: unknown): RecalledMemory[] {
  if (!Array.isArray(value)) return []
  const memories: RecalledMemory[] = []
  for (const item of value) {
    if (memories.length >= RECALL_MEMORIES_MAX) break
    if (typeof item !== 'object' || item === null) continue
    const memory = item as Record<string, unknown>
    if (typeof memory.path !== 'string' || memory.path === '') continue
    const scope =
      memory.scope === 'team' || memory.scope === 'organization' ? memory.scope : 'personal'
    const content =
      typeof memory.content === 'string' && memory.content.trim() !== ''
        ? clip(toLf(memory.content).trim(), RECALL_CONTENT_CHARS)
        : null
    memories.push({ path: memory.path, scope, ...(content !== null ? { content } : {}) })
  }
  return memories
}
