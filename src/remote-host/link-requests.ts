// Main's requests to another host and the host's answers, with the bytes in them carried as the
// channel's streams, as a paired device carries them: each binary value in a request goes ahead as
// an upload the request then names, and each stream an answer names comes back as bytes before
// main hears the answer. A request goes on the wire under an id of the link's own, taken once its
// uploads are sent, so the ids the host reads rise in the order they arrive and its count of what
// it read stays true; one whose upload a dropped connection cut short goes again, upload and all.
// Main may also name files of this computer's disk for a request, each in place of a value as
// `{ $file: index }` into the list it gives beside the request: such a file streams from disk a
// part at a time, one request's files at a time; main hears how far it got and may give it up,
// and it starts over from its first byte, a few times at most, on the connection after a drop.

import { inflateRawSync } from 'node:zlib'
import type { LogFn } from '../agent-host/storage'
import { BYTES_PER_FRAME, MAX_MESSAGE } from '@shared/remote/channel'
import { bytesOf, findPlaces, isBinary, type Place } from '@shared/remote/places'
import { MAX_UPLOAD_BYTES, MEMORY_UPLOAD_BYTES } from '@shared/remote/streams'
import type {
  UploadFailure,
  UploadFailureData,
  UploadProgress,
  UploadRoute,
} from '@shared/remote/upload-progress'
import { portError } from '@shared/hosts-text'
import type { PortError } from '@shared/port-rpc'
import { memoryUpload, openUploadFile, type UploadFile } from './upload-files'
import { BEFORE_FIRST_CONNECTION, HeldInput, terminalInput } from '@shared/terminal-input'

/** Bytes the transport may hold before an upload waits for them to leave. */
const HIGH_WATER = 256 * 1024

/** Deeper than any request nests. */
const MAX_DEPTH = 64

/** How much of a file is read at a time. */
export const READ_BYTES = 256 * 1024

/** Times a request's files start over after drops or moves before it fails. */
export const MAX_RESTARTS = 3

/** How often main hears how far a file got, at most. */
const PROGRESS_MS = 500

/** The fewest bytes a host's limit on uploads names, which tells it from a count of seconds. */
const LEAST_LIMIT = 1024 * 1024

/** The session requests go on. */
export interface RequestWire {
  send(value: unknown): void
  sendBytes(stream: number, data: Uint8Array): Promise<void>
  buffered(): number
  drained(): Promise<void>
  /** Whether the host takes byte streams, as its welcome says. */
  readonly bytes: boolean
}

interface Outgoing {
  /** Main's id, which the answer goes back under. */
  id: number
  message: Record<string, unknown>
  /** When main sent it. */
  at: number
  /** The id it went on the wire under; null until it went. */
  wire: number | null
  /** Counts its posts, so an upload for one that was posted again stops. */
  attempt: number
  /** The files main named for its `$file` refs, by index. */
  files: readonly string[]
  /** Whether a file of it began to go, so that posting it again starts the file over. */
  begun: boolean
  restarts: number
}

interface Upload {
  ref: { $stream: number }
  /** Bytes in memory, or a file main named, read a part at a time. */
  source: { bytes: Uint8Array } | { file: string }
}

/** An upload under way, for the host to give up. */
interface Sending {
  outgoing: Outgoing
  size: number
  file: boolean
}

/** A request waiting for its turn to stream its files. */
interface Turn {
  outgoing: Outgoing
  go: () => void
}

/** An answer whose streams are still coming. */
interface Awaited {
  message: Record<string, unknown>
  streams: number[]
  left: number
}

type Download =
  | {
      kind: 'field'
      place: Place
      size: number
      received: number
      chunks: Uint8Array[]
      awaited: Awaited
    }
  | {
      /** 大响应整体通过字节流分块传回（支持可选 raw deflate 压缩）。 */
      kind: 'response'
      encoding?: 'deflate'
      size: number
      received: number
      chunks: Uint8Array[]
      awaited: Awaited
    }

