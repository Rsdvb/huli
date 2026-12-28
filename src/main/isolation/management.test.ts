import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { createProfile, loadProfile, parseRequest } from './profile'
import { removeProfile } from './remove'
import { clipboardPolicy, setClipboardPolicy, localClipboard } from './clipboard-policy'
import { ensureTransfers } from './transfers'
import { claimGateway, foreignGateway } from './legacy'

async function fixture() {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'kite-management-')))
  onTestFinished(() => rm(base, { recursive: true, force: true }))
  const root = join(base, 'Kite Isolation')
  const id = await createProfile(root, 'kyc pro')
  const profile = join(root, 'clones', id)
  const slot = join(root + '-clone-downloads', id)
  return { base, root, id, profile, slot }
}

it('allows fixed settings destinations but never takes a path or removes a linked profile', () => {
  for (const action of ['settings', 'network', 'recovery', 'storage', 'reset']) {
    expect(parseRequest({ action, id: 'legacy', path: 'x', confirm: true })).toEqual({
      action,
      id: 'legacy',
    })
    expect(() => parseRequest({ action, id: '../legacy' })).toThrow()
  }
  for (const id of ['legacy', 'legacy-1234567890', '../profile', '']) {
    expect(() => parseRequest({ action: 'remove', id })).toThrow()
  }
})

it('normalizes only the transfer slot and preserves existing downloads and the private profile', async () => {
  const { base, root, id, slot, profile } = await fixture()
  await mkdir(slot, { recursive: true })
  const record = join(profile, 'environment.json')
  await writeFile(record, JSON.stringify({ directory: slot }))
  await writeFile(join(slot, 'file'), 'download')
  const choose = vi.fn(async () => base)
  await ensureTransfers(root, id, choose)
  const target = await realpath(slot)
  expect(JSON.parse(await readFile(record, 'utf8'))).toEqual({
    directory: slot,
    identity_directory: slot,
  })
  expect(target).not.toMatch(/\s/)
  expect(await readFile(join(target, 'file'), 'utf8')).toBe('download')
  await ensureTransfers(root, id, choose)
  expect(await realpath(slot)).toBe(target)
  expect(choose).not.toHaveBeenCalled()
  expect((await loadProfile(root, id)).config).toBe(join(profile, 'config.json'))
})

it('keeps a pre-existing VM identity and refuses to modify broken records', async () => {
  const { root, id, base, slot, profile } = await fixture()
  const file = join(profile, 'environment.json')
  await writeFile(file, '{')
  await expect(ensureTransfers(root, id, async () => base)).rejects.toThrow()
  expect(await readFile(file, 'utf8')).toBe('{')
  const before = JSON.stringify({ directory: slot, identity_directory: join(base, 'original') })
  await writeFile(file, before)
  await ensureTransfers(root, id, async () => base)
  expect(await readFile(file, 'utf8')).toBe(before)
})

it('allows a separate parent, supports cancelling, and never adopts an unrelated junction', async () => {
  const { base } = await fixture()
  const root = join(base, 'User Name', 'Kite')
  const id = await createProfile(root, 'test')
  const slot = join(root + '-clone-downloads', id)
  await expect(ensureTransfers(root, id, async () => undefined)).rejects.toThrow('chooseTransfer')
  await expect(ensureTransfers(root, id, async () => root)).rejects.toThrow('chooseTransfer')
  await ensureTransfers(root, id, async () => base)
  await rename(slot, slot + '.old')
  await symlink(base, slot, 'junction')
  await expect(ensureTransfers(root, id, async () => base)).rejects.toThrow()
  expect(await realpath(slot)).toBe(base)
})

it('never deletes on cancellation, engine refusal or replacement while the dialog was open', async () => {
  const { root, id, profile } = await fixture()
  const trash = vi.fn(async () => {})
  const idle = vi.fn(async () => false)
  await expect(removeProfile(root, id, { confirm: async () => false, idle, trash })).resolves.toBe(
    false,
  )
  expect(idle).not.toHaveBeenCalled()
  await expect(removeProfile(root, id, { confirm: async () => true, idle, trash })).rejects.toThrow(
    'stopFirst',
  )
  await expect(
    removeProfile(root, id, {
      confirm: async () => {
        await rename(profile, profile + '.old')
        await createProfile(root, 'kyc pro')
        return true
      },
      idle,
      trash,
    }),
  ).rejects.toThrow('stale')
  expect(idle).toHaveBeenCalledTimes(1)
  expect(trash).not.toHaveBeenCalled()
})

