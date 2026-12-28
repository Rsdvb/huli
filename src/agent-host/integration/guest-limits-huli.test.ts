// Huli: guests the owner holds to one folder and one VM, or to watching, on a whole host: what
// reaches the agent of such a session, what its device is refused, and what holds once the owner
// changes his mind. The fake agent stands for the isolated one, with its messages listened to.

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { ISOLATION_AGENT_ID } from '@shared/isolation'
import type { DeviceGuest } from '@shared/remote/device'
import type { GuestLimit } from '@shared/remote/guest-limit'
import type { AgentLauncher } from '../agent-manager/deps'
import { createGitService } from '../git/service'
import { setIsolationRuntime } from '../host/isolation'
import {
  FAKE_AGENT_MAIN,
  inProcessLauncher,
  loadFakeAgent,
  startTestHost,
  type TestHost,
} from '../testing/harness'

const hosts: TestHost[] = []
afterEach(async () => {
  for (const host of hosts.splice(0)) await host.stop()
})

const VM = `cage-${'a'.repeat(24)}`
const LABMATE: DeviceGuest = { id: 'labmate-account', name: 'labmate' }
const forbidden = expect.objectContaining({ code: 'forbidden' }) as Error
const text = (value: string) => [{ type: 'text' as const, text: value }]

interface Sent {
  method?: string
  params?: { mcpServers?: unknown[]; _meta?: Record<string, unknown> }
}

/** The fake agent's launcher, with every message to the agent kept. */
async function listening(): Promise<{ launcher: AgentLauncher; sent: Sent[] }> {
  const base = inProcessLauncher(await loadFakeAgent())
  const sent: Sent[] = []
  const launch: AgentLauncher['launch'] = (...args) => {
    const run = base.launch(...args)
    const { transport } = run
    if (!('stream' in transport)) throw new Error('The fake agent has no stream')
    const tap = new TransformStream<Sent, Sent>({
      transform(message, controller) {
        sent.push(structuredClone(message))
        controller.enqueue(message)
      },
    })
    void tap.readable.pipeTo(transport.stream.writable as WritableStream).catch(() => {})
    const stream = { ...transport.stream, writable: tap.writable }
    return Object.assign(Object.create(run) as typeof run, { transport: { ...transport, stream } })
  }
  return { launcher: { launch }, sent }
}

async function setup(kind: GuestLimit['kind'] = 'folder') {
  const { launcher, sent } = await listening()
  // `plugin` is every agent a plugin brings, as Kite brings the isolated one.
  const host = await startTestHost({ launcher, fakeAs: ['plugin'], git: createGitService })
  hosts.push(host)
  await setIsolationRuntime(host.host.agents, {
    adapter: FAKE_AGENT_MAIN,
    bundle: host.dir,
    root: host.dir,
  })
  const limit: GuestLimit =
    kind === 'folder' ? { kind, path: host.project, environment: VM } : { kind }
  const guest = { ...LABMATE, limit }
  host.host.setGuests([guest])
  const connect = (as: DeviceGuest) =>
    host.connect({ id: 'a'.repeat(32), name: 'iPhone', guest: as, pluginAgents: true })
  return { host, sent, guest, limit, connect, phone: connect(guest), window: host.connect() }
}

it('runs a folder guest’s session in its VM alone, with none of this computer’s tools', async () => {
  const t = await setup()
  const start = { agentId: ISOLATION_AGENT_ID, projectPath: t.host.project }
  const { id } = await t.phone.request('sessions.create', { ...start, prompt: text('hello') })
  await t.phone.open(id)
  await t.phone.untilStatus(id, 'ready')
  const opened = t.sent.filter(({ method }) => method === 'session/new')
  expect(opened).toHaveLength(1)
  expect(opened[0]!.params).toMatchObject({ mcpServers: [], _meta: { 'kite/confined': VM } })
  const prompt = t.sent.find(({ method }) => method === 'session/prompt')
  expect(prompt!.params!._meta).toMatchObject({ 'kite/guest-vms': [VM] })
  await t.window.until(() => t.window.summary(id)?.guest !== undefined)
  expect(t.window.summary(id)?.guest).toEqual(LABMATE)

  // Neither the owner's window nor a changed agent takes the session out of the VM.
  await expect(
    t.window.request('sessions.switchAgent', { sessionId: id, agentId: 'fake-agent' } as never),
  ).rejects.toThrow()
  expect(t.sent.filter(({ method }) => method === 'session/new')).toHaveLength(1)

  for (const [method, params] of [
    ['sessions.create', { agentId: 'fake-agent', projectPath: t.host.project }],
    ['sessions.create', { ...start, projectPath: t.host.dir }],
    ['sessions.create', { ...start, options: { 'cage-environment': 'default' } }],
    ['sessions.fork', { sessionId: id }],
    ['sessions.isolationAccess', { sessionId: id }],
    ['git.status', { projectPath: t.host.project }],
    ['files.list', { projectPath: t.host.dir }],
    ['projects.add', { path: t.host.dir }],
  ] as const) {
    await expect(t.phone.request(method, params as never), method).rejects.toEqual(forbidden)
  }
  const agents = await t.phone.request('agents.list', undefined)
  expect(agents.filter((agent) => !agent.hidden).map((agent) => agent.id)).toEqual([
    ISOLATION_AGENT_ID,
  ])
  const projects = await t.phone.request('projects.list', undefined)
  expect(projects.map((project) => project.path)).toEqual([t.host.project])
})

