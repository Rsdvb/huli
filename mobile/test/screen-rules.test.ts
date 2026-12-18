// The phone's screen rules, apart from React and the device: when a failed thread read is tried
// again, the order of the home list's running sessions, the mentions a draft keeps, and when the
// composer's lists open.

import { describe, expect, it } from 'vitest'
import type { SessionSummary } from '@shared/agent-host'
import { caretAfter, editText, mentionAt } from '../src/composerText'
import { parseDraft, restoredMentions, savedMentions } from '../src/draftFormat'
import { homeItems, homeRows, type HomeInput, type Placed } from '../src/homeList'
import { sessionKey } from '../src/sessionMentions'
import { RETRY_FIRST, RETRY_MOST, readRetryWait } from '../src/threadRetry'

function running(id: string, turnStartedAt: number, updatedAt: number): Placed {
  const session = {
    id,
    title: id,
    status: 'running',
    phase: null,
    permissionCount: 0,
    attention: null,
    archivedAt: null,
    pinnedAt: null,
    createdAt: 1,
    updatedAt,
    turnStartedAt,
    projectPath: '/p',
  } as unknown as SessionSummary
  return { computer: 'c', session }
}

function runningOrder(sessions: Placed[]): string[] {
  const input: HomeInput = {
    sessions,
    folders: new Map(),
    projectNames: new Map(),
    tasks: [],
    taskIds: new Set(),
    grouping: 'time',
    collapsed: new Set(),
    expanded: new Set(),
    showEmptyFolders: false,
  }
  const items = homeItems(input)
  const start = items.findIndex((i) => i.kind === 'section' && i.key === '__running')
  const out: string[] = []
  for (const item of items.slice(start + 1)) {
    if (item.kind !== 'session') break
    out.push(item.placed.session.id)
  }
  return out
}

describe('the home list', () => {
  it('reuses section and unaffected rows on heartbeats and regroups on changes', () => {
    const build = homeRows()
    const a = running('a', 100, 200)
    const b = running('b', 200, 400)
    const input: HomeInput = {
      sessions: [a, b],
      folders: new Map(),
      projectNames: new Map(),
      tasks: [],
      taskIds: new Set(),
      grouping: 'project',
      collapsed: new Set(),
      expanded: new Set(),
      showEmptyFolders: false,
    }
    const first = build(input)
    const beat = { ...input, sessions: [running('a', 100, 900), b] }
    const second = build(beat)
    expect(second).toEqual(homeItems(beat))
    expect(second[0]).toBe(first[0])
    expect(second[1]).toBe(first[1])
    expect(second[2]).not.toBe(first[2])
    for (const patch of [
      { permissionCount: 1 },
      { pinnedAt: 2 },
      { archivedAt: 3 },
      { turnStartedAt: 500 },
      { task: { taskId: 't' } },
      { projectPath: 'other' },
    ]) {
      const next = {
        ...input,
        sessions: [{ ...a, session: { ...a.session, ...patch } as SessionSummary }, b],
      }
      expect(build(next)).toEqual(homeItems(next))
      expect(build(input)).toEqual(homeItems(input))
    }
  })
  it('keeps running sessions still while they stream, newest turn first', () => {
    const before = runningOrder([running('a', 100, 500), running('b', 200, 400)])
    // a streams a step: its updatedAt passes b's, and the rows stay where they were.
    const after = runningOrder([running('a', 100, 900), running('b', 200, 400)])
    expect(before).toEqual(['b', 'a'])
    expect(after).toEqual(before)
  })
})

describe('a thread read that failed', () => {
  it('is tried again, waiting longer each time up to the most', () => {
    const lost = { code: 'host_restarted' }
    expect(readRetryWait(lost, 0)).toBe(RETRY_FIRST)
    expect(readRetryWait(lost, 1)).toBe(RETRY_FIRST * 2)
    expect(readRetryWait(new TypeError('Network request failed'), 3)).toBe(RETRY_FIRST * 8)
    expect(readRetryWait(lost, 20)).toBe(RETRY_MOST)
  })

  it('is not tried again for a session the computer does not have', () => {
    expect(readRetryWait({ code: 'not_found', message: 'Unknown session' }, 0)).toBeNull()
    expect(readRetryWait({ code: 'not_found' }, 5)).toBeNull()
  })
})

describe('a draft', () => {
  const attachment = {
    id: 'att-1',
    type: 'file',
    name: 'a.ts',
    uri: null,
    mimeType: 'text/plain',
    size: 3,
    sent: null,
    thumb: null,
    blob: null,
  }

  it('keeps an @ of another session across leaving the screen', () => {
    const text = '看看 @修登录 和 @a.ts'
    const mentions = [
      { key: sessionKey('s-1'), from: 3, to: 7 },
      { key: 'k-file', from: 10, to: 15 },
    ]
    const saved = savedMentions(
      mentions,
      new Map([['k-file', 'att-1']]),
      new Map([['s-1', '修登录']]),
    )
    const stored = JSON.parse(
      JSON.stringify({
        text,
        attachments: [{ attachment, kind: 'project', uri: 'a.ts' }],
        mentions: saved,
      }),
    )
    const draft = parseDraft(stored)
    const back = restoredMentions(draft!.mentions, new Map([['att-1', 'k-new']]))
    expect(back.mentions).toEqual([
      { key: sessionKey('s-1'), from: 3, to: 7 },
      { key: 'k-new', from: 10, to: 15 },
    ])
    expect(back.titles.get('s-1')).toBe('修登录')
  })

  it('drops a file mention whose attachment it no longer holds, or one past the text', () => {
    const draft = parseDraft({
      text: 'hi @x',
      attachments: [],
      mentions: [
        { from: 3, to: 5, attachmentId: 'gone' },
        { from: 3, to: 9, sessionId: 's', title: 't' },
      ],
    })
    expect(draft?.mentions).toEqual([])
  })
})

describe('the composer', () => {
  it('opens the @ list on the first @, as iOS reports the caret before the text', () => {
    // iOS: the selection event saw "看看" without the "@", and left the caret untracked.
    const edit = editText('看看', '看看@', [])
    const caret = caretAfter(edit)
    expect(caret).toBe(3)
    expect(mentionAt(edit.text, caret, [])?.query).toBe('')
  })

  it('takes the full-width ＠ Chinese keyboards type, and a / at the start', () => {
    expect(caretAfter(editText('', '＠', []))).toBe(1)
    expect(caretAfter(editText('', '/', []))).toBe(1)
    expect(caretAfter(editText('看', '看看', []))).toBeNull()
  })
})
