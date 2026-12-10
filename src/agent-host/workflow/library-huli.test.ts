// Huli: Kite's own case of the workflow library's stored data and the recycle bin, kept when Kettu
// trimmed library.test.ts: a removed workflow keeps its file, approved copy and record until it
// is purged, and no list or read reaches it meanwhile.

import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { HostError } from '../errors'
import { emptyWorkflowsFile, WorkflowLibrary, type WorkflowsFile } from './library'

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const TEXT = `format: 1
name: Quick fix
steps:
  - id: fix
    name: Fix
    prompt: Fix it.
    outcomes:
      - name: Done
        end: done
`

function library(data: WorkflowsFile = emptyWorkflowsFile()) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'kite-workflows-'))
  const dir = path.join(root, 'workflows')
  const approvedDir = path.join(root, 'workflow-approved')
  mkdirSync(dir, { recursive: true })
  dirs.push(root)
  let saved = structuredClone(data)
  const lib = new WorkflowLibrary({
    dir,
    approvedDir,
    file: {
      load: async () => structuredClone(saved),
      save: (value) => {
        saved = structuredClone(value)
      },
      flush: async () => {},
    },
    knownTools: () => ({ mcp: new Set(), skills: new Set() }),
    log: () => {},
    fetch: async () => new Response('', { status: 404 }),
  })
  return { lib, dir, approvedDir, saved: () => saved }
}

describe('Huli: the workflow library and the recycle bin', () => {
  it('keeps a removed workflow, its file and pins, out of every list until it is restored', async () => {
    const { lib, dir, approvedDir, saved } = library()
    await lib.load()
    const added = await lib.add({ kind: 'file', name: 'quick.yaml', text: TEXT })
    await lib.approve(added.id, added.hash)
    await lib.remove(added.id)
    expect(await lib.list()).toEqual([])
    // Its approved copy stays in the bin with it.
    expect(existsSync(path.join(approvedDir, `${added.id}.yaml`))).toBe(true)
    await expect(lib.read(added.id)).rejects.toThrow(HostError)
    await expect(lib.resolve(added.id)).rejects.toThrow(HostError)
    await expect(lib.remove(added.id)).rejects.toThrow(HostError)
    expect(saved().entries[added.id]).toMatchObject({ deletedAt: expect.any(Number) })
    const binned = await lib.binned()
    expect(binned).toEqual([
      { id: added.id, name: 'Quick fix', deletedAt: expect.any(Number), size: TEXT.length },
    ])
    // A new workflow by the same name takes another id, leaving the binned one's file alone.
    const again = await lib.add({ kind: 'file', name: 'quick.yaml', text: TEXT })
    expect(again.id).not.toBe(added.id)
    expect(lib.restore(added.id)).toBe(true)
    expect(lib.restore(added.id)).toBe(false)
    const back = await lib.read(added.id)
    expect(back.entry).toMatchObject({ id: added.id, approval: 'approved' })
    expect(back.text).toBe(TEXT)
    await lib.remove(added.id)
    await lib.purge([added.id])
    expect(existsSync(path.join(approvedDir, `${added.id}.yaml`))).toBe(false)
    expect(saved().entries[added.id]).toBeUndefined()
    await expect(stat(path.join(dir, `${added.id}.yaml`))).rejects.toThrow()
  })
})
