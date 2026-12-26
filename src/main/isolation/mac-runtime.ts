// Read only the archive named by the build. No URL, path or digest comes from IPC.
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { access, constants, lstat, mkdtemp, realpath, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { inspectMacEngine } from './mac-engine'
import { privateDirectory } from './profile'

declare const __KITE_MAC_PINS__: string

type Pins = { archive: string; helper: string; cli?: string; signature?: string; network?: string }

export function macPins(raw = typeof __KITE_MAC_PINS__ === 'string' ? __KITE_MAC_PINS__ : '') {
  if (!raw) return
  const pins: Pins = JSON.parse(raw)
  const valid = (s?: string) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s)
  if (!valid(pins.archive) || !valid(pins.helper)) throw Error('install')
  if ('cli' in pins || 'signature' in pins || 'network' in pins) {
    if (!valid(pins.cli) || !valid(pins.network) || !valid(pins.signature)) throw Error('install')
  }
  return pins
}

async function verifyFile(path: string, expected: string) {
  const stat = await lstat(path)
  if (!stat.isFile() || stat.isSymbolicLink() || (await realpath(path)) !== path)
    throw Error('install')
  const hash = createHash('sha256')
  for await (const part of createReadStream(path)) hash.update(part)
  if (hash.digest('hex') !== expected) throw Error('install')
}

async function extract(archive: string, to: string) {
  if (process.platform !== 'darwin') throw Error('install')
  await promisify(execFile)('/usr/bin/ditto', ['-x', '-k', archive, to], {
    timeout: 120000,
    maxBuffer: 65536,
  })
}

export async function macRuntime(
  root: string,
  bundle: string,
  pins: Pins,
  unpack = extract,
  signature?: (application: string) => Promise<void>,
) {
  await privateDirectory(root)
  const target = join(root, 'runtime-' + pins.archive)
  const verify = async (dir: string) => {
    await privateDirectory(dir)
    const helper = join(dir, 'kite-platform')
    await verifyFile(helper, pins.helper)
    await access(helper, constants.X_OK)
    if (!pins.cli) return { helper, helperDigest: pins.helper, candidate: undefined }
    const application = join(dir, 'Cage.app')
    const candidate = await inspectMacEngine(application, signature)
    if (candidate.engineDigest !== pins.cli || !pins.signature || !pins.network)
      throw Error('install')
    await verifyFile(
      join(application, 'Contents', '_CodeSignature', 'CodeResources'),
      pins.signature,
    )
    await verifyFile(join(candidate.bundle, 'mihomo'), pins.network)
    return { helper, helperDigest: pins.helper, candidate }
  }
  const installed = await lstat(target).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== 'ENOENT') throw e
    return null
  })
  if (installed) return verify(target)
  const archive = join(bundle, 'runtime.zip')
  await verifyFile(archive, pins.archive)
  const temp = await mkdtemp(join(root, '.stage-'))
  try {
    await unpack(archive, temp)
    const checked = await verify(temp)
    await rename(temp, target)
    const application = join(target, 'Cage.app')
    return {
      helper: join(target, 'kite-platform'),
      helperDigest: pins.helper,
      candidate: checked.candidate
        ? { ...checked.candidate, application, bundle: join(application, 'Contents', 'Resources') }
        : undefined,
    }
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}
