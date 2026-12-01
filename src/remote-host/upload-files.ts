// A file of this computer's that main names for a request to another host, read from its start a
// part at a time as its upload goes, so a file of gigabytes never sits in memory.

import { open } from 'node:fs/promises'

export interface UploadFile {
  /** Its size when it was opened, which the upload promises the host. */
  readonly size: number
  /** The next bytes, at most `length`; none once the file ends. */
  read(length: number): Promise<Uint8Array>
  close(): Promise<void> | void
}

/** Opens a plain file to read; rejects for anything else, or one this user may not read. */
export async function openUploadFile(file: string): Promise<UploadFile> {
  const handle = await open(file, 'r')
  try {
    const info = await handle.stat()
    if (!info.isFile()) throw new Error(`${file} is no file`)
    let at = 0
    return {
      size: info.size,
      read: async (length) => {
        const buffer = new Uint8Array(length)
        const { bytesRead } = await handle.read(buffer, 0, length, at)
        at += bytesRead
        return bytesRead === length ? buffer : buffer.subarray(0, bytesRead)
      },
      close: () => handle.close().catch(() => {}),
    }
  } catch (error) {
    await handle.close().catch(() => {})
    throw error
  }
}

/** Bytes already in memory, read as a file is. */
export function memoryUpload(bytes: Uint8Array): UploadFile {
  let at = 0
  return {
    size: bytes.length,
    read: async (length) => {
      const part = bytes.subarray(at, at + length)
      at += part.length
      return part
    },
    close: () => {},
  }
}
