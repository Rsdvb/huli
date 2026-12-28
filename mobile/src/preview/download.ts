// One file of a computer downloaded into the preview cache, a part at a time and each part checked:
// what the system's viewer opens (preview.ts) and what a reply shows as a picture (pictures.ts).

import { CryptoDigestAlgorithm, digest } from 'expo-crypto'
import { FileMode } from 'expo-file-system'
import { downloadFile } from '@shared/file-download'
import type { HostLink } from '@shared/remote/link'
import { call } from '../git'
import { baseName } from '../ui/session/format'
import { downloadTarget, dropDownload, keep, type Kept } from './cache'

export interface CopyRequest {
  link: HostLink
  folder: string
  path: string
  /** Where the cache keeps it (keyOf). */
  key: string
  signal: AbortSignal
  progress?(written: number, size: number): void
}

export type CopyResult =
  { kind: 'kept'; copy: Kept } | { kind: 'too-large'; size: number; limit: number }

let downloads = 0

export async function downloadCopy(of: CopyRequest): Promise<CopyResult> {
  const { link, folder, path, key } = of
  const target = downloadTarget(key, ++downloads)
  let handle = target.open(FileMode.WriteOnly)
  try {
    const result = await downloadFile({
      read: (part, signal) =>
        call(link, 'files.readBytes', { projectPath: folder, path, ...part }, signal),
      sha256: async (bytes) => hex(await digest(CryptoDigestAlgorithm.SHA256, bytes)),
      write: (bytes) => handle.writeBytes(bytes),
      restart: async () => {
        handle.close()
        target.delete()
        target.create()
        handle = target.open(FileMode.WriteOnly)
      },
      ...(of.progress ? { progress: of.progress } : {}),
      signal: of.signal,
    })
    handle.close()
    if (result.kind === 'too-large') {
      dropDownload(target)
      return result
    }
    return { kind: 'kept', copy: keep(key, baseName(path), result, target) }
  } catch (error) {
    try {
      handle.close()
    } catch {
      // Closed already.
    }
    dropDownload(target)
    throw error
  }
}

function hex(buffer: ArrayBuffer): string {
  let out = ''
  for (const byte of new Uint8Array(buffer)) out += byte.toString(16).padStart(2, '0')
  return out
}
