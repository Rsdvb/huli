import { test } from 'vitest'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, lstatSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  Bridge,
  choices,
  selectAccount,
  validateStatus,
} from '../../../tools/isolation/adapter.mjs'

test('a draft sees newly linked accounts and drops revoked choices without switching VMs', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'kite-draft-'))
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const id = 'd86acf3dc6'
  const dir = join(root, 'clones', id)
  const profile = join(root, 'config.json')
  mkdirSync(dir, { recursive: true })
  const save = (name: string, value: unknown) =>
    writeFileSync(join(dir, name + '.json'), JSON.stringify(value))
  save('clone', { id, name: 'WorkA', single_account: true })
  save('config', {})
  save('account-space', { version: 1, subject: '1'.repeat(64) })
  const bridge = new Bridge({
    cli: join(root, 'unused'),
    profile,
    collection: root,
    send: () => {},
  })
  const opened = await bridge.request('session/new', { cwd: root })
  assert.ok('sessionId' in opened)
  const set = async (configId: string, value: string) => {
    const result = await bridge.request('session/set_config_option', {
      sessionId: opened.sessionId,
      configId,
      value,
    })
    assert.ok('configOptions' in result)
    const option = result.configOptions.find((o: { id: string }) => o.id === 'cage-environment')
    assert.ok(option)
    return option
  }
  const link = (char: string) =>
    save('claude-accounts', { accounts: [{ id: char.repeat(24), number: 1, status: 'ready' }] })
  assert.equal((await set('effort', 'auto')).options.length, 1)
  link('a')
  const original = choices(profile)[0].value
  assert.equal((await set('cage-environment', original)).currentValue, original)
  assert.equal((await set('effort', 'high')).currentValue, original)
  link('b')
  const fresh = await set('model', 'default')
  assert.equal(fresh.currentValue, 'cage-default')
  assert.deepEqual(
    fresh.options.map((o: { value: string }) => o.value),
    ['cage-default', choices(profile)[0].value],
  )
  await assert.rejects(set('cage-environment', original))
  await bridge.request('session/close', { sessionId: opened.sessionId })
})

test('no fallback to the old main profile, unbound spaces, or a replacement account', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'kite-adapter-'))
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const config = join(root, 'config.json')
  const id = 'd86acf3dc6'
  const dir = join(root, 'clones', id)
  const save = (d: string, f: string, x: unknown) =>
    writeFileSync(join(d, f + '.json'), JSON.stringify(x))
  const roster = (n: string) => ({ accounts: [{ id: n.repeat(24), number: 1, status: 'ready' }] })
  mkdirSync(dir, { recursive: true })
  save(root, 'claude-accounts', roster('a'))
  save(dir, 'claude-accounts', roster('b'))
  save(dir, 'clone', { name: 'WorkA', id, single_account: true })
  save(dir, 'config', {})
  save(dir, 'account-space', { version: 1 })
  assert.deepEqual(choices(config), [])
  assert.throws(() => selectAccount(config, 'cage-default'), /Claude Code.*旧 Cage/)
  save(dir, 'account-space', { version: 1, subject: '1'.repeat(64) })
  const options = choices(config)
  assert.equal(options.length, 1)
  assert.equal(selectAccount(config, options[0].value).selector, 'b'.repeat(24))
  assert.throws(() => selectAccount(config, 'cage-default'), /选择已授权/)
  save(dir, 'claude-accounts', {
    accounts: [{ ...roster('b').accounts[0], desktop_status: 'ready', code_unlinked: true }],
  })
  assert.deepEqual(choices(config), [])
  assert.throws(() => selectAccount(config, options[0].value), /Claude Code/)
  save(dir, 'claude-accounts', roster('b'))
  const hint = options[0].profile
  assert.equal(selectAccount(config, options[0].value, hint).selector, 'b'.repeat(24))
  assert.throws(() => selectAccount(config, options[0].value, config))
  save(dir, 'claude-accounts', roster('c'))
  assert.throws(() => selectAccount(config, options[0].value, hint))
  assert.throws(() => selectAccount(config, options[0].value))
  save(dir, 'clone', { name: 'WorkA', id, single_account: false })
  assert.deepEqual(choices(config), [])
})
test('paused, unverifiable or expired guest networks fail closed', () => {
  const gate = {
    mode: 'open',
    policy_verified: true,
    until: new Date(Date.now() + 60000).toISOString(),
  }
  const state = {
    ready: true,
    vm_running: true,
    network_open: true,
    safety: { gate },
    projects: [],
  }
  assert.equal(validateStatus(state, process.cwd()), null)
  for (const patch of [
    { vm_running: false },
    { account_locked: true },
    { network_open: false },
    { network_paused: true },
    { safety: {} },
    { safety: { gate: { ...gate, policy_verified: false } } },
    { safety: { gate: { ...gate, until: '2000-01-01' } } },
    { projects: ['one', 'two'] },
  ]) {
    assert.throws(() => validateStatus({ ...state, ...patch }, process.cwd()))
  }
})

test('shared chat requires a current opt-in for each identity and never reassigns an old session', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'kite-shared-'))
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const profile = join(root, 'config.json'),
    id = 'd86acf3dc6',
    dir = join(root, 'clones', id)
  mkdirSync(dir, { recursive: true })
  const save = (n: string, v: unknown) => writeFileSync(join(dir, n + '.json'), JSON.stringify(v))
  save('clone', { name: 'WorkA', id })
  save('config', {})
  const rows = [1, 2, 3].map((number) => ({
    number,
    id: String(number).repeat(24),
    status: 'ready',
  }))
  save('claude-accounts', { accounts: rows })
  assert.deepEqual(choices(profile), [])
  const info = lstatSync(dir, { bigint: true })
  const grant = (account: (typeof rows)[number]) => {
    const token = createHash('sha256')
      .update(
        [id, String(info.dev), String(info.ino), account.id, String(account.number)].join(':'),
      )
      .digest('hex')
    const file = join(dir, 'kite-chat-' + token + '.allow')
    writeFileSync(file, token)
    return file
  }
  const file = grant(rows[0])
  grant(rows[1])
  const roster = choices(profile)
  assert.equal(roster.length, 2)
  assert.equal(selectAccount(profile, roster[1].value).selector, rows[1].id)
  rmSync(file)
  assert.throws(() => selectAccount(profile, roster[0].value))
  assert.equal(choices(profile).length, 1)
  save('claude-accounts', { accounts: [{ ...rows[1], id: rows[2].id }] })
  assert.throws(() => selectAccount(profile, roster[1].value))
  save('claude-accounts', { accounts: rows })
  save('account-space', { version: 1 })
  assert.deepEqual(choices(profile), [])
})
