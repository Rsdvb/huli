import { mkdtemp, rm, writeFile, rename, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { it, onTestFinished, expect } from 'vitest'
import { confirmExit, summarize } from './status'
import { allowAccount, chatAccounts } from './chat-access'
import { parseRequest } from './profile'
it('only confirms a late handoff after the same controllers leave and the engine confirms idle', async () => {
  const run = (sequence: string[], idle = true) => {
    let checks = 0
    return confirmExit(
      'work/gateway',
      async () => sequence.shift() ?? '',
      async () => {
        checks++
        return idle
      },
      async () => {},
    ).then((ok) => ({ ok, checks }))
  }
  expect(await run(['gateway', 'gateway', '', ''])).toEqual({ ok: true, checks: 1 })
  expect(await run(['gateway', 'new'])).toEqual({ ok: false, checks: 0 })
  expect(await run(['', 'new'])).toEqual({ ok: false, checks: 1 })
  expect(await run([''], false)).toEqual({ ok: false, checks: 1 })
  expect(await run(Array(100).fill('gateway'))).toEqual({ ok: false, checks: 0 })
})

it('reports progress even when the local account is locked without disclosing logs or paths', () => {
  const progress = {
    phase: 'image',
    total: 100,
    received: 123,
    bytes_per_second: 40.5,
    label: 'private',
  }
  const job = { running: true, log: 'private', setup_progress: progress }
  const result = summarize({ data: { account_locked: true, job } })
  expect(result).toMatchObject({
    state: 'locked',
    installation: { phase: 'image', received: 100, speed: 40, mode: 'active' },
  })
  expect(JSON.stringify(result)).not.toContain('private')
  expect(
    summarize({ data: { job: { ...job, setup_progress: { ...progress, operation: 'verify' } } } })
      .installation?.speed,
  ).toBeUndefined()
  expect(
    summarize({ data: { job: { ...job, running: false, error: 'failed' } } }).installation?.mode,
  ).toBe('failed')
  expect(
    summarize({ data: { job: { ...job, running: false, canceled: true } } }).installation?.mode,
  ).toBe('paused')
  expect(summarize({ data: { job: { ...job, running: false } } }).installation).toBeUndefined()
})
it('only unlocks guest actions while the verified network lease is active', () => {
  const gate = { mode: 'open', policy_verified: true, until: '2030-01-01T00:00:00Z' }
  const data = { vm_running: true, ready: true, network_open: true, safety: { gate } }
  expect(summarize({ data }, 1).state).toBe('ready')
  expect(summarize({ data }, Date.parse(gate.until)).state).toBe('blocked')
  for (const change of [
    { network_error: 'bad' },
    { network_paused: true },
    { safety: {} },
    { vm_running: 'yes' },
    { account_locked: true },
    { job: { running: true } },
  ])
    expect(summarize({ data: { ...data, ...change } }, 1).state).not.toBe('ready')
})
it('requires the chosen account, approval, and the original clone directory', async () => {
  const base = await mkdtemp(join(tmpdir(), 'kite-control-'))
  onTestFinished(() => rm(base, { recursive: true, force: true }))
  const dir = join(base, 'clone')
  await mkdir(dir)
  const id = 'a'.repeat(10),
    config = join(dir, 'config.json')
  const roster = join(dir, 'claude-accounts.json')
  const save = (key: string) =>
    writeFile(
      roster,
      JSON.stringify({
        accounts: [{ id: key.repeat(24), number: 1, status: 'ready', email: 'private' }],
      }),
    )
  await save('a')
  const [row] = await chatAccounts(config, id)
  const token = row!.token
  expect(row?.enabled).toBe(false)
  expect(JSON.stringify(row)).not.toContain('private')
  const req = { action: 'chatAccess', id, token, allow: true, confirmed: true }
  expect(parseRequest(req)).toEqual(req)
  for (const change of [{ id: 'legacy' }, { token: 'bad' }, { confirmed: false }, { allow: 1 }])
    expect(() => parseRequest({ ...req, ...change })).toThrow()
  await allowAccount(config, id, token, true)
  expect((await chatAccounts(config, id))[0]?.enabled).toBe(true)
  await allowAccount(config, id, token, false)
  expect((await chatAccounts(config, id))[0]?.enabled).toBe(false)
  await save('b')
  await expect(allowAccount(config, id, token, true)).rejects.toThrow('stale')
  await rename(dir, join(base, 'moved'))
  await mkdir(dir)
  await save('a')
  await expect(allowAccount(config, id, token, true)).rejects.toThrow('stale')
})
