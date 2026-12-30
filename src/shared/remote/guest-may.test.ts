import { describe, expect, it } from 'vitest'
import type { SharedAccess } from './guest'
import { guestKindOf, guestMay, type GuestKind } from './guest-may'

const kinds: GuestKind[] = ['full', 'folder', 'watch']
/** The kinds of guest whose device gets the method through, for a session shared or not. */
const takes = (method: string, shared?: SharedAccess) =>
  kinds.filter((kind) => guestMay(kind, method, shared))

describe('Huli: what a guest’s own device shows', () => {
  it('knows the guest it is from the welcome', () => {
    expect(guestKindOf(['push', 'host-fs'])).toBeNull()
    expect(guestKindOf(['guest'])).toBe('full')
    expect(guestKindOf(['guest', 'guest-folder'])).toBe('folder')
    expect(guestKindOf(['guest', 'guest-watch'])).toBe('watch')
    expect(guestKindOf(['review-demo'])).toBe('demo')
  })

  it('leaves the owner’s devices everything', () => {
    for (const method of ['settings.update', 'tasks.start', 'bin.list', 'sessions.share']) {
      expect(guestMay(null, method), method).toBe(true)
      expect(takes(method), method).toEqual([])
    }
    for (const method of [
      'updates.check',
      'agents.updateCli',
      'remoteDesktop.status',
      'terminals.assign',
    ]) {
      expect(guestMay(null, method), method).toBe(true)
      expect(takes(method), method).toEqual([])
    }
  })

  it('offers each kind what the computer takes from it', () => {
    for (const method of ['sessions.list', 'sessions.open', 'artifacts.read', 'host.info']) {
      expect(takes(method), method).toEqual(['full', 'folder', 'watch'])
    }
    for (const method of ['sessions.create', 'sessions.rename', 'files.read', 'usage.summary']) {
      expect(takes(method), method).toEqual(['full', 'folder'])
    }
    for (const method of ['terminals.list', 'git.status', 'sessions.fork', 'sessions.rewind']) {
      expect(takes(method), method).toEqual(['full'])
    }
  })

  it('shows on the review demo computer what that takes', () => {
    expect(guestMay('demo', 'sessions.create')).toBe(true)
    expect(guestMay('demo', 'usage.summary')).toBe(false)
    expect(guestMay('demo', 'routines.list')).toBe(false)
  })

  it('offers a shared session what the owner shared of it', () => {
    expect(takes('sessions.page', 'view')).toEqual(['full', 'folder', 'watch'])
    expect(takes('sessions.queue', 'view')).toEqual([])
    for (const method of ['sessions.queue', 'sessions.send', 'sessions.interruptSteer']) {
      expect(takes(method, 'send'), method).toEqual(['full', 'folder', 'watch'])
    }
    expect(takes('files.read', 'view')).toEqual(['full'])
    for (const method of ['sessions.rename', 'sessions.archive', 'permissions.respondAll']) {
      expect(takes(method, 'send'), method).toEqual([])
    }
    expect(takes('permissions.respondAll', 'approve')).toEqual(['full'])
    expect(takes('sessions.rename', 'approve')).toEqual([])
    // Going on with what stopped is as sending again; a side chat or another branch is not.
    for (const method of ['sessions.retry', 'sessions.retryEmpty', 'sessions.resumeQueue']) {
      expect(takes(method, 'view'), method).toEqual([])
      expect(takes(method, 'send'), method).toEqual(['full', 'folder', 'watch'])
    }
    for (const method of ['sessions.sides', 'sessions.fork', 'sessions.rewind', 'browser.tabs']) {
      expect(takes(method, 'approve'), method).toEqual([])
    }
  })
})