it('lets a watching guest read what is shared with it, and start or send nothing', async () => {
  const t = await setup('watch')
  const { id } = await t.window.request('sessions.create', {
    agentId: 'fake-agent',
    projectPath: t.host.project,
  })
  await t.window.open(id)
  await t.window.untilStatus(id, 'ready')
  const share = { sessionId: id, guestId: LABMATE.id, access: 'send' as const }
  const { guests } = await t.window.request('sessions.share', share)
  expect(guests).toEqual([{ ...LABMATE, access: 'view', watch: true }])
  await t.phone.until(() => t.phone.summary(id)?.shared === 'view')
  await t.phone.open(id)
  for (const [method, params] of [
    ['sessions.prompt', { sessionId: id, content: text('hi') }],
    ['sessions.create', { agentId: ISOLATION_AGENT_ID, projectPath: t.host.project }],
    ['files.list', { projectPath: t.host.project }],
  ] as const) {
    await expect(t.phone.request(method, params as never), method).rejects.toEqual(forbidden)
  }
  expect(await t.phone.request('projects.list', undefined)).toEqual([])
})

it('stops what runs outside a guest’s new limit, and holds what began under the old one', async () => {
  const t = await setup()
  const start = { agentId: ISOLATION_AGENT_ID, projectPath: t.host.project }
  const { id } = await t.phone.request('sessions.create', {
    ...start,
    prompt: text('/parallel-permissions'),
  })
  await t.phone.open(id)
  await t.window.open(id)
  await t.phone.untilStatus(id, 'awaiting_permission')
  t.host.host.setGuests([{ ...LABMATE, limit: { kind: 'watch' } }])
  await t.window.untilStatus(id, 'ready')
  const watching = t.connect({ ...LABMATE, limit: { kind: 'watch' } })
  await expect(
    watching.request('sessions.prompt', { sessionId: id, content: text('more') }),
  ).rejects.toEqual(forbidden)

  // Let use everything, it goes on there and stays in the VM.
  t.host.host.setGuests([LABMATE])
  const full = t.connect(LABMATE)
  await full.open(id)
  await full.request('sessions.prompt', { sessionId: id, content: text('on') })
  await full.untilStatus(id, 'ready')
  await expect(
    full.request('sessions.switchAgent', { sessionId: id, agentId: 'fake-agent' } as never),
  ).rejects.toThrow()
  const opened = t.sent.filter(({ method }) => /^session\/(new|resume|load)$/.test(method ?? ''))
  expect(opened.every(({ params }) => params?._meta?.['kite/confined'] === VM)).toBe(true)
})

it('runs no git where a guest’s VM writes, until the owner lets it back', async () => {
  const t = await setup('watch')
  const { project } = t.host
  const git = (...args: string[]) => execFileSync('git', args, { cwd: project, stdio: 'pipe' })
  git('init', '-q', '-b', 'main')
  mkdirSync(path.join(project, 'src'))
  writeFileSync(path.join(project, 'src', 'a.txt'), 'a')
  const branches = () => t.window.request('git.branches', { projectPath: project })
  // A guest could have git start a program of its own this way.
  const ran = path.join(t.host.dir, 'ran')
  git(
    'config',
    'core.fsmonitor',
    `node -e "require('fs').writeFileSync('${ran.replace(/\\/g, '/')}','')"`,
  )

  t.host.host.setGuests([{ ...LABMATE, limit: { kind: 'folder', path: project, environment: VM } }])
  await t.window.request('git.status', { projectPath: project }).catch(() => undefined)
  await expect(branches()).rejects.toThrow()
  expect(existsSync(ran)).toBe(false)
  expect(t.host.sent).toContainEqual({ type: 'host:guest-folders', folders: [project] })

  // Held while a guest has it, and after that until the owner says so.
  t.host.host.releaseGuestFolder(project)
  await expect(branches()).rejects.toThrow()
  t.host.host.setGuests([])
  await expect(branches()).rejects.toThrow()
  git('config', '--unset', 'core.fsmonitor')
  t.host.host.releaseGuestFolder(project)
  await t.window.request('git.status', { projectPath: project })
})
