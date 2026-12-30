// Huli: the review demo computer's side of pairing (tools/huli/README.md, Review demo computer):
// the long-lived demo code adds any device that has it without asking, within the cap and the
// limits, and a demo device is refused what is not on the demo's list before the agent host
// hears of it.

import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { deviceId } from '@shared/remote/device'
import { isOlderApp } from '@shared/remote/app-version'
import { guestKindOf } from '@shared/remote/guest-may'
import { generateKeyPair, type KeyPair } from '@shared/remote/noise'
import { parsePairingLink, type PairingState } from '@shared/remote/pairing'
import { ARCHIVED_SESSIONS_LAZY_FEATURE } from '@shared/remote/protocol'
import { importRelayKey, newRelaySeed, relayHostId } from '@shared/remote/relay'
import { startTestHost, type TestHost } from '../agent-host/testing/harness'
import { ActivityLog } from './activity'
import { DemoPairing } from './demo-pairing'
import { DeviceStore } from './devices'
import { PairingCodes } from './pairing'
import { RemoteServer } from './server'
import { connectDevice } from './testing/device'
import { memoryPorts, memoryTransports } from './testing/memory'

const DAY = 24 * 60 * 60 * 1000

let agent: TestHost | null = null
const cleanups: (() => Promise<void>)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
  await agent?.stop()
  agent = null
})

async function setup(
  options: {
    demo?: boolean
    maxDevices?: number
    deviceDays?: number
    limits?: ConstructorParameters<typeof DemoPairing>[0]['limits']
  } = {},
) {
  agent = await startTestHost()
  const clock = { now: Date.now() }
  const now = () => clock.now
  const logs: string[] = []
  const log = (level: string, message: string) => logs.push(`${level}: ${message}`)
  const devices = await DeviceStore.load(agent.dir, log, now)
  const activity = await ActivityLog.load(agent.dir, log, now)
  await mkdir(path.join(agent.dir, 'remote', 'uploads'), { recursive: true })
  const hostKey = await generateKeyPair()
  const heard = new Map<number, PairingState[]>()
  const pairing = new PairingCodes({
    hostKey: hostKey.publicKey,
    addresses: () => [],
    send: (codeId, state) => heard.set(codeId, [...(heard.get(codeId) ?? []), state]),
  })
  const secret = crypto.getRandomValues(new Uint8Array(32))
  const demo =
    options.demo === false
      ? null
      : new DemoPairing({
          secret,
          maxDevices: options.maxDevices ?? 20,
          deviceDays: options.deviceDays ?? 14,
          ...(options.limits ? { limits: options.limits } : {}),
          now,
        })
  const forwarded: unknown[] = []
  const host = agent.host
  const project = agent.project
  const server = new RemoteServer({
    staticKey: hostKey,
    devices,
    activity,
    pairing,
    host: { name: 'Kite Demo', platform: 'linux', version: '0.0.0-test' },
    uploads: path.join(agent.dir, 'remote', 'uploads'),
    openAgentPort: async (device) => {
      const [remoteEnd, agentEnd] = memoryPorts()
      host.connect(
        {
          ...agentEnd,
          onMessage: (listener) =>
            agentEnd.onMessage((data) => {
              forwarded.push(data)
              listener(data)
            }),
        } as Parameters<typeof host.connect>[0],
        device,
      )
      return remoteEnd
    },
    openTerminalPort: async () => {
      throw new Error('A demo device reached the terminal host')
    },
    openDevicePort: async () => {
      throw new Error('A demo device reached the device host')
    },
    admin: async (_deviceId, method) => {
      forwarded.push({ admin: method })
      return { result: null }
    },
    listPorts: async () => {
      throw new Error('A demo device listed the ports')
    },
    changed: () => {},
    log,
    now,
    ...(demo ? { demo: { pairing: demo, project } } : {}),
  })
  cleanups.push(() => server.stop('stopping'))
  const pairWith = (code: Uint8Array, key: KeyPair, name = 'iPhone') => {
    const [deviceEnd, hostEnd] = memoryTransports()
    server.accept(hostEnd, 'official-relay')
    return connectDevice({
      transport: deviceEnd,
      hostKey: hostKey.publicKey,
      key,
      psk: code,
      hello: {
        client: { kind: 'ios', version: '1.0.0', platform: 'iOS 26.1' },
        device: { name, model: 'iPhone 17' },
      },
    })
  }
  const connect = (key: KeyPair) => {
    const [deviceEnd, hostEnd] = memoryTransports()
    server.accept(hostEnd, 'official-relay')
    return connectDevice({ transport: deviceEnd, hostKey: hostKey.publicKey, key })
  }
  return {
    server,
    devices,
    activity,
    pairing,
    heard,
    demo,
    secret,
    hostKey,
    project,
    logs,
    forwarded,
    clock,
    pairWith,
    connect,
  }
}

