// The app is selected by the local owner. Never accept an executable or a
// digest from the renderer. Direct can be a locally signed source build.
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import {
  access,
  constants,
  lstat,
  readFile,
  realpath,
  rename,
  unlink,
  writeFile,
} from 'node:fs/promises'
import { join, isAbsolute, resolve } from 'node:path'
import { release } from 'node:os'
import { promisify } from 'node:util'
import { privateDirectory } from './profile'

const exec = promisify(execFile)
const receipt = 'mac-cage.json'

// Cage builds base-building before it can boot a clone. Its longest OpenSSH
// socket name plus the terminating NUL must fit Darwin's 104-byte sun_path.
export function checkMacProfileRoot(root: string) {
  const socket = join(
    root,
    'clones',
    '0123456789',
    'state',
    'lima',
    'base-building',
    'ssh.sock.1234567890123456',
  )
  if (Buffer.byteLength(socket) >= 104) throw Error('socketPath')
}
const appId = 'io.github.lee-xeo.claude-cage'

export type MacEngine = {
  bundle: string
  engineDigest: string
  macEngine: 'direct' | 'standard'
  helper?: string
  helperDigest?: string
}

async function checkSignature(application: string) {
  if (process.platform !== 'darwin' || Number(release().split('.')[0]) < 23) throw Error('install')
  const options = { timeout: 30000, maxBuffer: 65536 }
  await exec('/usr/bin/codesign', ['--verify', '--deep', '--strict', application], options)
  const plist = join(application, 'Contents', 'Info.plist')
  const { stdout } = await exec(
    '/usr/bin/plutil',
    ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', plist],
    options,
  )
  if (stdout.trim() !== appId) throw Error('install')
}

export async function inspectMacEngine(application: string, verify = checkSignature) {
  if (
    !isAbsolute(application) ||
    !application.endsWith('.app') ||
    resolve(application) !== application ||
    /[\r\n\0]/.test(application)
  )
    throw Error('install')
  await privateDirectory(application)
  const bundle = join(application, 'Contents', 'Resources')
  await privateDirectory(bundle)
  const cli = join(bundle, 'cage')
  // A client-only app lacks a local VM runtime.
  for (const file of [cli, join(bundle, 'mihomo')]) {
    const stat = await lstat(file)
    if (!stat.isFile() || stat.isSymbolicLink() || (await realpath(file)) !== file)
      throw Error('install')
    await access(file, constants.X_OK)
  }
  const hash = createHash('sha256')
  for await (const part of createReadStream(cli)) hash.update(part)
  await verify(application)
  return { application, bundle, engineDigest: hash.digest('hex') }
}

export async function rememberMacEngine(
  root: string,
  engine: Awaited<ReturnType<typeof inspectMacEngine>> | 'builtin',
  kind: MacEngine['macEngine'],
) {
  await privateDirectory(root)
  const tmp = join(root, randomUUID() + '.tmp')
  try {
    await writeFile(
      tmp,
      JSON.stringify(
        engine === 'builtin'
          ? { kind: 'builtin' }
          : { application: engine.application, digest: engine.engineDigest, kind },
      ),
      { mode: 0o600, flag: 'wx' },
    )
    await rename(tmp, join(root, receipt))
  } finally {
    await unlink(tmp).catch(() => {})
  }
}

export async function restoreMacEngine(
  root: string,
  verify = checkSignature,
  builtin?: Awaited<ReturnType<typeof inspectMacEngine>>,
): Promise<MacEngine> {
  await privateDirectory(root)
  const file = join(root, receipt)
  const stat = await lstat(file)
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 8192) throw Error('install')
  const { application, digest, kind } = JSON.parse(await readFile(file, 'utf8'))
  if (kind === 'builtin') {
    if (!builtin) throw Error('install')
    return { bundle: builtin.bundle, engineDigest: builtin.engineDigest, macEngine: 'direct' }
  }
  if (typeof application !== 'string' || (kind !== 'standard' && kind !== 'direct'))
    throw Error('install')
  const { bundle, engineDigest } = await inspectMacEngine(application, verify)
  if (digest !== engineDigest) throw Error('install')
  return { bundle, engineDigest, macEngine: kind }
}
