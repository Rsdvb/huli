import { createHash } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { ClipboardMode } from '@shared/isolation'
import { writeFileAtomic } from '../json-file'
import { idFormat, privateDirectory } from './profile'

export function localClipboard(context: Record<string, unknown>, connection: string) {
  return !!connection && context.mode === 'local' && context.connection_id === connection
}

// Keep permissions outside exported VM files. A clone name alone can be reused.
async function target(config: string) {
  const dir = dirname(config)
  const id = basename(dir)
  const clones = dirname(dir)
  if (!idFormat.test(id) || basename(clones) !== 'clones' || basename(config) !== 'config.json')
    throw Error('invalid')
  await privateDirectory(dir)
  const stat = await lstat(dir, { bigint: true })
  if (!stat.ino || !stat.isDirectory() || stat.isSymbolicLink()) throw Error('invalid')
  const token = createHash('sha256')
    .update([config, stat.dev, stat.ino, stat.birthtimeNs].join('|'))
    .digest('hex')
  return { token, file: join(dirname(clones), 'clipboard-' + id + '.json') }
}

export async function clipboardPolicy(
  config: string,
): Promise<{ token: string; mode: ClipboardMode }> {
  const { token, file } = await target(config)
  try {
    const stat = await lstat(file)
    if (stat.isFile() && !stat.isSymbolicLink() && stat.size < 512) {
      const saved = JSON.parse(await readFile(file, 'utf8'))
      if (saved?.token === token && (saved.mode === 'allow' || saved.mode === 'deny'))
        return { token, mode: saved.mode }
    }
  } catch {
    /* A missing or damaged preference grants nothing. */
  }
  return { token, mode: 'ask' }
}

const pending = new Map<string, Promise<void>>()
export async function setClipboardPolicy(
  config: string,
  token: string,
  mode: ClipboardMode,
  current = () => true,
) {
  const request = (pending.get(config) ?? Promise.resolve())
    .catch(() => {})
    .then(async () => {
      const entry = await target(config)
      if (token !== entry.token || !current()) throw Error('invalid')
      await writeFileAtomic(entry.file, JSON.stringify({ token, mode }), 0o600)
    })
  pending.set(config, request)
  try {
    await request
  } finally {
    if (pending.get(config) === request) pending.delete(config)
  }
}
