import { createHash, randomUUID } from 'node:crypto'
import {
  copyFile,
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises'
import { join, basename, dirname, resolve } from 'node:path'
import { privateDirectory } from './profile'

export const builtIn = 3
export const baseDigest = '49615282d1c766838b3757c73eb6e923d5999caf35cfa6af4512b2dc18394c07'
export type EngineSelection = { version: number; digest: string; folder: string }
export type Asset = { version: number; digest: string; id: number; size: number }
const validVersion = (n: number) => Number.isSafeInteger(n) && n > builtIn && n <= 999999
const sha = /^[a-f0-9]{64}$/

// A dedicated asset signals a compatible CLI, storage layout and unchanged
// Direct.3 VM resources. Never treat the upstream desktop ZIP as a patch.
export function findAsset(data: unknown, current: number): Asset | undefined {
  if (!Array.isArray(data)) throw Error('release')
  let best: Asset | undefined
  for (const entry of data) {
    const match =
      typeof entry?.tag_name === 'string' &&
      /^v0\.2\.9-rc-direct\.([1-9]\d{0,5})$/.exec(entry.tag_name)
    if (!match || entry.draft !== false || !Array.isArray(entry.assets)) continue
    const version = Number(match[1])
    if (!validVersion(version) || version <= current || version <= (best?.version ?? 0)) continue
    const name = 'Kite-Engine-' + entry.tag_name.slice(1) + '-win64-r3.exe'
    const choices = entry.assets.filter((x: { name?: unknown } | null) => x?.name === name)
    if (choices.length !== 1) continue
    const { id, size, state, digest } = choices[0]
    if (
      state !== 'uploaded' ||
      !Number.isSafeInteger(id) ||
      id <= 0 ||
      !Number.isSafeInteger(size) ||
      size < 1024 ||
      size > 160 * 1024 * 1024 ||
      typeof digest !== 'string' ||
      !/^sha256:[a-f0-9]{64}$/.test(digest)
    )
      throw Error('release')
    best = { version, digest: digest.slice(7), id, size }
  }
  return best
}

export function parseSelection(value: string): EngineSelection {
  const data = JSON.parse(value)
  if (
    data?.base !== baseDigest ||
    !validVersion(data.version) ||
    typeof data.digest !== 'string' ||
    !sha.test(data.digest) ||
    typeof data.folder !== 'string' ||
    !/^engine-[a-zA-Z0-9]{6}$/.test(data.folder)
  )
    throw Error('release')
  return { version: data.version, digest: data.digest, folder: data.folder }
}

export async function selectedEngine(root: string, decrypt: (b: Buffer) => Promise<string>) {
  const file = join(root, 'engine.bin')
  const info = await lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
  })
  if (!info) return
  await privateDirectory(root)
  if (!info.isFile() || info.size > 4096 || info.isSymbolicLink()) throw Error('release')
  const selection = parseSelection(await decrypt(await readFile(file)))
  const stage = join(root, selection.folder)
  const bundle = join(stage, 'kite-isolation')
  await privateDirectory(stage)
  await privateDirectory(bundle)
  return { ...selection, bundle }
}

export async function stageEngine(
  root: string,
  original: string,
  asset: Asset,
  image: Buffer,
  encrypt: (text: string) => Promise<Buffer>,
) {
  if (
    !validVersion(asset.version) ||
    image.length !== asset.size ||
    image.subarray(0, 2).toString() !== 'MZ' ||
    createHash('sha256').update(image).digest('hex') !== asset.digest
  )
    throw Error('release')
  await privateDirectory(root)
  const stage = await mkdtemp(join(resolve(root), 'engine-'))
  if (dirname(stage) !== resolve(root) || !/^engine-[a-zA-Z0-9]{6}$/.test(basename(stage)))
    throw Error('release')
  try {
    await writeEngine(stage, original, asset, image, encrypt)
  } catch (error) {
    // Only the directory created by this attempt is disposable. A prior
    // selection can still be running while this update is staged.
    await privateDirectory(stage)
      .then(() => rm(stage, { recursive: true, maxRetries: 2 }))
      .catch(() => {})
    throw error
  }
}

async function writeEngine(
  stage: string,
  original: string,
  asset: Asset,
  image: Buffer,
  encrypt: (text: string) => Promise<Buffer>,
) {
  const bundle = join(stage, 'kite-isolation')
  await mkdir(bundle)
  const selection = {
    base: baseDigest,
    version: asset.version,
    digest: asset.digest,
    folder: basename(stage),
  }
  parseSelection(JSON.stringify(selection))
  for (const key of [
    'runtime',
    'licenses',
    'LICENSE.txt',
    'mihomo.exe',
    'dependencies.json',
    'cloud-linux-amd64.tar',
    'cloud-linux-amd64.tar.sha256',
  ]) {
    await cp(join(original, key), join(bundle, key), {
      recursive: true,
      force: false,
      errorOnExist: true,
      filter: async (source) => {
        const stat = await lstat(source)
        if (stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile())) throw Error('release')
        return true
      },
    })
  }
  await copyFile(join(original, '..', 'Cage.exe'), join(stage, 'Cage.exe'))
  await writeFile(join(bundle, 'cage.exe'), image, { flag: 'wx' })
  const marker = join(stage, 'engine-' + randomUUID() + '.tmp')
  await writeFile(marker, await encrypt(JSON.stringify(selection)), { flag: 'wx', mode: 0o600 })
  await rename(marker, join(dirname(stage), 'engine.bin'))
}
