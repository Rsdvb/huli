// Decode the selected file and prepare the carried thread off Electron's event loop.
import { open } from 'node:fs/promises'
import { parentPort, workerData } from 'node:worker_threads'
import { writeExportFileAtomic } from '../export-write'
import { ChatError, MAX_BYTES, decode, encode, type Chat, type Prepared } from './codec'

export type Request = { file: string; chat?: Chat }
export type Reply =
  { ok: true; prepared?: Prepared } | { ok: false; reason: ChatError['reason'] | 'io' }

async function run({ file, chat }: Request): Promise<Reply> {
  if (chat) {
    const bytes = encode(chat)
    // Do not write a file the same build cannot open.
    decode(bytes)
    await writeExportFileAtomic(file, bytes)
    return { ok: true }
  }
  const handle = await open(file, 'r')
  try {
    const stat = await handle.stat()
    if (!stat.isFile()) throw new ChatError('invalid')
    if (stat.size > MAX_BYTES) throw new ChatError('large')
    const buf = Buffer.alloc(stat.size)
    let offset = 0
    while (offset < buf.length) {
      const { bytesRead } = await handle.read(buf, offset, buf.length - offset, offset)
      if (!bytesRead) throw new ChatError('damaged')
      offset += bytesRead
    }
    if ((await handle.stat()).size !== buf.length) throw new ChatError('damaged')
    return { ok: true, prepared: decode(buf) }
  } finally {
    await handle.close()
  }
}

void run(workerData as Request).then(
  (reply) => parentPort!.postMessage(reply),
  (error: unknown) =>
    parentPort!.postMessage({
      ok: false,
      reason: error instanceof ChatError ? error.reason : 'io',
    } satisfies Reply),
)