describe('Huli: pairing with the demo code', () => {
  it('adds every device that has it, without asking anyone', async () => {
    const t = await setup()
    for (const name of ['Reviewer 1', 'Reviewer 2', 'Reviewer 3']) {
      const key = await generateKeyPair()
      const phone = await t.pairWith(t.secret, key, name)
      const id = await deviceId(key.publicKey)
      expect(await phone.first).toMatchObject({ type: 'welcome', device: { id, name } })
      phone.close()
    }
    expect(t.devices.list().map((device) => device.name)).toEqual([
      'Reviewer 1',
      'Reviewer 2',
      'Reviewer 3',
    ])
    // Nobody opened a code, and nobody was asked.
    expect(t.heard.size).toBe(0)
    // The code stays: the same one adds the next device.
    expect(t.demo!.current()).not.toBeNull()
  })

  it('lets a demo device in again as a paired one, and runs its sessions', async () => {
    const t = await setup()
    const key = await generateKeyPair()
    const first = await t.pairWith(t.secret, key)
    await first.first
    first.close()
    const again = await t.connect(key)
    expect(await again.first).toMatchObject({ type: 'welcome' })
    const session = await again.port.request('sessions.create', {
      agentId: 'fake-agent',
      projectPath: t.project,
    })
    expect(session).toMatchObject({ agentId: 'fake-agent', projectPath: t.project })
  })

  it('takes no device with another secret, and the owner still answers for their own code', async () => {
    const t = await setup()
    const stranger = await t.pairWith(
      crypto.getRandomValues(new Uint8Array(32)),
      await generateKeyPair(),
    )
    expect(await stranger.closing).toBeNull()
    expect(t.devices.list()).toEqual([])

    t.pairing.open(1)
    const waiting = t.heard.get(1)!.at(-1)!
    if (waiting.state !== 'waiting') throw new Error('The code is not waiting')
    const owners = await t.pairWith(parsePairingLink(waiting.link)!.secret, await generateKeyPair())
    await expect.poll(() => t.heard.get(1)!.at(-1)!.state).toBe('confirm')
    expect(t.devices.list()).toEqual([])
    const asked = t.heard.get(1)!.at(-1)!
    if (asked.state !== 'confirm' || !asked.attempt) throw new Error('Expected confirm attempt')
    t.pairing.answer(1, { add: false, name: 'x', attempt: asked.attempt })
    expect(await owners.closing).toEqual({ type: 'closing', reason: 'rejected' })
  })

  it('is no code at all on a host that is not the demo', async () => {
    const t = await setup({ demo: false })
    const phone = await t.pairWith(t.secret, await generateKeyPair())
    expect(await phone.closing).toBeNull()
    expect(t.devices.list()).toEqual([])
    expect(t.server.refused).toBe(1)
  })

  it('keeps to the cap, letting go the device used least recently that is away', async () => {
    const t = await setup({ maxDevices: 2 })
    const keys = [await generateKeyPair(), await generateKeyPair(), await generateKeyPair()]
    const ids = await Promise.all(keys.map((key) => deviceId(key.publicKey)))
    for (const [i, key] of keys.slice(0, 2).entries()) {
      t.clock.now += 1000
      const phone = await t.pairWith(t.secret, key, `Phone ${i}`)
      await phone.first
      phone.close()
    }
    await expect.poll(() => t.server.online()).toEqual([])
    t.clock.now += 1000
    const third = await t.pairWith(t.secret, keys[2]!, 'Phone 2')
    expect(await third.first).toMatchObject({ type: 'welcome' })
    expect(t.devices.list().map((device) => device.id)).toEqual([ids[1], ids[2]])
    expect(t.activity.list(ids[0]!).at(0)).toMatchObject({ kind: 'removed' })

    // With every device connected, a new one is turned away.
    const second = await t.connect(keys[1]!)
    await second.first
    const fourth = await t.pairWith(t.secret, await generateKeyPair())
    expect(await fourth.closing).toEqual({ type: 'closing', reason: 'busy' })
    expect(t.devices.list()).toHaveLength(2)
  })

  it('adds only so many devices in a window and in a day', async () => {
    const t = await setup({
      limits: { perWindow: 2, windowMs: 60_000, perDay: 3, atOnce: 4 },
    })
    const pairOne = async () => {
      const phone = await t.pairWith(t.secret, await generateKeyPair())
      const first = await Promise.race([phone.first, phone.closing.then(() => null)])
      phone.close()
      return first !== null
    }
    expect(await pairOne()).toBe(true)
    expect(await pairOne()).toBe(true)
    expect(await pairOne()).toBe(false)
    t.clock.now += 61_000
    expect(await pairOne()).toBe(true)
    t.clock.now += 61_000
    // The day's three are used.
    expect(await pairOne()).toBe(false)
    t.clock.now += DAY
    expect(await pairOne()).toBe(true)
    expect(t.devices.list()).toHaveLength(4)
  })

  it('forgets a demo device once its days are over', async () => {
    const t = await setup({ deviceDays: 14 })
    const key = await generateKeyPair()
    const phone = await t.pairWith(t.secret, key)
    await phone.first
    phone.close()
    await expect.poll(() => t.server.online()).toEqual([])
    t.clock.now += 13 * DAY
    await t.server.sweep()
    expect(t.devices.list()).toHaveLength(1)
    t.clock.now += 2 * DAY
    await t.server.sweep()
    expect(t.devices.list()).toEqual([])
    const back = await t.connect(key)
    expect(await back.closing).toEqual({ type: 'closing', reason: 'removed' })
  })

  it('takes a new code once rotated, and the old one no more', async () => {
    const t = await setup()
    const next = crypto.getRandomValues(new Uint8Array(32))
    t.demo!.setSecret(next)
    const old = await t.pairWith(t.secret, await generateKeyPair())
    expect(await old.closing).toBeNull()
    const fresh = await t.pairWith(next, await generateKeyPair())
    expect(await fresh.first).toMatchObject({ type: 'welcome' })
  })

  it("makes a link of the host's key, the secret and the relay", async () => {
    const secret = crypto.getRandomValues(new Uint8Array(32))
    const demo = new DemoPairing({ secret, maxDevices: 20, deviceDays: 14 })
    const hostKey = crypto.getRandomValues(new Uint8Array(32))
    const id = await relayHostId((await importRelayKey(await newRelaySeed())).publicKey)
    const relay = { id, urls: ['https://relay.example.test'] }
    const payload = parsePairingLink(demo.link(hostKey, [], relay))!
    expect(payload.secret).toEqual(secret)
    expect(payload.hostKey).toEqual(hostKey)
    expect(payload.relay).toEqual(relay)
  })
})

