// Huli: What a zip holds, for the file panel: read from the list at its end, so an archive of any
// size answers at once and nothing in it is unpacked.

import type { FileHandle } from 'node:fs/promises'
import type { ArchiveListing } from '@shared/archive-listing'

/** How many files a listing names; the rest are only counted. */
export const ARCHIVE_SHOWN = 1000
/** The longest list read, enough for some 150,000 files. */
const DIRECTORY_LIMIT = 16 * 1024 * 1024

// Not every zip: a Word file is one too, and its parts say nothing to who opens it.
const ARCHIVE_NAME =
  /\.(?:zip|jar|war|ear|aar|apk|apks|xapk|aab|ipa|whl|egg|nupkg|vsix|xpi|mcpb|cbz|appx|msix)$/i

const END_SIZE = 22
const LOCATOR_SIZE = 20
const END64_SIZE = 56
const ENTRY_SIZE = 46
const MAX_COMMENT = 0xffff
const MAX16 = 0xffff
const MAX32 = 0xffffffff
const END_SIGNATURE = 0x06054b50
const LOCATOR_SIGNATURE = 0x07064b50
const END64_SIGNATURE = 0x06064b50
const ENTRY_SIGNATURE = 0x02014b50
const UTF8_NAME = 0x800

type Reader = Pick<FileHandle, 'read'>

export function isArchiveName(name: string): boolean {
  return ARCHIVE_NAME.test(name)
}

/** What the archive holds, or null when it is no zip or its list cannot be read. */
export async function listArchive(handle: Reader, size: number): Promise<ArchiveListing | null> {
  try {
    const directory = await readDirectory(handle, size)
    return directory && listed(directory)
  } catch {
    // The file changed while it was read, or lies about its size: shown as any other binary file.
    return null
  }
}

async function readAt(handle: Reader, at: number, length: number): Promise<Buffer | null> {
  if (at < 0) return null
  const buffer = Buffer.alloc(length)
  let done = 0
  while (done < length) {
    const { bytesRead } = await handle.read(buffer, done, length - done, at + done)
    if (bytesRead === 0) return null
    done += bytesRead
  }
  return buffer
}

async function readDirectory(
  handle: Reader,
  size: number,
): Promise<{ bytes: Buffer; count: number } | null> {
  if (size < END_SIZE) return null
  const tailStart = Math.max(0, size - END_SIZE - MAX_COMMENT)
  const tail = await readAt(handle, tailStart, size - tailStart)
  if (!tail) return null
  let end = tail.length - END_SIZE
  while (
    end >= 0 &&
    (tail.readUInt32LE(end) !== END_SIGNATURE ||
      end + END_SIZE + tail.readUInt16LE(end + 20) > tail.length)
  ) {
    end--
  }
  if (end < 0) return null
  let count = tail.readUInt16LE(end + 10)
  let length = tail.readUInt32LE(end + 12)
  let stop = tailStart + end
  let start = tail.readUInt32LE(end + 16)
  if (count === MAX16 || length === MAX32 || start === MAX32) {
    const locator = await readAt(handle, stop - LOCATOR_SIZE, LOCATOR_SIZE)
    if (locator?.readUInt32LE(0) === LOCATOR_SIGNATURE) {
      const at = Number(locator.readBigUInt64LE(8))
      const record = at + END64_SIZE <= size ? await readAt(handle, at, END64_SIZE) : null
      if (record?.readUInt32LE(0) !== END64_SIGNATURE) return null
      count = Number(record.readBigUInt64LE(32))
      length = Number(record.readBigUInt64LE(40))
      start = Number(record.readBigUInt64LE(48))
      stop = at
    }
  }
  if (length > DIRECTORY_LIMIT || count * ENTRY_SIZE > length) return null
  // An archive that unpacks itself has a program before it, which its offsets leave out.
  if (start + length !== stop) start = stop - length
  const bytes = await readAt(handle, start, length)
  return bytes && { bytes, count }
}

function listed({ bytes, count }: { bytes: Buffer; count: number }): ArchiveListing | null {
  const shown: { name: Buffer; utf8: boolean; size: number }[] = []
  let files = 0
  let unpacked = 0
  let at = 0
  for (let i = 0; i < count; i++) {
    if (at + ENTRY_SIZE > bytes.length || bytes.readUInt32LE(at) !== ENTRY_SIGNATURE) return null
    const nameStart = at + ENTRY_SIZE
    const extraStart = nameStart + bytes.readUInt16LE(at + 28)
    const extraEnd = extraStart + bytes.readUInt16LE(at + 30)
    if (extraEnd > bytes.length) return null
    const name = bytes.subarray(nameStart, extraStart)
    const last = name.at(-1)
    // A folder's own entry ends in a slash, or in a backslash from some Windows programs.
    if (last !== undefined && last !== 0x2f && last !== 0x5c) {
      const short = bytes.readUInt32LE(at + 24)
      const size = short === MAX32 ? longSize(bytes.subarray(extraStart, extraEnd)) : short
      files++
      unpacked += size
      if (shown.length < ARCHIVE_SHOWN) {
        shown.push({ name, utf8: (bytes.readUInt16LE(at + 8) & UTF8_NAME) !== 0, size })
      }
    }
    at = extraEnd + bytes.readUInt16LE(at + 32)
  }
  const other = unmarked(shown.filter((file) => !file.utf8).map((file) => file.name))
  return {
    files: shown.map((file) => ({
      path: (file.utf8 ? utf8 : other).decode(file.name).replaceAll('\\', '/'),
      size: file.size,
    })),
    count: files,
    unpacked,
  }
}

/** A size over 4 GB, which stands first in the entry's zip64 field. */
function longSize(extra: Buffer): number {
  let at = 0
  while (at + 4 <= extra.length) {
    const length = extra.readUInt16LE(at + 2)
    if (extra.readUInt16LE(at) === 1 && length >= 8 && at + 12 <= extra.length) {
      return Number(extra.readBigUInt64LE(at + 4))
    }
    at += 4 + length
  }
  return MAX32
}

const utf8 = new TextDecoder('utf-8')

/**
 * How to read the names not marked as UTF-8. Many programs write UTF-8 without saying so, and
 * Windows in Chinese writes GBK: one name that is no UTF-8 tells, as all come from one program.
 */
function unmarked(names: readonly Buffer[]): InstanceType<typeof TextDecoder> {
  const strict = new TextDecoder('utf-8', { fatal: true })
  try {
    for (const name of names) strict.decode(name)
    return utf8
  } catch {
    return new TextDecoder('gb18030')
  }
}
