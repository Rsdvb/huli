import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import { lstat, readFile, unlink, writeFile } from 'node:fs/promises'
import type { IsolationAccount } from '@shared/isolation'
import { idFormat, privateDirectory } from './profile'

type Ready = { id: string; number: number; status: string; code_unlinked?: boolean }
function hash(value: string) {
  return createHash('sha256').update(value).digest('hex')
}

async function permissions(config: string, id: string) {
  if (!idFormat.test(id)) throw Error('invalid')
  const dir = dirname(config)
  await privateDirectory(dir)
  const file = join(dir, 'claude-accounts.json')
  const stats = await lstat(file)
  if (!stats.isFile() || stats.isSymbolicLink() || stats.size > 4 * 1024 * 1024)
    throw Error('invalid')
  const marker = await lstat(dir, { bigint: true })
  const entries: Ready[] = JSON.parse(await readFile(file, 'utf8')).accounts
  if (!Array.isArray(entries)) throw Error('invalid')
  const seen = new Set<number>()
  const accounts = []
  for (const entry of entries) {
    if (entry?.status !== 'ready' || entry.code_unlinked) continue
    if (
      typeof entry.id !== 'string' ||
      !/^[a-f0-9]{24}$/.test(entry.id) ||
      !Number.isSafeInteger(entry.number) ||
      entry.number <= 0 ||
      seen.has(entry.number)
    )
      throw Error('invalid')
    seen.add(entry.number)
    const token = hash(
      [id, String(marker.dev), String(marker.ino), entry.id, String(entry.number)].join(':'),
    )
    const path = join(dir, 'kite-chat-' + token + '.allow')
    let enabled = false
    try {
      const info = await lstat(path)
      if (info.isSymbolicLink() || !info.isFile() || info.size > 128) throw Error('invalid')
      enabled = (await readFile(path, 'utf8')) === token
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
    }
    accounts.push({ number: entry.number, enabled, token, path })
  }
  return accounts
}

export async function chatAccounts(config: string, id: string): Promise<IsolationAccount[]> {
  return (await permissions(config, id)).map(({ number, token, enabled }) => ({
    number,
    token,
    enabled,
  }))
}
export async function allowAccount(config: string, id: string, token: string, allow: boolean) {
  const row = (await permissions(config, id)).find((item) => item.token === token)
  if (!row) throw Error('stale')
  if (row.enabled === allow) return
  if (allow) await writeFile(row.path, row.token, { flag: 'wx', mode: 0o600 })
  else await unlink(row.path)
}
