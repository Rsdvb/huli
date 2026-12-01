// Huli: the ledger of agy's hidden sessions of side questions still to remove, read back at the
// next start: what earlier runs left, never what this run opened.

import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  HiddenLeftovers,
  MAX_HIDDEN_LEFTOVERS,
  hiddenLeftoversFile,
  parseHiddenLeftoversFile,
} from './hidden-leftovers'
import { tempFolder } from './testing/temp'

const log = () => {}
const ID = '3f1c2a9e-7b4d-4c1a-9e2f-0a1b2c3d4e5f'
const NEXT = '0b1c2d3e-4f5a-4b6c-9d7e-8f9a0b1c2d3e'

describe('the hidden leftovers file', () => {
  it('gives the next start what this one left, and not what it opened itself', async () => {
    const dir = await tempFolder('kite-leftovers-')
    const first = new HiddenLeftovers(hiddenLeftoversFile(dir, log), () => 7)
    await first.add('antigravity', ID)
    await first.add('antigravity', NEXT)
    await first.forget('antigravity', NEXT.toUpperCase())
    expect(await first.leftBefore()).toEqual([])
    await first.flush()
    expect(
      JSON.parse(await readFile(path.join(dir, 'state', 'hidden-leftovers.json'), 'utf8')),
    ).toEqual({
      version: 1,
      sessions: [{ agentId: 'antigravity', acpSessionId: ID, at: 7 }],
    })

    const again = new HiddenLeftovers(hiddenLeftoversFile(dir, log), () => 9)
    await again.add('antigravity', NEXT)
    expect(await again.leftBefore()).toEqual([{ agentId: 'antigravity', acpSessionId: ID, at: 7 }])
    // Opened again in this run, it is this run's.
    await again.add('antigravity', ID)
    expect(await again.leftBefore()).toEqual([])
  })

  it('reads past malformed and repeated entries, and keeps the newest when there are too many', () => {
    expect(parseHiddenLeftoversFile({ sessions: 'no' })).toBe('sessions is not a list')
    const parsed = parseHiddenLeftoversFile({
      sessions: [
        { agentId: 'antigravity', acpSessionId: ID, at: 1 },
        { agentId: 'antigravity', acpSessionId: ID, at: 2 },
        { agentId: 'nobody here', acpSessionId: NEXT, at: 1 },
        { agentId: 'antigravity', acpSessionId: '', at: 1 },
        { agentId: 'antigravity', acpSessionId: NEXT },
        'no',
      ],
    })
    expect(parsed).toEqual({
      version: 1,
      sessions: [
        { agentId: 'antigravity', acpSessionId: ID, at: 1 },
        { agentId: 'antigravity', acpSessionId: NEXT, at: 0 },
      ],
    })
    const many = Array.from({ length: MAX_HIDDEN_LEFTOVERS + 2 }, (_, i) => ({
      agentId: 'antigravity',
      acpSessionId: `s-${i}`,
      at: i,
    }))
    const kept = parseHiddenLeftoversFile({ sessions: many })
    expect(typeof kept === 'object' && kept.sessions.length).toBe(MAX_HIDDEN_LEFTOVERS)
    expect(typeof kept === 'object' && kept.sessions[0]!.acpSessionId).toBe('s-2')
  })
})