export interface LinkRequestsOptions {
  toMain(message: unknown): void
  /** The id of a stream this side opens, shared with the link's forwards: odd, above the last. */
  nextStream(): number
  /** Called whenever the link transitions between idle and waiting for a request answer/download. */
  waitingChanged?(waiting: boolean): void
  log: LogFn
  /** Opens a file main named; the disk's own unless a test watches the reads. */
  openUpload?: (file: string) => Promise<UploadFile>
  /** The route the session is on, which main hears with a file's progress. */
  route?: () => UploadRoute | null
}

export class LinkRequests {
  /** Main's requests not answered yet, by main's id, in the order main sent them. */
  private readonly outgoing = new Map<number, Outgoing>()
  private readonly byWire = new Map<number, Outgoing>()
  private readonly downloads = new Map<number, Download>()
  /** Uploads under way, for the host to give one up. */
  private readonly uploads = new Map<number, Sending>()
  /** The request whose files are streaming, and those waiting to stream theirs, in order. */
  private streaming: Outgoing | null = null
  private readonly turns: Turn[] = []
  /** The typing in terminals that waits for a session. */
  private readonly held = new HeldInput<Outgoing>((outgoing) => {
    this.reject(outgoing, { code: 'unavailable', message: 'The host was not connected' })
  })
  private wire: RequestWire | null = null
  /** Whether there was a session before. */
  private attached = false
  private nextWire = 1
  private lastWaiting = false
  /** The link's own requests, under negative ids main never uses, by id. */
  private readonly own = new Map<number, (answer: Record<string, unknown>) => void>()
  private nextOwn = -1

  constructor(private readonly options: LinkRequestsOptions) {}

  private syncWaiting(): void {
    const waiting = this.wire !== null && (this.outgoing.size > 0 || this.downloads.size > 0)
    if (waiting === this.lastWaiting) return
    this.lastWaiting = waiting
    this.options.waitingChanged?.(waiting)
  }

  private toMain(message: unknown): void {
    const id = (message as { id?: unknown } | null)?.id
    const own = typeof id === 'number' ? this.own.get(id) : undefined
    if (!own) return this.options.toMain(message)
    this.own.delete(id as number)
    own(message as Record<string, unknown>)
  }

  /** A request of the link's own, as main's go: its `response` or `error` message. */
  call(method: string, params: unknown): Promise<Record<string, unknown>> {
    const id = this.nextOwn--
    return new Promise((resolve) => {
      this.own.set(id, resolve)
      this.request({ type: 'request', id, method, params })
    })
  }

  /** Requests waiting for an answer. */
  get waiting(): number {
    return this.outgoing.size
  }

  /** Non-internal requests (`id > 0`, from main or windows) waiting for an answer. */
  get externalWaiting(): number {
    let count = 0
    for (const id of this.outgoing.keys()) {
      if (id > 0) count++
    }
    return count
  }

  /** Whether a file of this computer's is on its way, which a move to another route starts over. */
  get streamingFiles(): boolean {
    return this.streaming !== null && this.outgoing.get(this.streaming.id) === this.streaming
  }

  /**
   * A request from main, which goes now if a session is up, or on the next. Its `files` name the
   * paths of its `$file` refs; they go to the host only as the bytes read from them.
   */
  request(message: Record<string, unknown>): void {
    const { files, ...rest } = message
    const id = rest.id as number
    const at = this.attached ? Date.now() : BEFORE_FIRST_CONNECTION
    const outgoing: Outgoing = {
      id,
      message: rest,
      at,
      wire: null,
      attempt: 0,
      files: Array.isArray(files) && files.every((file) => typeof file === 'string') ? files : [],
      begun: false,
      restarts: 0,
    }
    this.outgoing.set(id, outgoing)
    this.syncWaiting()
    if (this.wire) this.post(this.wire, outgoing)
    else this.hold(outgoing)
  }

  /** Typing in a terminal waits only for a moment; anything else until there is a session. */
  private hold(outgoing: Outgoing): void {
    const input = terminalInput(outgoing.message.method, outgoing.message.params)
    if (input) this.held.hold(outgoing, input, outgoing.at)
  }

