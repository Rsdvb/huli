import { expect, test, vi } from 'vitest'
import { editor } from './isolation-editor'
import { controls } from './isolation-controls'
import { canApply, panelDraft, type PanelState } from './isolation-panel'
import { guestRefusesMethod } from './remote/guest'
import { forbiddenToDevices } from './remote/allow-list'
import { HOST_METHODS_CLOSED } from './plugin-exposure'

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
