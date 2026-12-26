import { it, expect } from 'vitest'
import type { BrowserCallRequest } from '@shared/browser'
import {
  guestBrowserCall,
  guestMode,
  guestTask,
  pauseGuest,
  restoreHost,
  useGuest,
  endGuestTurn,
} from './browser-route'

function request(id: string): BrowserCallRequest {
  return {
    callId: 1,
    sessionId: id,
    tool: 'browser_navigate',
    args: { url: 'https://example.org' },
    projectPath: '',
  }
}
it('only admits the three guest actions and never forwards host credentials, files or ports', () => {
  expect(guestTask('browser_navigate', { url: 'https://example.org' })).toEqual({
    kind: 'open',
    url: 'https://example.org/',
  })
  expect(guestTask('browser_tabs', { action: 'new' })).toEqual({ kind: 'open', url: 'about:blank' })
  expect(guestTask('browser_take_screenshot', {})).toEqual({ kind: 'capture' })
  for (const url of [
    'javascript:window.close()',
    'data:text/plain,a',
    'file:///tmp',
    'ssh://x',
    'https://u:p@example.org',
    '',
  ])
    expect(guestTask('browser_navigate', { url })).toBeUndefined()
  expect(
    guestTask('browser_navigate', { url: 'https://example.org', forward_ports: [8080] }),
  ).toBeUndefined()
  expect(guestTask('browser_take_screenshot', { full_page: true })).toBeUndefined()
  expect(guestTask('browser_tabs', { action: 'close' })).toBeUndefined()
})
it('a detached guest remains blocked until explicit host selection', async () => {
  const id = 'local-a',
    key = 'a'.repeat(32)
  const req = request(id)
  let calls = 0
  expect(guestBrowserCall(req, false)).toBeUndefined()
  useGuest(id, {
    key,
    owner: 3,
    run: async (task) => {
      calls++
      return task.kind === 'capture' ? 'jpeg' : undefined
    },
  })
  expect(guestMode(id, key)).toBe('guest')
  expect(guestMode(id, 'b')).toBe('paused')
  expect(guestBrowserCall(request('local-b'), false)).toBeUndefined()
  expect(await guestBrowserCall(req, true)).toHaveProperty('error')
  expect(await guestBrowserCall({ ...req, isolated: true }, false)).toHaveProperty('error')
  expect(await guestBrowserCall({ ...req, tool: 'browser_click' }, false)).toHaveProperty('error')
  expect(calls).toBe(0)
  expect(await guestBrowserCall(req, false)).toHaveProperty(
    'result.value.url',
    'https://example.org/',
  )
  expect(
    await guestBrowserCall({ ...req, tool: 'browser_take_screenshot', args: {} }, false),
  ).toHaveProperty('result.image', 'jpeg')
  expect(() => restoreHost(id, 42)).toThrow('busy')
  pauseGuest(key)
  expect(await guestBrowserCall(req, false)).toHaveProperty('error')
  expect(calls).toBe(2)
  restoreHost(id, 3)
  expect(guestBrowserCall(req, false)).toBeUndefined()
})
it('ending a turn cancels a pending answer without invoking host tools', async () => {
  const req = request('local-c')
  useGuest(req.sessionId, {
    owner: 5,
    key: 'x',
    run: async () => {
      endGuestTurn(req.sessionId)
      return 'private'
    },
  })
  expect(await guestBrowserCall(req, false)).toHaveProperty('error')
  restoreHost(req.sessionId, 5)
})

it('pins guest calls to their selected clone, including after disconnect and restoring the host', async () => {
  const id = 'cage-browser'
  const guest = { ...request(id), cage: { kind: 'guest' as const, clone: 'dddddddddd' } }
  const host = { ...request(id), cage: { kind: 'host' as const, clone: guest.cage.clone } }
  let opened = 0
  const open = async () => {
    opened++
    return undefined
  }
  expect(await guestBrowserCall(guest, false)).toHaveProperty('error')
  useGuest(id, { clone: 'cccccccccc', owner: 7, key: 'other', run: open })
  expect(await guestBrowserCall(guest, false)).toHaveProperty('error')
  useGuest(id, { clone: guest.cage.clone, owner: 7, key: 'selected', run: open })
  expect(await guestBrowserCall(host, false)).toHaveProperty('error')
  expect(await guestBrowserCall(guest, false)).toHaveProperty('result')
  pauseGuest('selected')
  expect(await guestBrowserCall(host, false)).toHaveProperty('error')
  expect(await guestBrowserCall(guest, false)).toHaveProperty('error')
  restoreHost(id, 7)
  expect(await guestBrowserCall(guest, false)).toHaveProperty('error')
  expect(guestBrowserCall(host, false)).toBeUndefined()
  expect(opened).toBe(1)
})
