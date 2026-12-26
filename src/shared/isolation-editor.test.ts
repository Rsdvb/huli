import { expect, test, vi } from 'vitest'
import { editor } from './isolation-editor'
import { controls } from './isolation-controls'
import { canApply, panelDraft, type PanelState } from './isolation-panel'
import { guestRefusesMethod } from './remote/guest'
import { forbiddenToDevices } from './remote/allow-list'
import { HOST_METHODS_CLOSED } from './plugin-exposure'
import { vmReading, isolationSessions } from './isolation-connect'
import { isolationSummary, ISOLATION_AGENT_ID } from './isolation'

const state: PanelState = {
  revision: 'rev',
  account: 'guest',
  project: 'work',
  host: 'Windows',
  flags: 0,
  connected: true,
  apps: [],
  target: '',
  all: false,
  remember: false,
  targets: [{ id: '0', name: 'Tail', guest: true }],
  programs: [{ id: 'prog', name: 'Editor' }],
  savedTarget: false,
}
test('paired device access is an owner decision, never an extension tool', () => {
  expect(forbiddenToDevices('sessions.isolationAccess', {})).toBe(false)
  expect(guestRefusesMethod('sessions.isolationAccess')).toBe(true)
  expect(HOST_METHODS_CLOSED.trust).toContain('sessions.isolationAccess')
  expect(forbiddenToDevices('sessions.isolationConnect', {})).toBe(false)
  expect(guestRefusesMethod('sessions.isolationConnect')).toBe(true)
  expect(HOST_METHODS_CLOSED.trust).toContain('sessions.isolationConnect')
})
test('settings show only owner sessions with a selected VM, even after a restart', () => {
  const choice = 'cage-' + 'b'.repeat(24)
  const saved = { 'cage-environment': choice }
  const info = isolationSummary(ISOLATION_AGENT_ID, undefined, saved)
  expect(info?.isolationChoice).toBe(choice)
  expect(isolationSummary('codex', undefined, saved)).toBeUndefined()
  expect(
    isolationSummary(
      ISOLATION_AGENT_ID,
      [
        {
          id: 'cage-environment',
          name: 'VM',
          value: 'cage-default',
          category: 'model_config',
          type: 'select',
        },
      ],
      saved,
    ),
  ).toBeUndefined()
  const s = { ...info, id: 'base', agentId: ISOLATION_AGENT_ID, updatedAt: 1 }
  const sessions = [
    s,
    { ...s, id: 'new', updatedAt: 2 },
    { ...s, archivedAt: 2 },
    { ...s, guest: { id: 'guest', name: 'Guest' } },
    { ...s, isolationChoice: undefined },
  ]
  expect(isolationSessions(sessions).map((s) => s.id)).toEqual(['new', 'base'])
})
test('VM tool review is separate from host access and requires a fresh decision', () => {
  const full = controls(state, panelDraft(state)).modes[2].next
  const automatic = controls(state, full).reviews[1].next
  expect(automatic.autoReview).toBe(true)
  expect(automatic.flags).toBe(28)
  expect(controls(state, automatic).reviews[2].next.autoReview).toBeUndefined()
  expect(controls(state, automatic).modes[0].next).toEqual(panelDraft(state))
  expect(controls({ ...state, connected: false }, panelDraft(state)).modes[2].next.flags).toBe(4)
})
test('host presets preserve the chosen VM review and never turn a selected SSH target into consent', () => {
  const selected = { ...panelDraft(state), target: '0', login: 'alice', autoReview: true as const }
  const full = controls(state, selected).modes[2].next
  expect(full).toMatchObject({ flags: 28, target: '0', autoReview: true })
  const limited = controls(state, full).modes[1].next
  expect(limited).toMatchObject({ flags: 8, autoReview: true, all: false })
  expect(controls(state, { ...limited, flags: 10 }).modes[2].next.flags).toBe(30)
  const explicit = controls(state, full).reviews[2].next
  expect(explicit.flags).toBe(29)
  expect(controls(state, explicit).modes[1].next.flags).toBe(9)
})
test('load lists only on demand, keeping edits and ignoring late replies', async () => {
  const lazy = {
    ...state,
    programs: [],
    targets: [],
    pendingLists: ['programs', 'targets'] as ('programs' | 'targets')[],
  }
  const request = vi
    .fn()
    .mockResolvedValueOnce(lazy)
    .mockResolvedValueOnce({ ...lazy, programs: state.programs, pendingLists: ['targets'] })
    .mockResolvedValueOnce(state)
  const ui = editor(request)
  await ui.open()
  expect(request).toHaveBeenCalledWith(undefined, 'summary')
  const draft = { ...panelDraft(state), flags: 8 }
  ui.change(draft)
  await Promise.all([ui.expand('programs'), ui.expand('programs')])
  expect(request).toHaveBeenCalledTimes(2)
  expect(request).toHaveBeenLastCalledWith(undefined, { section: 'programs', revision: 'rev' })
  expect(ui.read().data?.draft).toEqual(draft)
  expect(ui.read().data?.state.programs).toEqual(state.programs)
  const pending = ui.expand('targets')
  ui.close()
  await pending
  expect(ui.read().open).toBe(false)
})
test('older hosts can still read settings without retrying any write', async () => {
  const request = vi
    .fn()
    .mockRejectedValueOnce({ code: 'invalid_params', message: 'Invalid isolation settings' })
    .mockResolvedValueOnce(state)
    .mockRejectedValueOnce({ code: 'invalid_params', message: 'Invalid isolation settings' })
  const ui = editor(request)
  await ui.open()
  expect(ui.read().data?.state.account).toBe('guest')
  await ui.submit()
  await ui.submit()
  expect(request).toHaveBeenCalledTimes(3)
  expect(ui.read().error).toBeTruthy()
})
test('only a stopped or unavailable selected VM is eligible for automatic start', () => {
  const key = 'cage-' + 'a'.repeat(24)
  for (const status of ['offline', 'stopped', 'locked', 'share', 'network', 'busy', 'ready']) {
    const config = [
      {
        id: 'cage-environment',
        name: 'VM',
        type: 'select' as const,
        category: 'model_config' as const,
        value: key,
        description: 'kite-vm:' + status,
      },
    ]
    expect(vmReading(config, key).wake).toBe(['offline', 'stopped'].includes(status))
    expect(vmReading(config, 'cage-default').wake).toBe(false)
  }
})
test('review does not grant, and a second device may revoke using the same UI', async () => {
  const request = vi.fn(async () => state)
  const ui = editor(request)
  await ui.open()
  const full = controls(state, panelDraft(state)).modes[2].next
  expect(full.flags).toBe(28)
  ui.change({ ...full, remember: true })
  await ui.submit()
  expect(ui.read().confirm).toBe(true)
  expect(request).toHaveBeenCalledTimes(1)
  ui.back()
  ui.change(controls(state, full).modes[0].next)
  await ui.submit()
  await ui.submit()
  expect(request).toHaveBeenLastCalledWith(panelDraft(state))
  expect(ui.read().open).toBe(false)
})
test('structured host failures explain the cause and allow a clean retry', async () => {
  const request = vi
    .fn(async () => state)
    .mockRejectedValueOnce({ code: 'invalid_params', message: '请先选择虚拟机' })
    .mockRejectedValueOnce({ code: 'offline' })
  const ui = editor(request)
  await ui.open()
  expect(ui.read().error).toBe('请先选择虚拟机')
  await ui.open()
  expect(ui.read().error).toMatch(/重新读取/)
  await ui.open()
  expect(ui.read().error).toBeUndefined()
  expect(ui.read().data?.state).toEqual(state)
})
test('scoped app access requires a selection and guest SSH needs a login', () => {
  const apps = controls(state, panelDraft(state)).permissions[2].next
  expect(canApply(state, apps)).toBe(false)
  expect(controls(state, apps).blockedReason).toContain('软件')
  const selected = controls(state, apps).programs[1].next
  expect(canApply(state, selected)).toBe(true)
  const ssh = controls(state, selected).targets[1].next
  expect(canApply(state, ssh)).toBe(false)
  expect(controls(state, ssh).blockedReason).toContain('用户名')
  const configured = { ...ssh, login: 'alice', flags: ssh.flags | 2, remember: true }
  expect(controls(state, configured).targets[1].next).toEqual(configured)
  expect(controls(state, configured).blockedReason).toBe('')
  expect(controls(state, configured).targets[0].next.flags & 2).toBe(0)
  expect(canApply(state, { ...ssh, login: 'alice' })).toBe(true)
  expect(controls(state, { ...ssh, flags: 31 }).modes[0].next).toEqual(panelDraft(state))
})
test('closing a slow read ignores late data and a lost response forces a fresh read', async () => {
  const ui = editor(async (change) => {
    if (change) throw Error('offline')
    return state
  })
  const pending = ui.open()
  ui.close()
  await pending
  expect(ui.read().open).toBe(false)
  await ui.open()
  await ui.submit()
  await ui.submit()
  expect(ui.read().error).toBe('offline')
  expect(ui.read().data).toBeUndefined()
})
