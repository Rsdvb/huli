// Huli: the daemon's data for the other devices flow (87-devices-others): one more device paired
// with the computer besides the simulator's phone, which pair.mjs adds after it. Written only into
// a fresh data folder, before the daemon starts. Its id is the first 16 bytes of its key's SHA-256,
// as the remote host checks.
// usage: node seed-devices.mjs <daemon data folder>
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const [data] = process.argv.slice(2)
const folder = path.join(data, 'remote')
const file = path.join(folder, 'devices.json')
if (existsSync(file)) process.exit(0)
mkdirSync(folder, { recursive: true })

const key = randomBytes(32)
const now = Date.now()
const device = {
  id: createHash('sha256').update(key).digest().subarray(0, 16).toString('hex'),
  publicKey: key.toString('base64'),
  name: '旧 iPad',
  kind: 'ios',
  platform: 'iPadOS',
  model: 'iPad',
  addedAt: now - 86_400_000,
  lastConnectedAt: now - 3_600_000,
  account: null,
}
writeFileSync(file, JSON.stringify({ version: 1, devices: [device], removed: [] }))