  /**
   * Main gives a request up: one still sending its files stops, and the host deletes what it got.
   * One the host already has is past giving up; its answer still comes.
   */
  cancel(id: unknown): void {
    const outgoing = typeof id === 'number' ? this.outgoing.get(id) : undefined
    if (!outgoing || outgoing.wire !== null) return
    for (const [stream, sending] of this.uploads) {
      if (sending.outgoing !== outgoing) continue
      this.uploads.delete(stream)
      this.wire?.send({ type: 'stream.cancel', stream })
    }
    this.reject(outgoing, failure('cancelled', 'The upload was given up'))
  }

  /**
   * A session to send on. A resumed one names the last request the host read, whose answers still
   * come; the rest go again.
   */
  attach(wire: RequestWire, read: number): void {
    this.wire = wire
    this.attached = true
    this.syncWaiting()
    // What went and was not read is as old as what never went.
    for (const outgoing of [...this.outgoing.values()]) {
      if (outgoing.wire !== null && outgoing.wire > read) this.hold(outgoing)
    }
    this.held.release()
    for (const outgoing of this.outgoing.values()) {
      if (outgoing.wire !== null && outgoing.wire <= read) continue
      this.post(wire, outgoing)
    }
  }

  /** The session went for now: requests wait for the next, and uploads under way stop. */
  detach(): void {
    this.wire = null
    this.syncWaiting()
  }

  /** The host's session is gone: nothing more is answered here. */
  lose(): void {
    this.wire = null
    for (const [id, own] of [...this.own]) {
      this.own.delete(id)
      own({ type: 'error', id, error: internal('The host is gone') })
    }
    this.outgoing.clear()
    this.held.clear()
    this.byWire.clear()
    this.downloads.clear()
    this.uploads.clear()
    // Each request waiting for its turn hears that it is no longer current, and stops.
    this.streaming = null
    for (const turn of this.turns.splice(0)) turn.go()
    this.syncWaiting()
  }

  /** A JSON message from the host: its answers and streams are handled here, the rest go to main. */
  received(value: Record<string, unknown>): void {
    switch (value.type) {
      case 'response':
      case 'error':
        return this.answered(value)
      case 'response.stream':
        return this.streamedResponse(value)
      case 'stream.end':
        return this.ended(value.stream)
      case 'stream.cancel':
        return this.cancelled(value.stream, value.error)
    }
    this.toMain(value)
  }

  /** A part of one of the host's streams. */
  bytes(stream: number, data: Uint8Array): void {
    const download = this.downloads.get(stream)
    if (!download) return
    if (download.received + data.length > download.size) {
      return this.fail(download.awaited, internal('The host sent more bytes than it said'))
    }
    download.chunks.push(data.slice())
    download.received += data.length
  }

  private post(wire: RequestWire, outgoing: Outgoing): void {
    const attempt = ++outgoing.attempt
    if (outgoing.wire !== null) this.byWire.delete(outgoing.wire)
    outgoing.wire = null
    const uploads: Upload[] = []
    const message = withRefs(outgoing.message, uploads, outgoing.files, 0) as Record<
      string,
      unknown
    >
    if (uploads.length === 0) return this.put(wire, outgoing, message)
    if (!wire.bytes) {
      return this.reject(outgoing, portError('invalid_params', 'remote.noFiles'))
    }
    // Main's bytes are in memory already, so they go as large as a window hands the host its own.
    if (
      uploads.some(
        (upload) => 'bytes' in upload.source && upload.source.bytes.length > MEMORY_UPLOAD_BYTES,
      )
    ) {
      return this.reject(
        outgoing,
        portError('invalid_params', 'remote.uploadTooLarge', { max: MEMORY_UPLOAD_BYTES }),
      )
    }
    if (outgoing.begun && ++outgoing.restarts > MAX_RESTARTS) {
      const dropped = 'The connection dropped again and again while a file was uploading'
      return this.reject(outgoing, failure('dropped', dropped))
    }
    void this.upload(wire, outgoing, attempt, message, uploads)
  }

