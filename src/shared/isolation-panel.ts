// Owner-only request. No grants or tickets go through ordinary Agent options or prompts.
export interface PanelChange {
  revision: string
  flags: number
  all: boolean
  apps: string[]
  target: string
  remember: boolean
  login?: string
}
export interface PanelRequest {
  sessionId: string
  choice: string
  change?: PanelChange
}
export interface PanelRow {
  id: string
  name: string
  guest?: boolean
}
export interface PanelState extends PanelChange {
  account: string
  project: string
  host: string
  connected: boolean
  programs: PanelRow[]
  targets: PanelRow[]
  savedTarget: boolean
}
export interface PanelMethod {
  params: PanelRequest
  result: PanelState
}

export function isPanelRequest(raw: unknown): raw is PanelRequest {
  if (
    !raw ||
    typeof raw !== 'object' ||
    Array.isArray(raw) ||
    Object.keys(raw).some((k) => !['choice', 'sessionId', 'change'].includes(k))
  )
    return false
  const { sessionId, choice, change: c } = raw as PanelRequest
  if (
    typeof sessionId !== 'string' ||
    !sessionId ||
    typeof choice !== 'string' ||
    !/^cage-[a-f0-9]{24}$/.test(choice)
  )
    return false
  return (
    c === undefined ||
    (!!c &&
      typeof c === 'object' &&
      !Array.isArray(c) &&
      Object.keys(c).every((k) =>
        ['revision', 'flags', 'apps', 'all', 'remember', 'target', 'login'].includes(k),
      ) &&
      typeof c.revision === 'string' &&
      /^[a-f0-9-]{36}$/.test(c.revision) &&
      Number.isInteger(c.flags) &&
      c.flags >= 0 &&
      c.flags <= 31 &&
      (!c.remember || !!c.flags) &&
      typeof c.remember === 'boolean' &&
      typeof c.all === 'boolean' &&
      Array.isArray(c.apps) &&
      c.apps.length <= 16 &&
      c.apps.every((id) => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id)) &&
      typeof c.target === 'string' &&
      /^(?:current|[0-9]{1,4})?$/.test(c.target) &&
      (!(c.flags & 2) || !!c.target) &&
      (c.login === undefined || (typeof c.login === 'string' && /^[\w.-]{1,40}$/.test(c.login))))
  )
}
export function panelDraft(s: PanelState): PanelChange {
  const { revision, flags, all, apps, target, remember } = s
  return { revision, flags, all, apps, target, remember }
}
export function presetChange(
  s: PanelState,
  c: PanelChange,
  preset: 'strict' | 'smart' | 'full',
): PanelChange {
  if (preset === 'strict')
    return { revision: s.revision, flags: 0, all: false, apps: [], target: '', remember: false }
  const full = preset === 'full'
  const flags =
    1 |
    (full ? 4 : 0) |
    (s.connected ? 8 : 0) |
    (s.connected && full ? 16 : 0) |
    (full && c.target ? 2 : 0)
  return { ...c, flags, apps: [], all: !!(flags & 16) }
}
export function toggleGrant(c: PanelChange, bit: number): PanelChange {
  const flags = c.flags ^ bit
  return {
    ...c,
    flags,
    ...(bit === 16 ? { apps: [], all: false } : {}),
    remember: !!flags && c.remember,
  }
}
export function targetChange(c: PanelChange, target: string): PanelChange {
  if (target === c.target) return c
  return {
    ...c,
    target,
    login: undefined,
    flags: c.flags & ~2,
    remember: !!(c.flags & ~2) && c.remember,
  }
}
export function toggleProgram(c: PanelChange, id: string): PanelChange {
  const apps = c.apps.includes(id) ? c.apps.filter((x) => x !== id) : [...c.apps, id]
  return apps.length > 16 ? c : { ...c, apps }
}
export function panelIssue(s: PanelState, c: PanelChange) {
  if (c.remember && !c.flags) return 'remember'
  if (c.flags & 24 && !s.connected) return 'connection'
  if (c.flags & 16 && !c.all && !c.apps.length) return 'app'
  const target = s.targets.find((t) => t.id === c.target)
  if ((c.target || c.flags & 2) && !target) return 'target'
  if (target?.guest && (!c.login || !/^[a-z_][\w.-]{0,31}$/.test(c.login))) return 'login'
  return null
}
export function canApply(s: PanelState, c: PanelChange) {
  return panelIssue(s, c) === null
}
export const panelBits = [1, 8, 16, 4, 2] as const
