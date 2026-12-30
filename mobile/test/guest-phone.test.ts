// Huli: what a guest's phone offers: which requests it may answer, which files it opens, and what
// it keeps of the computer about being a guest there.

import { describe, expect, it } from 'vitest'
import { ISOLATION_AGENT_ID } from '@shared/isolation'
import { demoAllows } from '@shared/remote/demo'
import type { HostLink } from '@shared/remote/link'
import {
  DEMO_FEATURE,
  GUEST_FEATURE,
  GUEST_FOLDER_FEATURE,
  GUEST_WATCH_FEATURE,
  type Welcome,
} from '@shared/remote/protocol'
import type { ThreadEntry } from '@shared/thread'
import { answersHere, readsFiles } from '../src/answers'
import { pairedHost, welcomePatch } from '../src/hostRecord'
import { environmentId, isolationDraft } from '../src/isolationDraft'
import { queueOnce, requestOnce } from '../src/sendOnce'

const entry = (kind: string, fields: object = {}) =>
  ({ id: 'e', kind, ...fields }) as unknown as ThreadEntry
const allow = entry('tool', { permission: { requestId: 'r' } })
const plain = entry('tool', {
  permission: { requestId: 'r', options: [{ id: 'once', kind: 'allow_once', name: 'Allow' }] },
})
const question = entry('tool', { permission: { requestId: 'r', questions: [{}] } })

describe('the requests a phone may answer', () => {
  it('are all of them on the owner’s phone', () => {
    for (const kind of ['tool', 'settings_change', 'problem_report', 'surface_access']) {
      expect(answersHere(entry(kind), null, undefined)).toBe(true)
    }
  })

  it('leave the owner’s own to the owner for a full guest', () => {
    expect(answersHere(allow, 'full', undefined)).toBe(true)
    expect(answersHere(entry('project_mcp'), 'full', undefined)).toBe(true)
    for (const kind of ['settings_change', 'routine_change', 'mcp_change', 'problem_report']) {
      expect(answersHere(entry(kind), 'full', undefined)).toBe(false)
    }
  })

  it('are the agent’s own requests alone for a guest held to a folder', () => {
    expect(answersHere(allow, 'folder', undefined)).toBe(true)
    for (const kind of ['computer_app', 'device_access', 'project_hooks', 'browser_origin']) {
      expect(answersHere(entry(kind), 'folder', undefined)).toBe(false)
    }
    expect(answersHere(allow, 'watch', undefined)).toBe(false)
  })

  it('are only questions in a session shared to send in, and none in one shared to read', () => {
    for (const guest of ['full', 'folder'] as const) {
      expect(answersHere(question, guest, 'send')).toBe(true)
      expect(answersHere(allow, guest, 'send')).toBe(false)
      expect(answersHere(question, guest, 'view')).toBe(false)
    }
  })

  it('are plain requests too in one the owner lets a full guest approve in', () => {
    expect(answersHere(plain, 'full', 'approve')).toBe(true)
    expect(answersHere(plain, 'full', 'send')).toBe(false)
    expect(answersHere(question, 'full', 'approve')).toBe(true)
    expect(answersHere(entry('settings_change'), 'full', 'approve')).toBe(false)
  })

  it('never hide the card of a kind the phone has no buttons for', () => {
    expect(answersHere(entry('bot_change'), 'watch', 'view')).toBe(true)
  })
})

it('a guest held to a folder opens files of its own sessions alone', () => {
  expect(readsFiles(null, undefined)).toBe(true)
  expect(readsFiles('full', 'view')).toBe(true)
  expect(readsFiles('folder', undefined)).toBe(true)
  expect(readsFiles('folder', 'send')).toBe(false)
  expect(readsFiles('watch', 'view')).toBe(false)
})

it('keeps with the computer which guest the phone is, and lets go of it with the next welcome', () => {
  const welcome = (features: string[]) =>
    ({
      host: { name: 'PC', platform: 'win32', version: '1' },
      device: { id: 'd', name: 'iPhone' },
      features,
      addresses: [],
    }) as unknown as Welcome
  const paired = (features: string[]) =>
    pairedHost({ id: 'a', hostKey: 'k', welcome: welcome(features), addresses: [], now: 1 })
  expect(paired([]).guest).toBeUndefined()
  expect(paired([GUEST_FEATURE]).guest).toBe('full')
  const folder = paired([GUEST_FEATURE, GUEST_FOLDER_FEATURE])
  expect(folder.guest).toBe('folder')
  const patch = (features: string[]) => ({
    ...folder,
    ...welcomePatch(folder, welcome(features), null, 2),
  })
  expect(patch([GUEST_FEATURE, GUEST_WATCH_FEATURE]).guest).toBe('watch')
  expect(patch([]).guest).toBeUndefined()
})

it('takes the VM the computer holds a guest to for a draft that names none', async () => {
  const own = `cage-${'3'.repeat(24)}`
  const asked: unknown[] = []
  const request = (method: string, params: unknown): Promise<unknown> => {
    asked.push([method, (params as { options?: Record<string, unknown> }).options?.[environmentId]])
    const { options } = params as { options: Record<string, unknown> }
    const config = [
      { id: environmentId, value: own, choices: [{ value: own, name: 'VM' }] },
      { id: 'model', value: options.model },
      { id: 'effort', value: options.effort },
    ]
    return Promise.resolve({ id: 's', agentId: ISOLATION_AGENT_ID, prepared: { config } })
  }
  const draft = isolationDraft({ request }, { projectPath: 'C:\\work' })
  await draft.refresh()
  expect(draft.read()).toMatchObject({ busy: false, summary: { id: 's' } })
  expect(draft.read().error).toBeUndefined()
  // The next change names the VM it was given.
  await draft.select('model', 'opus')
  expect(asked).toEqual([
    ['sessions.prepare', 'cage-default'],
    ['sessions.prepare', own],
  ])
})

describe('a phone on the review demo computer', () => {
  it('sends messages and starts sessions as that computer takes them', async () => {
    const sent: [string, unknown][] = []
    const link = {
      state: { kind: 'connecting' },
      onState: () => () => {},
      request: async (method: string, params: unknown) => {
        sent.push([method, params])
        return {}
      },
    } as unknown as Pick<HostLink, 'request' | 'onState' | 'state'>
    const text = [{ type: 'text' as const, text: 'Fix the date bug' }]
    await queueOnce(link, { sessionId: 's', content: text })
    await requestOnce(link, 'sessions.create', {
      agentId: 'fake-agent',
      projectPath: '/demo',
      prompt: text,
    })
    expect(sent.map(([method]) => method)).toEqual(['sessions.queue', 'sessions.create'])
    for (const [method, params] of sent) expect(demoAllows(method, params, '/demo')).toBe(true)
  })

  it('offers what that computer takes alone', () => {
    const { guest } = pairedHost({
      id: 'h',
      hostKey: 'k',
      welcome: {
        host: { name: 'Kite Demo', platform: 'linux', version: '1' },
        device: { id: 'd', name: 'iPhone' },
        features: [DEMO_FEATURE],
        addresses: [],
      } as unknown as Welcome,
      addresses: [],
      now: 0,
    })
    expect(guest).toBe('demo')
    expect(answersHere(allow, 'demo', undefined)).toBe(true)
    expect(answersHere(entry('settings_change'), 'demo', undefined)).toBe(false)
    expect(readsFiles('demo', undefined)).toBe(true)
  })
})