  private async upload(
    wire: RequestWire,
    outgoing: Outgoing,
    attempt: number,
    message: Record<string, unknown>,
    uploads: Upload[],
  ): Promise<void> {
    const current = (): boolean =>
      this.wire === wire &&
      outgoing.attempt === attempt &&
      this.outgoing.get(outgoing.id) === outgoing
    const files = uploads.some((upload) => 'file' in upload.source)
    const streams: number[] = []
    let reader: UploadFile | null = null
    try {
      if (files) {
        await this.turn(outgoing)
        if (!current()) return
        outgoing.begun = true
      }
      for (const { ref, source } of uploads) {
        reader = 'bytes' in source ? memoryUpload(source.bytes) : await this.open(source.file)
        if (!current()) return
        const { size } = reader
        const file = 'file' in source
        if (size > MAX_UPLOAD_BYTES) {
          const tooLarge = `A file is at most ${MAX_UPLOAD_BYTES} bytes`
          throw new Failed(failure('too_large', tooLarge, MAX_UPLOAD_BYTES))
        }
        const stream = this.options.nextStream()
        ref.$stream = stream
        streams.push(stream)
        this.uploads.set(stream, { outgoing, size, file })
        wire.send({ type: 'stream.open', stream, size })
        const progress = file ? this.progress(outgoing, size) : null
        progress?.(0)
        let sent = 0
        while (sent < size) {
          const part = (await reader.read(Math.min(READ_BYTES, size - sent))).subarray(
            0,
            size - sent,
          )
          if (!current()) return
          if (part.length === 0) {
            throw new Failed(failure('changed', 'The file got shorter while it was uploading'))
          }
          for (let offset = 0; offset < part.length; offset += BYTES_PER_FRAME) {
            await wire.sendBytes(stream, part.subarray(offset, offset + BYTES_PER_FRAME))
            if (wire.buffered() > HIGH_WATER) await wire.drained()
            if (!current()) return
          }
          sent += part.length
          progress?.(sent)
        }
        wire.send({ type: 'stream.end', stream })
        const done = reader
        reader = null
        await done.close()
      }
      if (current()) this.put(wire, outgoing, message)
    } catch (error) {
      if (!current()) return
      const reason = error instanceof Failed ? error.error : internal((error as Error).message)
      this.reject(outgoing, reason)
    } finally {
      await reader?.close()
      for (const stream of streams) this.uploads.delete(stream)
      if (files) this.endTurn(outgoing)
    }
  }

  /** Opens a file main named; one this computer cannot read fails the request, saying so. */
  private async open(file: string): Promise<UploadFile> {
    try {
      return await (this.options.openUpload ?? openUploadFile)(file)
    } catch (error) {
      this.options.log('warn', `A file to upload could not be read: ${(error as Error).message}`)
      throw new Failed(failure('unreadable', 'The file could not be read'))
    }
  }

  /** Tells main how far a file of `outgoing` got, from 0 to `size`, at most so often. */
  private progress(outgoing: Outgoing, size: number): (sent: number) => void {
    let told = 0
    return (sent) => {
      const now = Date.now()
      if (sent !== 0 && sent !== size && now - told < PROGRESS_MS) return
      told = now
      const progress: UploadProgress = {
        sent,
        size,
        route: this.options.route?.() ?? null,
        restarts: outgoing.restarts,
      }
      this.toMain({ type: 'progress', id: outgoing.id, progress })
    }
  }

  /** Waits until no other request's files are streaming. */
  private turn(outgoing: Outgoing): Promise<void> {
    const holder = this.streaming
    if (!holder || holder === outgoing || this.outgoing.get(holder.id) !== holder) {
      this.streaming = outgoing
      return Promise.resolve()
    }
    return new Promise((go) => this.turns.push({ outgoing, go }))
  }

  /** The files of `outgoing` went, or stopped: the next request waiting streams its own. */
  private endTurn(outgoing: Outgoing): void {
    if (this.streaming !== outgoing) return
    this.streaming = null
    const next = this.turns.shift()
    if (!next) return
    this.streaming = next.outgoing
    next.go()
  }

  private put(wire: RequestWire, outgoing: Outgoing, message: Record<string, unknown>): void {
    const id = this.nextWire++
    outgoing.wire = id
    this.byWire.set(id, outgoing)
    wire.send({ ...message, id })
  }

