import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto'
import type { FileHandle } from 'node:fs/promises'
import { deflateRaw, inflateRaw } from 'node:zlib'
import { promisify } from 'node:util'

const compress = promisify(deflateRaw)
const decompress = promisify(inflateRaw)
const magic = Buffer.from('KITEVM01')
export const chunk = 4 * 1024 * 1024
const metadataLimit = 16 * 1024 * 1024
const saltSize = 32

export async function readExactly(file: FileHandle, length: number) {
  const bytes = Buffer.allocUnsafe(length)
  let pos = 0
  while (pos < length) {
    const { bytesRead } = await file.read(bytes, pos, length - pos, null)
    if (!bytesRead) throw Error('badVM')
    pos += bytesRead
  }
  return bytes
}
function keyFor(password: string, salt: Buffer) {
  if (password.length < 12 || password.length > 256 || !password.trim()) throw Error('badVM')
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (err, value) =>
      err ? reject(err) : resolve(value),
    ),
  )
}
function nonce(index: number) {
  const value = Buffer.alloc(12)
  value.writeUInt32BE(index, 8)
  return value
}

// A new salt/key per archive. Every frame is independently authenticated
// under its sequence number, including the manifest and the end marker.
// This bounds memory and permits disks larger than a single GCM message.
export async function encoder(out: FileHandle, password: string) {
  const salt = randomBytes(saltSize)
  const key = await keyFor(password, salt)
  await out.writeFile(Buffer.concat([magic, salt]))
  let index = 0
  return async (bytes: Buffer) => {
    if (bytes.length > (index ? chunk : metadataLimit)) throw Error('tooLarge')
    const cipher = createCipheriv('aes-256-gcm', key, nonce(index++))
    const payload = await compress(bytes, { level: 1 })
    const size = Buffer.alloc(4)
    size.writeUInt32BE(payload.length)
    cipher.setAAD(Buffer.concat([magic, size]))
    await out.writeFile(
      Buffer.concat([size, cipher.update(payload), cipher.final(), cipher.getAuthTag()]),
    )
  }
}

export async function decoder(input: FileHandle, password: string) {
  if (!(await readExactly(input, magic.length)).equals(magic)) throw Error('badVM')
  const key = await keyFor(password, await readExactly(input, saltSize))
  let index = 0
  return async (expected?: number) => {
    const size = await readExactly(input, 4)
    const n = size.readUInt32BE()
    const limit = expected ?? metadataLimit
    if (n > limit + 65536) throw Error('badVM')
    const decipher = createDecipheriv('aes-256-gcm', key, nonce(index++))
    decipher.setAAD(Buffer.concat([magic, size]))
    const body = await readExactly(input, n)
    decipher.setAuthTag(await readExactly(input, 16))
    try {
      const value = await decompress(Buffer.concat([decipher.update(body), decipher.final()]), {
        maxOutputLength: Math.max(1, limit),
      })
      if (expected !== undefined && value.length !== expected) throw Error('badVM')
      return value
    } catch (e) {
      throw Error('badVM', { cause: e })
    }
  }
}
