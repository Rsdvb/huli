import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { choices, selectAccount, validateStatus } from './adapter.mjs'

test('no fallback to the old main profile, unbound spaces, or a replacement account', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'kite-adapter-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const config = join(root, 'config.json')
  const id = 'd86acf3dc6'
  const dir = join(root, 'clones', id)
  const save = (d, f, x) => writeFileSync(join(d, f + '.json'), JSON.stringify(x))
  const roster = (n) => ({ accounts: [{ id: n.repeat(24), number: 1, status: 'ready' }] })
  mkdirSync(dir, { recursive: true })
  save(root, 'claude-accounts', roster('a'))
  save(dir, 'claude-accounts', roster('b'))
  save(dir, 'clone', { name: 'WorkA', id, single_account: true })
  save(dir, 'config', {})
  save(dir, 'account-space', { version: 1 })
  assert.deepEqual(choices(config), [])
  save(dir, 'account-space', { version: 1, subject: '1'.repeat(64) })
  const options = choices(config)
  assert.equal(options.length, 1)
  assert.equal(selectAccount(config, options[0].value).selector, 'b'.repeat(24))
  assert.throws(() => selectAccount(config, 'cage-default'))
  save(dir, 'claude-accounts', roster('c'))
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
