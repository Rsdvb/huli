import { test, expect } from 'vitest'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { Bridge, choices } from '../../../tools/isolation/adapter.mjs'
import { isPanelRequest } from '@shared/isolation-panel'

test('only a fresh owner decision for this project, account and session can change a grant', async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kite panel ')))
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const dir = join(root, 'isolation', 'clones', 'd86acf3dc6')
  const cwd = join(root, 'work')
  mkdirSync(dir, { recursive: true })
  mkdirSync(cwd)
  const save = (key: string, data: unknown) =>
    writeFileSync(join(dir, key + '.json'), JSON.stringify(data))
  save('config', {})
  save('clone', { id: 'd86acf3dc6', name: 'WorkA', single_account: true })
  save('account-space', { version: 1, subject: '1'.repeat(64) })
  save('claude-accounts', { accounts: [{ id: 'a'.repeat(24), number: 1, status: 'ready' }] })
  const profile = join(root, 'isolation', 'config.json')
  const choice = choices(profile)[0].value
  const bridge = new Bridge({
    cli: join(dir, 'unused'),
    runtime: join(root, 'isolation', 'acp'),
    collection: root,
    hostAvailable: true,
    profile,
    send: () => {},
    discover: async () => [],
  })
  const opened = await bridge.request('session/new', { cwd })
  const sessionId = opened.sessionId
  const read = (change?: unknown) =>
    bridge.request('_kite/isolation/access', { sessionId, choice, change })
  await expect(read()).rejects.toThrow()
  await bridge.request('session/set_config_option', {
    sessionId,
    configId: 'cage-environment',
    value: choice,
  })
  const first = await read()
  const change = {
    revision: first.revision,
    flags: 1,
    apps: [],
    all: false,
    target: '',
    remember: false,
  }
  expect(isPanelRequest({ sessionId, choice, change })).toBe(true)
  expect(isPanelRequest({ sessionId, choice, change: { ...change, flags: 32 } })).toBe(false)
  expect(isPanelRequest({ sessionId, choice, change: { ...change, remember: 'true' } })).toBe(false)
  await expect(read({ ...change, flags: 2 })).rejects.toThrow()
  await expect(read({ ...change, flags: 8 })).rejects.toThrow()
  await expect(read({ ...change, flags: 16, apps: ['a'.repeat(64)] })).rejects.toThrow()
  const snapshot = await read()
  const ok = { ...change, revision: snapshot.revision }
  const grant = await read(ok)
  expect(grant.flags).toBe(1)
  expect(grant.remember).toBe(false)
  await expect(read(ok)).rejects.toThrow()
  const strict = await read({ ...change, revision: grant.revision, flags: 0 })
  expect(strict.flags).toBe(0)
  save('account-space', { version: 1, subject: '2'.repeat(64) })
  await expect(read({ ...change, revision: strict.revision })).rejects.toThrow()
  await bridge.request('session/close', { sessionId })
})
