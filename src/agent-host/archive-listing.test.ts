import { mkdtemp, open, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ARCHIVE_SHOWN, isArchiveName, listArchive } from './archive-listing'
import { zipFile } from './testing/zip'

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'huli-archive-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

async function list(bytes: Buffer) {
  const file = path.join(dir, 'a.zip')
  await writeFile(file, bytes)
  const handle = await open(file, 'r')
  try {
    return await listArchive(handle, bytes.length)
  } finally {
    await handle.close()
  }
}

/** The zip with its one name of `from.length` bytes replaced in both places it stands. */
function renamed(zip: Buffer, from: string, to: Buffer): Buffer {
  const out = Buffer.from(zip)
  expect(to.length).toBe(from.length)
  for (let at = out.indexOf(from); at >= 0; at = out.indexOf(from, at + 1)) to.copy(out, at)
  return out
}

describe('listArchive', () => {
  it('lists the files with their sizes, folders left out', async () => {
    const zip = zipFile([
      { name: 'docs/' },
      { name: 'docs/a.txt', data: 'hello' },
      { name: 'win\\b.txt', data: 'hi' },
      { name: '\u8bf4\u660e.md', data: 'x' },
    ])
    expect(await list(zip)).toEqual({
      files: [
        { path: 'docs/a.txt', size: 5 },
        { path: 'win/b.txt', size: 2 },
        { path: '\u8bf4\u660e.md', size: 1 },
      ],
      count: 3,
      unpacked: 8,
    })
  })

  it('reads names a Chinese Windows program wrote in GBK', async () => {
    const zip = renamed(zipFile([{ name: 'QQQQ.txt' }]), 'QQQQ', Buffer.from('b2e2cad4', 'hex'))
    expect((await list(zip))?.files).toEqual([{ path: '\u6d4b\u8bd5.txt', size: 0 }])
  })

  it('lists an empty archive, one with a comment, and one behind a program', async () => {
    expect(await list(zipFile([]))).toEqual({ files: [], count: 0, unpacked: 0 })
    const zip = zipFile([{ name: 'a.txt', data: 'hello' }])
    const comment = Buffer.concat([zip, Buffer.from('note')])
    comment.writeUInt16LE(4, zip.length - 2)
    expect((await list(comment))?.count).toBe(1)
    expect((await list(Buffer.concat([Buffer.alloc(300, 1), zip])))?.count).toBe(1)
  })

  it('names only the first files of a large archive, and counts them all', async () => {
    const items = Array.from({ length: ARCHIVE_SHOWN + 5 }, (_, i) => ({
      name: `${i}`,
      data: 'ab',
    }))
    const listing = await list(zipFile(items))
    expect(listing?.files).toHaveLength(ARCHIVE_SHOWN)
    expect(listing).toMatchObject({ count: ARCHIVE_SHOWN + 5, unpacked: (ARCHIVE_SHOWN + 5) * 2 })
  })

  it('reads the count, the list and a size from the zip64 records', async () => {
    const zip = zipFile([{ name: 'big.bin', data: 'hello' }])
    const at = zip.readUInt32LE(zip.length - 6)
    const entry = zip.subarray(at, zip.length - 22)
    const extra = Buffer.alloc(12)
    extra.writeUInt16LE(1, 0)
    extra.writeUInt16LE(8, 2)
    extra.writeBigUInt64LE(6_000_000_000n, 4)
    const long = Buffer.concat([entry, extra])
    long.writeUInt32LE(0xffffffff, 24)
    long.writeUInt16LE(12, 30)
    const record = Buffer.alloc(56)
    record.writeUInt32LE(0x06064b50, 0)
    record.writeBigUInt64LE(1n, 32)
    record.writeBigUInt64LE(BigInt(long.length), 40)
    record.writeBigUInt64LE(BigInt(at), 48)
    const locator = Buffer.alloc(20)
    locator.writeUInt32LE(0x07064b50, 0)
    locator.writeBigUInt64LE(BigInt(at + long.length), 8)
    const end = Buffer.from(zip.subarray(zip.length - 22))
    end.writeUInt16LE(0xffff, 10)
    end.writeUInt32LE(0xffffffff, 12)
    end.writeUInt32LE(0xffffffff, 16)
    const whole = Buffer.concat([zip.subarray(0, at), long, record, locator, end])
    expect(await list(whole)).toEqual({
      files: [{ path: 'big.bin', size: 6_000_000_000 }],
      count: 1,
      unpacked: 6_000_000_000,
    })
  })

  it('gives nothing for a file that is no zip, is cut short, or lies about its list', async () => {
    expect(await list(Buffer.alloc(0))).toBeNull()
    expect(await list(Buffer.alloc(400, 7))).toBeNull()
    const zip = zipFile([{ name: 'a.txt', data: 'hello' }])
    expect(await list(zip.subarray(0, zip.length - 10))).toBeNull()
    const many = Buffer.from(zip)
    many.writeUInt16LE(900, zip.length - 12)
    expect(await list(many)).toBeNull()
    const huge = Buffer.from(zip)
    huge.writeUInt32LE(0xfffffff0, zip.length - 10)
    expect(await list(huge)).toBeNull()
  })
})

describe('isArchiveName', () => {
  it('knows archives, and leaves out documents that are zips inside', () => {
    expect(['a.zip', 'B.ZIP', 'app.apk', 'x.whl'].every(isArchiveName)).toBe(true)
    expect(['a.docx', 'a.xlsx', 'a.pptx', 'zip', 'a.zip.txt'].some(isArchiveName)).toBe(false)
  })
})
