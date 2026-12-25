import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { findAsset, parseSelection, selectedEngine, stageEngine, baseDigest } from './release'

const image = Buffer.from('MZ' + 'test'.repeat(500))
const asset = {
  id: 42,
  size: image.length,
  digest: createHash('sha256').update(image).digest('hex'),
  version: 4,
}
const binary = {
  id: 42,
  size: image.length,
  digest: 'sha256:' + asset.digest,
  name: 'Kite-Engine-0.2.9-rc-direct.4-win64-r3.exe',
  state: 'uploaded',
}
const release = { tag_name: 'v0.2.9-rc-direct.4', draft: false, assets: [binary] }

it('requires a newer dedicated engine with an unambiguous GitHub asset and SHA-256', () => {
  expect(findAsset([release], 3)).toEqual(asset)
  expect(findAsset([release], 4)).toBeUndefined()
  for (const item of [
    { draft: true },
    { tag_name: 'v1.0' },
    { assets: [binary, binary] },
    { assets: [{ ...binary, name: 'Cage.exe' }] },
  ])
    expect(findAsset([{ ...release, ...item }], 3)).toBeUndefined()
  for (const item of [{ size: Infinity }, { digest: null }, { digest: 'sha256:00' }, { id: '42' }])
    expect(() => findAsset([{ ...release, assets: [{ ...binary, ...item }] }], 3)).toThrow()
  for (const item of [
    { base: 'x' },
    { version: 3 },
    { folder: '../engine-123456' },
    { digest: '00' },
  ])
    expect(() =>
      parseSelection(
        JSON.stringify({ base: baseDigest, ...asset, folder: 'engine-123456', ...item }),
      ),
    ).toThrow()
})

it('preserves the old selection on a bad image or encryption failure and can restore stock', async () => {
  const root = await mkdtemp(join(tmpdir(), 'kite-release-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const src = join(root, 'resource')
  await mkdir(src)
  await writeFile(join(root, 'Cage.exe'), 'helper')
  for (const key of ['runtime', 'licenses']) await mkdir(join(src, key))
  for (const key of [
    'LICENSE.txt',
    'mihomo.exe',
    'dependencies.json',
    'cloud-linux-amd64.tar',
    'cloud-linux-amd64.tar.sha256',
    'cage.exe',
    'adapter.mjs',
  ])
    await writeFile(join(src, key), 'old')
  const select = () => selectedEngine(root, async (bytes) => bytes.toString())
  const encrypt = async (value: string) => Buffer.from(value)
  expect(await select()).toBeUndefined()
  await expect(stageEngine(root, src, asset, Buffer.alloc(image.length), encrypt)).rejects.toThrow()
  expect(await select()).toBeUndefined()
  await stageEngine(root, src, asset, image, encrypt)
  const saved = await select()
  expect(saved?.digest).toBe(asset.digest)
  expect(await readFile(join(saved!.bundle, 'cage.exe'))).toEqual(image)
  await expect(readFile(join(saved!.bundle, 'adapter.mjs'))).rejects.toThrow()
  expect(await readFile(join(src, 'cage.exe'), 'utf8')).toBe('old')
  const before = await readdir(root)
  await expect(
    stageEngine(root, src, { ...asset, version: 5 }, image, async () => {
      throw Error('vault')
    }),
  ).rejects.toThrow()
  expect(await select()).toEqual(saved)
  expect(await readdir(root)).toEqual(before)
  await rm(join(root, 'engine.bin'))
  expect(await select()).toBeUndefined()
})