  /** Main hears a request failed here, before or without the host answering it. */
  private reject(outgoing: Outgoing, error: PortError): void {
    this.outgoing.delete(outgoing.id)
    if (outgoing.wire !== null) this.byWire.delete(outgoing.wire)
    outgoing.attempt++
    this.syncWaiting()
    this.toMain({ type: 'error', id: outgoing.id, error })
  }

  private answered(value: Record<string, unknown>): void {
    const outgoing = typeof value.id === 'number' ? this.byWire.get(value.id) : undefined
    if (!outgoing) return
    this.byWire.delete(outgoing.wire!)
    this.outgoing.delete(outgoing.id)
    const message = { ...value, id: outgoing.id }
    const places = value.type === 'response' ? findPlaces(message, 'result', isStreamRef) : []
    if (places.length === 0) {
      this.syncWaiting()
      return this.toMain(message)
    }
    // Registered now, before the bytes that follow the answer on the channel.
    const awaited: Awaited = { message, streams: [], left: places.length }
    for (const place of places) {
      const { $stream, size } = place.holder[place.key] as { $stream: number; size: number }
      awaited.streams.push($stream)
      this.downloads.set($stream, { kind: 'field', place, size, received: 0, chunks: [], awaited })
    }
    this.syncWaiting()
  }

  /** 注册一条大响应流：先于后续 bytes 帧到达，收齐后解压并还原为常规 response 交付主进程。 */
  private streamedResponse(value: Record<string, unknown>): void {
    const outgoing = typeof value.id === 'number' ? this.byWire.get(value.id) : undefined
    if (!outgoing) return
    this.byWire.delete(outgoing.wire!)
    this.outgoing.delete(outgoing.id)
    const { stream, size, encoding } = value
    const validEncoding = encoding === undefined || encoding === 'deflate'
    if (
      typeof stream !== 'number' ||
      !Number.isSafeInteger(stream) ||
      stream <= 0 ||
      typeof size !== 'number' ||
      !Number.isSafeInteger(size) ||
      size < 0 ||
      size > MAX_MESSAGE ||
      !validEncoding
    ) {
      if (typeof stream === 'number' && Number.isSafeInteger(stream) && stream > 0) {
        this.wire?.send({ type: 'stream.cancel', stream })
      }
      this.syncWaiting()
      return this.toMain({
        type: 'error',
        id: outgoing.id,
        error: internal('The host sent an invalid streamed response header'),
      })
    }
    const message: Record<string, unknown> = { type: 'response', id: outgoing.id }
    const awaited: Awaited = { message, streams: [stream], left: 1 }
    this.downloads.set(stream, {
      kind: 'response',
      ...(encoding === 'deflate' ? { encoding: 'deflate' } : {}),
      size,
      received: 0,
      chunks: [],
      awaited,
    })
    this.syncWaiting()
  }

  private ended(stream: unknown): void {
    const download = typeof stream === 'number' ? this.downloads.get(stream) : undefined
    if (!download) return
    const { awaited } = download
    if (download.received !== download.size) {
      return this.fail(awaited, portError('internal', 'remote.streamShort'))
    }
    this.downloads.delete(stream as number)
    this.syncWaiting()
    if (download.kind === 'response') {
      try {
        const joinedBytes = new Uint8Array(joined(download.chunks, download.size))
        const plain =
          download.encoding === 'deflate'
            ? inflateRawSync(joinedBytes, { maxOutputLength: MAX_MESSAGE })
            : joinedBytes
        const json = new TextDecoder('utf-8', { fatal: true }).decode(plain)
        awaited.message.result = JSON.parse(json)
        this.toMain(awaited.message)
      } catch {
        this.fail(awaited, internal('The streamed response could not be decoded'))
      }
      return
    }
    download.place.holder[download.place.key] = joined(download.chunks, download.size)
    if (--awaited.left === 0) this.toMain(awaited.message)
  }

