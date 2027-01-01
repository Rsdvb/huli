import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { macRuntime, macPins } from './mac-runtime'
import { rememberMacEngine, restoreMacEngine } from './mac-engine'

const hash = (s: string) => createHash('sha256').update(s).digest('hex')
const native = { archive: hash('zip'), helper: hash('platform') }
const pins = {
  ...native,
  cli: hash('engine'),
  network: hash('network'),
  signature: hash('manifest'),
}
async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'kite native ')))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const bundle = join(root, 'runtime')
  await mkdir(bundle)
  await writeFile(join(bundle, 'runtime.zip'), 'zip')
  const unpack = vi.fn(async (archive: string, dir: string) => {
    expect(archive).toBe(join(bundle, 'runtime.zip'))
    await writeFile(join(dir, 'kite-platform'), 'platform', { mode: 0o700 })
    const contents = join(dir, 'Cage.app', 'Contents')
    await mkdir(join(contents, 'Resources'), { recursive: true })
    await mkdir(join(contents, '_CodeSignature'))
    await writeFile(join(contents, 'Resources', 'cage'), 'engine', { mode: 0o700 })
    await writeFile(join(contents, 'Resources', 'mihomo'), 'network', { mode: 0o700 })
    await writeFile(join(contents, '_CodeSignature', 'CodeResources'), 'manifest')
  })
  const verify = vi.fn<(app: string) => Promise<void>>().mockResolvedValue(undefined)
  return { root, bundle, unpack, verify }
}

it('cannot advertise Direct with only helper pins or partial engine metadata', () => {
  expect(macPins('')).toBeUndefined()
  expect(macPins(JSON.stringify(native))?.cli).toBeUndefined()
  expect(macPins(JSON.stringify(pins))).toEqual(pins)
  expect(() => macPins(JSON.stringify({ ...native, cli: pins.cli }))).toThrow()
  expect(() => macPins(JSON.stringify({ ...pins, archive: 'file:///other' }))).toThrow()
})
it('uses signed, pinned components without needing an external app, including on restart', async () => {
  const { root, bundle, unpack, verify } = await fixture()
  const first = await macRuntime(root, bundle, pins, unpack, verify)
  await rememberMacEngine(root, 'builtin', 'direct')
  const second = await macRuntime(root, bundle, pins, unpack, verify)
  expect(first).toEqual(second)
  expect(unpack).toHaveBeenCalledOnce()
  const result = await restoreMacEngine(root, verify, second.candidate)
  expect(result.macEngine).toBe('direct')
  expect(result.engineDigest).toBe(pins.cli)
  expect(result.bundle).toBe(join(root, 'engine-' + pins.cli, 'Cage.app', 'Contents', 'Resources'))
  await expect(restoreMacEngine(root, verify)).rejects.toThrow()
  await writeFile(second.helper, 'changed')
  await expect(macRuntime(root, bundle, pins, unpack, verify)).rejects.toThrow()
})
it('leaves the engine where it is when an update of Kite brings only a new helper', async () => {
  const { root, bundle, unpack, verify } = await fixture()
  const before = await macRuntime(root, bundle, pins, unpack, verify)
  await writeFile(join(bundle, 'runtime.zip'), 'next zip')
  const next = { ...pins, archive: hash('next zip'), helper: hash('next platform') }
  const bring = vi.fn(async (_archive: string, dir: string) => {
    await unpack(join(bundle, 'runtime.zip'), dir)
    await writeFile(join(dir, 'kite-platform'), 'next platform')
  })
  const after = await macRuntime(root, bundle, next, bring, verify)
  expect(after.candidate).toEqual(before.candidate)
  expect(after.helper).toBe(join(root, 'helper-' + next.helper, 'kite-platform'))
  const kept = (await readdir(root)).filter((name) => /^(engine|runtime-|\.stage)/.test(name))
  expect(kept).toEqual(['engine-' + pins.cli])
  await macRuntime(root, bundle, next, bring, verify)
  expect(bring).toHaveBeenCalledOnce()
})
it('keeps native permissions available without advertising an unpinned external engine', async () => {
  const { root, bundle, unpack, verify } = await fixture()
  const { candidate, helperDigest } = await macRuntime(root, bundle, native, unpack, verify)
  expect(helperDigest).toBe(native.helper)
  expect(candidate).toBeUndefined()
  expect(verify).not.toHaveBeenCalled()
})

it('refuses a substituted archive before extraction and does not publish a failed stage', async () => {
  const { root, bundle, unpack, verify } = await fixture()
  await expect(
    macRuntime(root, bundle, { ...pins, archive: hash('bad') }, unpack, verify),
  ).rejects.toThrow()
  expect(unpack).not.toHaveBeenCalled()
  verify.mockRejectedValueOnce(new Error('signature'))
  await expect(macRuntime(root, bundle, pins, unpack, verify)).rejects.toThrow('signature')
  const result = await macRuntime(root, bundle, pins, unpack, verify)
  expect(unpack).toHaveBeenCalledTimes(2)
  for (const key of ['cli', 'network', 'signature']) {
    await expect(
      macRuntime(root, bundle, { ...pins, [key]: hash('bad') }, unpack, verify),
    ).rejects.toThrow()
  }
  expect(result.candidate?.application).toContain('Cage.app')
  expect((await readdir(root)).filter((name) => name.startsWith('.stage-'))).toEqual([])
})
it('never follows an installed runtime link or silently switches to an external app', async () => {
  const { root, bundle, unpack, verify } = await fixture()
  await symlink(
    bundle,
    join(root, 'engine-' + pins.cli),
    process.platform === 'win32' ? 'junction' : 'dir',
  )
  await expect(macRuntime(root, bundle, pins, unpack, verify)).rejects.toThrow()
  expect(unpack).not.toHaveBeenCalled()
})
