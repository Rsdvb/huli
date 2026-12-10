// Huli: Kite's own cases of the hidden sessions a side question opens, kept when Kettu trimmed
// hidden-sessions.test.ts and side-chat.test.ts: from agy 1.5.21 on only a side question prompts
// one, which is wiped after; no hidden session opens where the agent cannot remove it unseen.

import { describe, expect, it, vi } from 'vitest'
import type { AgentConnection } from '../connection'
import { answerHidden } from '../side-chat'
import {
  asksSideInHidden,
  hiddenRemoval,
  promptsHidden,
  removesHiddenSessions,
  removesHiddenSessionsForVersion,
  wipesHidden,
} from './hidden-sessions'

const both = { closeSession: true, deleteSession: true }

describe('hidden session removal', () => {
  it("lets agy's side questions alone prompt a hidden session from 1.5.21 on, then wipes it", () => {
    expect(hiddenRemoval('antigravity', both, '1.5.21')).toBe('close-wipe')
    expect(hiddenRemoval('antigravity', both, '1.6.0')).toBe('close-wipe')
    expect(hiddenRemoval('antigravity', { ...both, closeSession: false }, '1.5.21')).toBeNull()
    expect(promptsHidden('close-wipe', 'side')).toBe(true)
    // Lightweight tasks and reports would start an agy process for each reply.
    expect(promptsHidden('close-wipe')).toBe(false)
    expect(promptsHidden('close-wipe', 'titles')).toBe(false)
    expect(promptsHidden('close-wipe', 'options')).toBe(false)
    expect(wipesHidden('close-wipe')).toBe(true)
    expect(removesHiddenSessions('antigravity')).toBe(false)
    expect(asksSideInHidden('antigravity')).toBe(true)
    expect(asksSideInHidden('opencode')).toBe(true)
    expect(asksSideInHidden('deepseek')).toBe(false)
    expect(removesHiddenSessionsForVersion('antigravity', '1.5.21')).toBe(false)
    expect(removesHiddenSessionsForVersion('antigravity', null)).toBe(false)
  })
})

describe('a side question answered in a hidden session', () => {
  const connect = (changes: Record<string, unknown> = {}) => {
    const calls: string[] = []
    const connection = {
      hiddenSessions: true,
      newSession: vi.fn(async (_dir: string, options: { hidden?: string }) => {
        calls.push(`new:${options.hidden}`)
        return { sessionId: 'hidden-1', config: [] }
      }),
      collect: vi.fn(async () => {
        calls.push('collect')
        return ['Because.']
      }),
      cancel: vi.fn(async () => {}),
      removeHidden: vi.fn(async (sessionId: string) => {
        calls.push(`remove:${sessionId}`)
      }),
      setConfigOption: vi.fn(async () => []),
      ...changes,
    }
    return { calls, runtime: { connection: connection as unknown as AgentConnection } }
  }
  const request = {
    dir: '/kite/agent-reports',
    prompt: 'Why?',
    model: null,
    signal: new AbortController().signal,
    text: () => {},
    log: () => {},
  }

  it("asks in one opened for a side question, as agy's own sessions take it, and removes it", async () => {
    // agy 1.5.21: no hidden session may be prompted for anything but a side question.
    const agy = connect({ hiddenSessions: false, sideSessions: true })
    expect(await answerHidden(agy.runtime, request)).toBe('Because.')
    expect(agy.calls).toEqual(['new:side', 'collect', 'remove:hidden-1'])

    const other = connect()
    expect(await answerHidden(other.runtime, request)).toBe('Because.')
    expect(other.calls).toEqual(['new:side', 'collect', 'remove:hidden-1'])
  })

  it('opens none where the agent cannot remove one without a trace', async () => {
    const keeps = connect({ hiddenSessions: true, sideSessions: false })
    await expect(answerHidden(keeps.runtime, request)).rejects.toThrow()
    expect(keeps.calls).toEqual([])
    const older = connect({ hiddenSessions: false })
    await expect(answerHidden(older.runtime, request)).rejects.toThrow()
    expect(older.calls).toEqual([])
  })
})
