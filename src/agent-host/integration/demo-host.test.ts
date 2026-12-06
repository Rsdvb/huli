// Huli: the agent host of the review demo computer (tools/huli/README.md, Review demo computer)
// refuses a paired device whatever is not on the demo's list, whatever the remote host passed on,
// and knows no agent but the fake one. A window's port, the daemon's own, is served as before, and
// a host that is not the demo serves devices as before.

import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { startTestHost, type TestHost } from '../testing/harness'

const PHONE = { id: 'demo-phone', name: 'Reviewer' }

let t: TestHost | null = null

afterEach(async () => {
  await t?.stop()
  t = null
})

describe('Huli: the agent host of the review demo computer', () => {
  it('refuses a device what is not on the demo list, and runs the rest', async () => {
    t = await startTestHost({ demo: true })
    const outside = path.join(t.dir, 'outside')
    await mkdir(outside)
    const window = t.connect()
    await window.request('projects.add', { path: t.project })
    const phone = t.connect(PHONE)
    const request = (method: string, params: unknown) =>
      phone.request(method as never, params as never)
    for (const [method, params] of [
      ['projects.add', { path: outside }],
      ['projects.create', { parent: t.dir, name: 'x' }],
      ['paths.complete', { path: t.dir }],
      ['files.list', { projectPath: outside }],
      ['files.read', { projectPath: outside, path: 'a.txt' }],
      ['files.write', { projectPath: t.project, path: 'a.txt', text: 'x', version: null }],
      ['files.delete', { projectPath: t.project, paths: ['a.txt'] }],
      ['sessions.create', { agentId: 'claude-code', projectPath: t.project }],
      ['sessions.create', { agentId: 'fake-agent', projectPath: null }],
      ['sessions.create', { agentId: 'fake-agent', projectPath: outside }],
      [
        'sessions.create',
        { agentId: 'fake-agent', projectPath: t.project, worktree: { base: 'x' } },
      ],
      ['agents.install', { agentId: 'claude-code' }],
      ['agents.setApiKey', { agentId: 'fake-agent', key: 'x' }],
      ['git.push', { projectPath: t.project, remote: 'origin', branch: 'main' }],
      ['market.addMcp', {}],
      ['plugins.install', {}],
      ['routines.create', {}],
      ['bots.create', {}],
      ['webReader.install', undefined],
      ['computer.takeOver', {}],
      ['moves.receive', {}],
    ] as const) {
      await expect(request(method, params)).rejects.toMatchObject({ code: 'forbidden' })
    }

    const projects = (await request('projects.list', undefined)) as { path: string }[]
    expect(projects.map((project) => project.path)).toEqual([t.project])
    const session = (await request('sessions.create', {
      agentId: 'fake-agent',
      projectPath: t.project,
    })) as { id: string }
    await phone.open(session.id)
    await request('sessions.prompt', {
      sessionId: session.id,
      content: [{ type: 'text', text: 'hello' }],
    })
    await phone.untilEntry(session.id, (entry) => entry.kind === 'turn_end')
  })

  it('knows no agent but the fake one', async () => {
    t = await startTestHost({ demo: true, fakeAs: ['claude-code'] })
    const agents = (await t.connect(PHONE).request('agents.list', undefined)) as { id: string }[]
    expect(agents.map((agent) => agent.id)).toEqual(['fake-agent'])
  })

  it("serves the daemon's own port as before", async () => {
    t = await startTestHost({ demo: true })
    const outside = path.join(t.dir, 'outside')
    await mkdir(outside)
    const window = t.connect()
    expect(await window.request('projects.add', { path: outside })).toMatchObject({
      path: expect.any(String),
    })
  })
})

describe('Huli: an agent host that is not the demo', () => {
  it('serves paired devices as before', async () => {
    t = await startTestHost()
    const outside = path.join(t.dir, 'outside')
    await mkdir(outside)
    const phone = t.connect(PHONE)
    expect(await phone.request('projects.add', { path: outside })).toMatchObject({
      path: expect.any(String),
    })
  })
})