describe("Huli: a demo device's requests", () => {
  it('are refused past the demo list before the agent host or the parent hears them', async () => {
    const t = await setup()
    const phone = await t.pairWith(t.secret, await generateKeyPair())
    await phone.first
    const request = (method: string, params: unknown) =>
      phone.port.request(method as never, params as never)
    for (const [method, params] of [
      ['projects.add', { path: '/etc' }],
      ['paths.complete', { path: '/' }],
      ['files.read', { projectPath: '/', path: 'etc/passwd' }],
      ['files.write', { projectPath: t.project, path: 'a.txt', text: 'x', version: null }],
      ['sessions.create', { agentId: 'claude-code', projectPath: t.project }],
      ['sessions.create', { agentId: 'fake-agent', projectPath: null }],
      ['sessions.runCommand', { sessionId: 's', code: 'ls' }],
      ['git.push', { projectPath: t.project, remote: 'origin', branch: 'main' }],
      ['market.addMcp', {}],
      ['plugins.install', {}],
      ['routines.create', {}],
      ['settings.update', { patch: {} }],
      ['remote.pair', {}],
      ['remote.status', undefined],
      ['updates.download', undefined],
      ['terminals.list', undefined],
      ['terminals.open', { projectPath: t.project }],
      ['devices.list', undefined],
      ['ports.list', { folders: [] }],
      ['ports.forward', { scope: '', port: 3010 }],
      ['preview.open', { port: 3010 }],
      ['artifacts.openFrame', {}],
    ] as const) {
      await expect(request(method, params)).rejects.toMatchObject({ code: 'forbidden' })
    }
    expect(t.forwarded).toEqual([])

    expect(await request('projects.list', undefined)).toEqual([])
    expect(await request('host.info', undefined)).toBeNull()
    expect(t.forwarded).toEqual([
      expect.objectContaining({ method: 'projects.list' }),
      { admin: 'host.info' },
    ])
  })

  it('take a phone’s message and new session, with the ids it sends them under', async () => {
    const t = await setup()
    const phone = await t.pairWith(t.secret, await generateKeyPair())
    const welcome = (await phone.first) as { features: string[] }
    expect(guestKindOf(welcome.features)).toBe('demo')
    // Refused the calls that list the archived ones apart, it gets them with the others.
    expect(welcome.features).not.toContain(ARCHIVED_SESSIONS_LAZY_FEATURE)
    const prompt = [{ type: 'text', text: 'Fix the date bug' }] as const
    const session = (await phone.port.request('sessions.create', {
      agentId: 'fake-agent',
      projectPath: t.project,
      clientId: 'c1',
      requestId: 'c1',
    })) as { id: string }
    await phone.port.request('sessions.queue', {
      sessionId: session.id,
      content: [...prompt],
      clientId: 'c2',
      requestId: 'c2',
    })
    expect(t.logs.filter((line) => line.includes('may not call'))).toEqual([])
  })

  it('are not told the computer runs an old app, whatever release the phone is', async () => {
    const t = await setup()
    const phone = await t.pairWith(t.secret, await generateKeyPair())
    const welcome = (await phone.first) as { host: { name: string; version: string } }
    expect(welcome.host).toMatchObject({ name: 'Kite Demo', version: 'demo' })
    expect(isOlderApp(welcome.host.version, '0.20991231.9999')).toBe(false)
  })

  it('hear nothing of the other devices, which would name the other reviewers', async () => {
    const t = await setup()
    const phone = await t.pairWith(t.secret, await generateKeyPair())
    await phone.first
    const other = { id: 'f'.repeat(32), name: "Ada's iPhone" }
    t.server.adminEvent({ type: 'remote.deviceJoined', device: other, via: 'code' }, null)
    t.server.adminEvent({ type: 'settings.changed', settings: {} } as never, null)
    const events = () =>
      phone.messages.flatMap((message) => {
        const { type, event } = message as { type?: string; event?: { type: string } }
        return type === 'event' && event ? [event.type] : []
      })
    await expect.poll(events).toContain('settings.changed')
    expect(events()).not.toContain('remote.deviceJoined')
  })

  it('opens no port forward to the computer', async () => {
    const t = await setup()
    const phone = await t.pairWith(t.secret, await generateKeyPair())
    await phone.first
    await phone.send({ type: 'forward.open', stream: -1, scope: '', port: 3010 })
    expect(await phone.closing).toEqual({ type: 'closing', reason: 'invalid' })
  })
})
