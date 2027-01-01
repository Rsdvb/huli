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

const missing = (path: string) =>
  lstat(path).then(
    () => false,
    (e: NodeJS.ErrnoException) => {
      if (e.code !== 'ENOENT') throw e
      return true
    },
  )

/**
 * Unpacks the engine and the helper once each, into folders named after their contents. Kite builds
 * its helper for every release and ships the same engine for many: an update then leaves the
 * engine, and a VM that runs from it, where they are.
 */
export async function macRuntime(
  root: string,
  bundle: string,
  pins: Pins,
  unpack = extract,
  signature?: (application: string) => Promise<void>,
) {
  await privateDirectory(root)
  const helpers = join(root, 'helper-' + pins.helper)
  const engines = pins.cli && join(root, 'engine-' + pins.cli)
  const verifyHelper = async (dir: string) => {
    await privateDirectory(dir)
    const helper = join(dir, 'kite-platform')
    await verifyFile(helper, pins.helper)
    await access(helper, constants.X_OK)
    return helper
  }
  const verifyEngine = async (dir: string) => {
    await privateDirectory(dir)
    const application = join(dir, 'Cage.app')
    const candidate = await inspectMacEngine(application, signature)
    if (candidate.engineDigest !== pins.cli || !pins.signature || !pins.network)
      throw Error('install')
    await verifyFile(
      join(application, 'Contents', '_CodeSignature', 'CodeResources'),
      pins.signature,
    )
    await verifyFile(join(candidate.bundle, 'mihomo'), pins.network)
    return candidate
  }
  // What is there already is checked first: a changed one is refused, never unpacked over.
  let helper = (await missing(helpers)) ? undefined : await verifyHelper(helpers)
  let candidate = !engines || (await missing(engines)) ? undefined : await verifyEngine(engines)
  if (!helper || (engines && !candidate)) {
    const archive = join(bundle, 'runtime.zip')
    await verifyFile(archive, pins.archive)
    const temp = await mkdtemp(join(root, '.stage-'))
    try {
      await unpack(archive, temp)
      // Nothing is put in place unless everything the archive brings is right.
      await verifyHelper(temp)
      if (engines) await verifyEngine(temp)
      const place = async (name: string, target: string) => {
        const dir = await mkdtemp(join(root, '.stage-'))
        try {
          await rename(join(temp, name), join(dir, name))
          await rename(dir, target)
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      }
      if (!helper) {
        await place('kite-platform', helpers)
        helper = await verifyHelper(helpers)
      }
      if (engines && !candidate) {
        await place('Cage.app', engines)
        candidate = await verifyEngine(engines)
      }
    } finally {
      await rm(temp, { recursive: true, force: true })
    }
  }
  return { helper, helperDigest: pins.helper, candidate }
}
