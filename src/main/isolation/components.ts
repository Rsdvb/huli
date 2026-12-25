import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { copyFile, lstat, mkdir, mkdtemp, rename, rm, unlink } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { ZipReader } from '../backup/zip'
import { privateDirectory } from './profile'
import { baseDigest } from './release'

export const archiveName = 'Cage-Direct-0.2.9-rc-direct.3-win64.zip'
export const archiveBytes = 445326128
const digest = '0ae2cb4742c579b13b5dde73697cab8e5523c0d0916715c2c4c903a6ec018218'
export const folderName = 'direct-3-win64'

export function componentName(name: string): string | undefined {
  const key = name.replaceAll('\\', '/')
  if (key === 'Cage-Direct/LICENSE.txt') return 'LICENSE.txt'
  const relative = key.slice('Cage-Direct/resources/'.length)
  if (!key.startsWith('Cage-Direct/resources/') || relative.endsWith('/')) return
  if (
    !/^(?:(?:cage|mihomo)\.exe|dependencies\.json|cloud-linux-amd64\.tar(?:\.sha256)?|(?:licenses\/|runtime\/(?:qemu|openssh|conpty)\/).+)$/.test(
      relative,
    )
  )
    return
  if (
    relative
      .split('/')
      .some(
        (part) =>
          !part ||
          /[. ]$|:/.test(part) ||
          [...part].some((c) => c.charCodeAt(0) < 32) ||
          /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part),
      )
  )
    throw Error('invalid')
  return relative
}

async function verifyFile(file: string, sha: string, size?: number) {
  const meta = await lstat(file)
  if (!meta.isFile() || meta.isSymbolicLink() || (size !== undefined && meta.size !== size))
    throw Error('invalid')
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  if (hash.digest('hex') !== sha) throw Error('invalid')
}

// A locally selected archive and a download are held to the same pinned bytes.
// Never extract the desktop shell, update installer or arbitrary archive paths.
export async function installComponents(
  root: string,
  helper: string,
  acquire: (archive: string) => Promise<void>,
  report: (count: number, total: number) => void,
) {
  await privateDirectory(root)
  const stage = await mkdtemp(join(resolve(root), 'install-'))
  if (dirname(stage) !== resolve(root) || !/^install-[a-zA-Z0-9]{6}$/.test(basename(stage)))
    throw Error('invalid')
  const archive = join(stage, archiveName)
  try {
    await acquire(archive)
    await verifyFile(archive, digest, archiveBytes)
    const zip = await ZipReader.open(archive)
    const bundle = join(stage, 'kite-isolation')
    try {
      const items = zip.entries.flatMap((entry) => {
        const name = componentName(entry.name)
        return name ? [{ entry, name }] : []
      })
      let count = 0
      report(0, items.length)
      for (const { entry, name } of items) {
        const file = join(bundle, name)
        await mkdir(dirname(file), { recursive: true, mode: 0o700 })
        await pipeline(
          await zip.stream(entry),
          createWriteStream(file, { flags: 'wx', mode: 0o600 }),
        )
        report(++count, items.length)
      }
    } finally {
      await zip.close()
    }
    await unlink(archive)
    await verifyFile(join(bundle, 'cage.exe'), baseDigest)
    for (const name of ['runtime/qemu/qemu-system-x86_64.exe', 'mihomo.exe', 'LICENSE.txt']) {
      if (!(await lstat(join(bundle, name))).size) throw Error('invalid')
    }
    await copyFile(helper, join(stage, 'Cage.exe'))
    await rename(stage, join(root, folderName))
  } catch (error) {
    await privateDirectory(stage)
      .then(() => rm(stage, { recursive: true, maxRetries: 2 }))
      .catch(() => {})
    throw error
  }
}
