import { describe, expect, it } from 'vitest'
import { SessionTitles } from './titles'

describe('SessionTitles', () => {
  it('learns titles from sessions.listArchived and sessions.summary responses', () => {
    const titles = new SessionTitles()
    titles.request(10, 'sessions.listArchived')
    titles.received({
      type: 'response',
      id: 10,
      result: {
        items: [
          {
            summary: { id: 'arch-1', title: 'Archived fix' },
            parentTitle: null,
            subSessionCount: 0,
          },
          {
            summary: { id: 'arch-2', title: null },
            parentTitle: null,
            subSessionCount: 0,
          },
        ],
      },
    })

    titles.request(11, 'sessions.summary')
    titles.received({
      type: 'response',
      id: 11,
      result: {
        summary: { id: 'arch-3', title: 'Hydrated child' },
        related: [{ id: 'arch-3-parent', title: 'Hydrated parent' }],
      },
    })

    expect(titles.get('arch-1')).toBe('Archived fix')
    expect(titles.get('arch-2')).toBeNull()
    expect(titles.get('arch-3')).toBe('Hydrated child')
    expect(titles.get('arch-3-parent')).toBe('Hydrated parent')
  })

  it('Huli: tells a session the owner shared with a guest from the guest’s own', () => {
    const titles = new SessionTitles()
    const heard = (summary: object) =>
      titles.received({ type: 'event', event: { type: 'session.summary', summary } })
    heard({ id: 'own', title: 'Mine' })
    heard({ id: 'theirs', title: 'Owner', shared: 'send' })
    expect(titles.isShared('own')).toBe(false)
    expect(titles.isShared('theirs')).toBe(true)
    expect(titles.get('theirs')).toBe('Owner')
  })
})