it('does not transfer or remove anything while a controller is present', async () => {
  const { base, root, id, profile } = await fixture()
  await writeFile(join(profile, 'control.json'), '{}')
  const confirm = vi.fn(async () => true)
  await expect(ensureTransfers(root, id, async () => base)).rejects.toThrow('stopFirst')
  await expect(
    removeProfile(root, id, { confirm, idle: async () => true, trash: async () => {} }),
  ).rejects.toThrow('stopFirst')
  expect(confirm).not.toHaveBeenCalled()
})

it('restores the slot after trash failure and keeps old downloads out of a recreated profile', async () => {
  const { base, root, id, profile, slot } = await fixture()
  await ensureTransfers(root, id, async () => base)
  const target = await realpath(slot)
  await writeFile(join(slot, 'file'), 'keep')
  const checks = { confirm: async (name: string) => name === 'kyc pro', idle: async () => true }
  await expect(
    removeProfile(root, id, {
      ...checks,
      trash: async () => {
        throw Error('trashFailed')
      },
    }),
  ).rejects.toThrow('trashFailed')
  expect(await realpath(slot)).toBe(target)
  await expect(
    removeProfile(root, id, {
      ...checks,
      trash: async (folder) => {
        expect(folder).toBe(profile)
        await rename(folder, join(base, 'trash'))
      },
    }),
  ).resolves.toBe(true)
  expect(await createProfile(root, 'kyc pro')).toBe(id)
  await ensureTransfers(root, id, async () => base)
  expect(await realpath(slot)).not.toBe(target)
  expect(await readFile(join(target, 'file'), 'utf8')).toBe('keep')
  await expect(readFile(join(slot, 'file'))).rejects.toMatchObject({ code: 'ENOENT' })
})

it('remembers a clipboard choice only for this incarnation of a local VM', async () => {
  const { root, id, profile } = await fixture()
  const config = join(profile, 'config.json')
  const before = await clipboardPolicy(config)
  expect(before.mode).toBe('ask')
  const action = { action: 'clipboard', id, mode: 'allow', token: before.token }
  expect(parseRequest(action)).toEqual(action)
  for (const patch of [{ id: 'legacy' }, { mode: true }, { token: '' }])
    expect(() => parseRequest({ ...action, ...patch })).toThrow()
  await setClipboardPolicy(config, before.token, 'allow')
  expect((await clipboardPolicy(config)).mode).toBe('allow')
  await setClipboardPolicy(config, before.token, 'deny')
  expect((await clipboardPolicy(config)).mode).toBe('deny')
  await setClipboardPolicy(config, before.token, 'ask')
  expect((await clipboardPolicy(config)).mode).toBe('ask')
  await setClipboardPolicy(config, before.token, 'allow')
  await rename(profile, profile + '-old')
  await createProfile(root, 'kyc pro')
  expect((await clipboardPolicy(config)).mode).toBe('ask')
  await expect(setClipboardPolicy(config, before.token, 'allow')).rejects.toThrow()
})

it('never reuses a local clipboard decision on another connection or a remote target', () => {
  const connection = 'a'.repeat(64)
  const context = { mode: 'local', connection_id: connection }
  expect(localClipboard(context, connection)).toBe(true)
  expect(localClipboard({ ...context, mode: 'remote' }, connection)).toBe(false)
  expect(localClipboard(context, 'b'.repeat(64))).toBe(false)
  expect(localClipboard({ mode: 'local', connection_id: '' }, '')).toBe(false)
})

it('tells the desktop gateway Kite opened from one of another running program', async () => {
  const { profile } = await fixture()
  const config = join(profile, 'config.json')
  const entry = join(profile, 'desktop-entry')
  const record = join(entry, 'control.json')
  await mkdir(entry)
  expect(await foreignGateway(config)).toBe(false)
  await writeFile(record, JSON.stringify({ pid: process.pid }))
  expect(await foreignGateway(config)).toBe(true)
  // It stays after its window closed, for as long as the VM runs.
  await claimGateway(config)
  expect(await foreignGateway(config)).toBe(false)
  // Another one took its place.
  await rename(record, record + '.old')
  await writeFile(record, JSON.stringify({ pid: process.pid }))
  expect(await foreignGateway(config)).toBe(true)
  // A record left by a power cut has no process, and an unreadable one is not ours to judge.
  await writeFile(record, JSON.stringify({ pid: 2147483646 }))
  expect(await foreignGateway(config)).toBe(false)
  await writeFile(record, '{')
  expect(await foreignGateway(config)).toBe(true)
})
