import { expect, test, vi } from 'vitest'
import { editor } from './isolation-editor'
import { controls } from './isolation-controls'
import { canApply, escalates, panelDraft, type PanelState } from './isolation-panel'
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
test('paired devices and guests may manage VM access, an extension never', () => {
  expect(forbiddenToDevices('sessions.isolationAccess', {})).toBe(false)
  expect(guestRefusesMethod('sessions.isolationAccess')).toBe(false)
  expect(HOST_METHODS_CLOSED.trust).toContain('sessions.isolationAccess')
  expect(forbiddenToDevices('sessions.isolationConnect', {})).toBe(false)
  expect(guestRefusesMethod('sessions.isolationConnect')).toBe(false)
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
  expect(full.flags).toBe(29)
  expect(automatic.flags).toBe(28)
  expect(controls(state, automatic).reviews[2].next.autoReview).toBeUndefined()
  // Closing this computer off is not a decision about tools inside the VM.
  expect(controls(state, automatic).modes[0]!.next).toEqual({
    ...panelDraft(state),
    autoReview: true,
  })
  expect(controls(state, automatic).revoke).toEqual(panelDraft(state))
})
test('without Kite tools limited access is unavailable instead of doing nothing', () => {
  const offline = { ...state, connected: false }
  const view = controls(offline, panelDraft(offline))
  expect(view.modes.map((m) => !!m.disabled)).toEqual([false, true, false])
  expect(view.offline).toBeTruthy()
  expect(view.modes[2]!.next.flags).toBe(5)
})
test('only allowing more asks for a second look, and nothing changed cannot be saved', async () => {
  const held = { ...state, flags: 29, all: true, remember: true }
  const request = vi.fn(async () => held)
  const saved = vi.fn()
  const ui = editor(request, saved)
  await ui.open()
  expect(canApply(held, panelDraft(held))).toBe(false)
  await ui.submit()
  expect(request).toHaveBeenCalledTimes(1)
  const less = controls(held, panelDraft(held)).modes[1]!.next
  expect(escalates(held, less)).toBe(false)
  expect(controls(held, less).review.removed).toEqual([
    '虚拟机内自动允许',
    '运行 Windows 命令并读写文件',
    '全部本机软件',
  ])
  ui.change(less)
  await ui.submit()
  expect(request).toHaveBeenLastCalledWith(less)
  expect(saved).toHaveBeenCalledOnce()
  expect(ui.read().open).toBe(false)
  const session = { ...held, remember: false }
  expect(escalates(session, { ...panelDraft(session), remember: true })).toBe(true)
  expect(escalates(held, { ...less, all: false, apps: ['prog'] })).toBe(false)
})
test('an unreadable remembered grant opens as nothing allowed and saves to clear it', () => {
  const damaged = { ...state, damaged: true as const }
  const view = controls(damaged, panelDraft(damaged))
  expect(view.damaged).toBeTruthy()
  expect(view.granted).toBe(true)
  expect(canApply(damaged, view.revoke)).toBe(true)
  expect(view.needsReview).toBe(false)
})
test('only full access also stops asking inside the VM and for the selected SSH target', () => {
  const selected = { ...panelDraft(state), target: '0', login: 'alice', autoReview: true as const }
  const full = controls(state, selected).modes[2].next
  expect(full).toMatchObject({ flags: 31, target: '0' })
  expect(escalates(state, full)).toBe(true)
  expect(full.autoReview).toBeUndefined()
  const limited = controls(state, selected).modes[1].next
  expect(limited).toMatchObject({ flags: 8, autoReview: true, all: false })
  expect(controls(state, { ...limited, flags: 10 }).modes[2].next.flags).toBe(31)
  expect(controls(state, full).modes[1].next.flags).toBe(8)
  expect(controls(state, full).reviews[0].next.flags).toBe(30)
  expect(controls(state, panelDraft(state)).modes[2].next.flags).toBe(29)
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
  ui.change({ ...panelDraft(state), flags: 1 })
  await ui.submit()
  await ui.submit()
  expect(request).toHaveBeenCalledTimes(3)
  expect(ui.read().error).toBeTruthy()
})
test('only a stopped, unavailable or locked selected VM is one to wake', () => {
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
    expect(vmReading(config, key).wake).toBe(['offline', 'stopped', 'locked'].includes(status))
    expect(vmReading(config, 'cage-default').wake).toBe(false)
  }
})
test('review does not grant, and a second device may revoke using the same UI', async () => {
  const request = vi.fn(async () => state)
  const ui = editor(request)
  await ui.open()
  const full = controls(state, panelDraft(state)).modes[2].next
  expect(full.flags).toBe(29)
  ui.change({ ...full, remember: true })
  await ui.submit()
  expect(ui.read().confirm).toBe(true)
  expect(request).toHaveBeenCalledTimes(1)
  ui.back()
  await ui.submit()
  await ui.submit()
  expect(request).toHaveBeenLastCalledWith({ ...full, remember: true })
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
  const apps = controls(state, panelDraft(state)).apps.next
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
  expect(controls(state, { ...ssh, flags: 31 }).revoke).toEqual(panelDraft(state))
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
  ui.change({ ...panelDraft(state), flags: 1 })
  await ui.submit()
  await ui.submit()
  expect(ui.read().error).toBe('offline')
  expect(ui.read().data).toBeUndefined()
})

test('new chat follows a starting VM or a confirmed choice with missing status', () => {
  const key = 'cage-' + 'a'.repeat(24)
  const vm = {
    id: 'cage-environment',
    value: key,
    category: 'model_config' as const,
    type: 'select' as const,
    name: 'VM',
  }
  expect(vmReading([vm], key).follow).toBe(true)
  expect(vmReading([{ ...vm, description: 'kite-vm:starting' }], key).follow).toBe(true)
  expect(vmReading([{ ...vm, description: 'kite-vm:locked' }], key).follow).toBe(true)
  expect(vmReading([{ ...vm, description: 'kite-vm:network' }], key).follow).toBe(false)
  expect(vmReading([vm], 'cage-' + 'b'.repeat(24)).follow).toBe(false)
})

test('leaving full access does not keep what only full access turned on', () => {
  const selected = { ...state, target: '0' }
  const pick = (from: PanelState, ...presses: number[]) =>
    presses.reduce((draft, i) => controls(from, draft).modes[i]!.next, panelDraft(from)).flags
  expect(pick(selected, 2)).toBe(31)
  expect(pick(selected, 2, 0)).toBe(0)
  expect(pick(selected, 2, 1) & 3).toBe(0)
  // The owner's own choice for the VM and the server stays.
  expect(pick({ ...selected, flags: 3 }, 2, 0)).toBe(3)
  expect(pick({ ...selected, flags: 31, all: true }, 0)).toBe(0)
})
