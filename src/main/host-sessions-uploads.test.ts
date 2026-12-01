// A window's attachment for another host, streamed from this computer's disk: main names the file
// only for a grant it made, which the window refers to by id, and never takes a file ref or a list
// of files from the window itself. The host's progress reaches the window that asked, under its
// own id, and that window alone may give the upload up.

import { describe, expect, it } from 'vitest'
import type { HostStatus } from '@shared/remote/hosts'
import { HostSessions, type RelayPort } from './host-sessions'

const HOST_ID = 'a'.repeat(32)
const GRANT = '8d3c7a52-6f1e-4b8a-9f2d-0c4e5b6a7d8e'
const FILE = 'C:\\Users\\me\\Downloads\\big.zip'

/** A port whose sends are kept, and whose other end the test speaks for. */
function port() {
  const listeners: ((event: { data: unknown }) => void)[] = []
  const sent: Record<string, unknown>[] = []
  const relay: RelayPort = {
    postMessage: (message) => sent.push(message as Record<string, unknown>),
    on: (event, listener) => {
      if (event === 'message') listeners.push(listener as (event: { data: unknown }) => void)
    },
    start: () => {},
    close: () => {},
  }
  return {
    relay,
    sent,
    speak: (data: unknown) => {
      for (const listener of listeners) listener({ data })
    },
  }
}

function setup() {
  const sessions = new HostSessions({
    grantedFile: (grantId) => (grantId === GRANT ? FILE : null),
  })
  const host = port()
  sessions.opened(HOST_ID, host.relay)
  const window = port()
  sessions.attach(window.relay)
  const other = port()
  sessions.attach(other.relay)
  const requests = () => host.sent.filter((message) => message.type === 'request')
  const answers = (from: ReturnType<typeof port>) =>
    from.sent.filter((message) => message.kind === 'message').map((message) => message.message)
  return { sessions, host, window, other, requests, answers }
}

const add = (bytes: unknown) => ({
  type: 'request',
  id: 7,
  method: 'attachments.add',
  params: { source: { bytes, mimeType: 'application/zip', name: 'big.zip' }, thumb: null },
})

describe("a window's file for another host", () => {
  it('goes as the file of the grant it names, which main alone lists', () => {
    const t = setup()
    t.window.speak({ hostId: HOST_ID, message: add({ $grant: GRANT }) })
    expect(t.requests()).toEqual([
      {
        type: 'request',
        id: expect.any(Number),
        method: 'attachments.add',
        params: {
          source: { bytes: { $file: 0 }, mimeType: 'application/zip', name: 'big.zip' },
          thumb: null,
        },
        files: [FILE],
      },
    ])
  })

  it('is refused for a grant main did not make, and nothing goes', () => {
    const t = setup()
    t.window.speak({ hostId: HOST_ID, message: add({ $grant: 'not-a-grant' }) })
    expect(t.requests()).toEqual([])
    expect(t.answers(t.window)).toEqual([
      { type: 'error', id: 7, error: expect.objectContaining({ code: 'invalid_params' }) },
    ])
  })

  it("never lists a file for the window's own ref or list", () => {
    const t = setup()
    t.window.speak({ hostId: HOST_ID, message: { ...add({ $file: 0 }), files: [FILE] } })
    const [request] = t.requests()
    expect(request).not.toHaveProperty('files')
    expect(request).toMatchObject({ params: { source: { bytes: { $file: 0 } } } })
  })

  it('names a grant only in an attachment added from bytes', () => {
    const t = setup()
    t.window.speak({
      hostId: HOST_ID,
      message: {
        type: 'request',
        id: 8,
        method: 'attachments.update',
        params: {
          id: 'x',
          thumb: null,
          scaled: { bytes: { $grant: GRANT }, mimeType: 'image/png' },
        },
      },
    })
    const [request] = t.requests()
    expect(request).not.toHaveProperty('files')
    expect(request).toMatchObject({ params: { scaled: { bytes: { $grant: GRANT } } } })
  })

  it('tells the window that asked how far it got, and no other window', () => {
    const t = setup()
    t.window.speak({ hostId: HOST_ID, message: add({ $grant: GRANT }) })
    const mainId = t.requests()[0]!.id
    const progress = { sent: 1024, size: 4096, route: 'lan', restarts: 0 }
    t.host.speak({ type: 'progress', id: mainId, progress })
    t.host.speak({ type: 'progress', id: mainId, progress: { sent: 'all', size: 4096 } })
    expect(t.answers(t.window)).toEqual([{ type: 'progress', id: 7, progress }])
    expect(t.answers(t.other)).toEqual([])
  })

  it('may be given up by the window that asked alone', () => {
    const t = setup()
    t.window.speak({ hostId: HOST_ID, message: add({ $grant: GRANT }) })
    const mainId = t.requests()[0]!.id
    t.other.speak({ hostId: HOST_ID, message: { type: 'cancel', id: 7 } })
    t.window.speak({ hostId: HOST_ID, message: { type: 'cancel', id: 99 } })
    expect(t.host.sent.filter((message) => message.type === 'cancel')).toEqual([])
    t.window.speak({ hostId: HOST_ID, message: { type: 'cancel', id: 7 } })
    expect(t.host.sent.filter((message) => message.type === 'cancel')).toEqual([
      { type: 'cancel', id: mainId },
    ])
  })

  it('waits with its file while the host connects, and is given up there', () => {
    const sessions = new HostSessions({ grantedFile: () => FILE, holdMs: 60_000 })
    sessions.connections([
      { id: HOST_ID, connection: { state: 'connecting' } } as unknown as HostStatus,
    ])
    const window = port()
    sessions.attach(window.relay)
    window.speak({ hostId: HOST_ID, message: add({ $grant: GRANT }) })
    window.speak({ hostId: HOST_ID, message: { ...add({ $grant: GRANT }), id: 9 } })
    window.speak({ hostId: HOST_ID, message: { type: 'cancel', id: 9 } })
    const host = port()
    sessions.opened(HOST_ID, host.relay)
    const requests = host.sent.filter((message) => message.type === 'request')
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({
      files: [FILE],
      params: { source: { bytes: { $file: 0 } } },
    })
    expect(
      window.sent.filter((message) => message.kind === 'message').map((message) => message.message),
    ).toEqual([
      { type: 'error', id: 9, error: expect.objectContaining({ data: { upload: 'cancelled' } }) },
    ])
    sessions.close()
  })
})