  private cancelled(stream: unknown, error: unknown): void {
    if (typeof stream !== 'number') return
    const reason = isPortError(error) ? error : portError('internal', 'remote.streamGivenUp')
    const sending = this.uploads.get(stream)
    if (sending) {
      this.uploads.delete(stream)
      this.options.log('warn', `A host gave up an upload: ${reason.code}`)
      const why = sending.file ? hostFailure(reason, sending.size) : reason
      return this.reject(sending.outgoing, why)
    }
    const download = this.downloads.get(stream)
    if (!download) return
    this.downloads.delete(stream)
    this.syncWaiting()
    this.fail(download.awaited, reason)
  }

  /** An answer whose bytes did not all come fails, and the host stops sending the rest. */
  private fail(awaited: Awaited, error: PortError): void {
    for (const stream of awaited.streams) {
      if (!this.downloads.delete(stream)) continue
      this.wire?.send({ type: 'stream.cancel', stream })
    }
    this.syncWaiting()
    this.toMain({ type: 'error', id: awaited.message.id, error })
  }
}

function internal(message: string): PortError {
  return { code: 'internal', message }
}

/** A streamed file's failure, whose reason the window words. */
function failure(upload: UploadFailure, message: string, max?: number): PortError {
  const data: UploadFailureData = { upload, ...(max === undefined ? {} : { max }) }
  return { code: upload === 'cancelled' ? 'invalid_params' : 'unavailable', message, data }
}

/** Thrown with a streamed file's failure. */
class Failed extends Error {
  constructor(readonly error: PortError) {
    super(error.message)
  }
}

/**
 * Why the host gave a file of `size` bytes up, told apart by the code and the limit it names: the
 * words are in the host's language, the number the same in each.
 */
function hostFailure(error: PortError, size: number): PortError {
  if (error.code === 'unavailable') return { ...error, data: { upload: 'no_space' } }
  if (error.code === 'busy') return { ...error, data: { upload: 'busy' } }
  if (error.code !== 'invalid_params') return error
  const limit = Math.max(0, ...(error.message.match(/\d+/g) ?? []).map(Number))
  if (limit < LEAST_LIMIT || limit >= size) return error
  const upload: UploadFailure = limit < MAX_UPLOAD_BYTES ? 'older_host' : 'too_large'
  return { ...error, data: { upload, max: limit } satisfies UploadFailureData }
}

function isPortError(value: unknown): value is PortError {
  const { code, message } = (value ?? {}) as Record<string, unknown>
  return typeof code === 'string' && typeof message === 'string'
}

/** A stream an answer names: `$stream` and its `size`, and nothing else. */
function isStreamRef(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const { $stream, size } = value as Record<string, unknown>
  return (
    Object.keys(value).length === 2 &&
    Number.isSafeInteger($stream) &&
    Number.isSafeInteger(size) &&
    (size as number) >= 0
  )
}

/**
 * A copy of `value` with each binary value, and each ref to a file main named, replaced by a ref
 * its upload fills in.
 */
function withRefs(
  value: unknown,
  uploads: Upload[],
  files: readonly string[],
  depth: number,
): unknown {
  if (isBinary(value)) {
    const ref = { $stream: 0 }
    uploads.push({ ref, source: { bytes: bytesOf(value) } })
    return ref
  }
  const file = fileRef(value, files)
  if (file !== null) {
    const ref = { $stream: 0 }
    uploads.push({ ref, source: { file } })
    return ref
  }
  if (typeof value !== 'object' || value === null || depth >= MAX_DEPTH) return value
  if (Array.isArray(value)) return value.map((item) => withRefs(item, uploads, files, depth + 1))
  const copy: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value)) {
    copy[key] = withRefs(item, uploads, files, depth + 1)
  }
  return copy
}

/** The file a `{ $file: index }` names in main's list, or null for any other value. */
function fileRef(value: unknown, files: readonly string[]): string | null {
  if (files.length === 0 || typeof value !== 'object' || value === null) return null
  const keys = Object.keys(value)
  if (keys.length !== 1 || keys[0] !== '$file') return null
  const index = (value as { $file: unknown }).$file
  return Number.isSafeInteger(index) ? (files[index as number] ?? null) : null
}

function joined(chunks: Uint8Array[], size: number): ArrayBuffer {
  const out = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out.buffer
}
