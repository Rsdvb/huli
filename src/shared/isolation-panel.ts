// Owner-only request. No grants or tickets go through ordinary Agent options or prompts.
export interface PanelChange {
  autoReview?: true
  revision: string
  flags: number
  all: boolean
  apps: string[]
  target: string
  remember: boolean
  login?: string
}
export type PanelList = 'programs' | 'targets'
export type InventoryRequest = 'summary' | { section: PanelList; revision: string }
export interface PanelRequest {
  sessionId: string
  choice: string
  inventory?: InventoryRequest
  change?: PanelChange
}
export interface PanelRow {
  id: string
  name: string
  guest?: boolean
}
export interface PanelState extends PanelChange {
  pendingLists?: PanelList[]
  legacy?: true
  collection?: boolean
  account: string
  project: string
  host: string
  connected: boolean
  programs: PanelRow[]
  targets: PanelRow[]
  savedTarget: boolean
  /** The remembered grant could not be read. Saving replaces or clears it. */
  damaged?: true
}
export interface PanelMethod {
  params: PanelRequest
  result: PanelState
}
export type ConnectRequest = Pick<PanelRequest, 'sessionId' | 'choice'>
export interface ConnectMethod {
  params: ConnectRequest
  result: import('./thread').ConfigOption[]
}

export function isPanelRequest(raw: unknown): raw is PanelRequest {
  if (
    !raw ||
    typeof raw !== 'object' ||
    Array.isArray(raw) ||
    Object.keys(raw).some((k) => !['choice', 'sessionId', 'change', 'inventory'].includes(k))
  )
    return false
  const { sessionId, choice, change: c, inventory } = raw as PanelRequest
  if (
    typeof sessionId !== 'string' ||
    !sessionId ||
    typeof choice !== 'string' ||
    !/^cage-[a-f0-9]{24}$/.test(choice)
  )
    return false
  if (inventory !== undefined)
    return (
      c === undefined &&
      (inventory === 'summary' ||
        (!!inventory &&
          typeof inventory === 'object' &&
          !Array.isArray(inventory) &&
          Object.keys(inventory).every((k) => k === 'section' || k === 'revision') &&
          (inventory.section === 'programs' || inventory.section === 'targets') &&
          typeof inventory.revision === 'string' &&
          /^[a-f0-9-]{36}$/.test(inventory.revision)))
    )
  return (
    c === undefined ||
    (!!c &&
      typeof c === 'object' &&
      !Array.isArray(c) &&
      Object.keys(c).every((k) =>
        ['revision', 'flags', 'apps', 'all', 'remember', 'target', 'login', 'autoReview'].includes(
          k,
        ),
      ) &&
      typeof c.revision === 'string' &&
      /^[a-f0-9-]{36}$/.test(c.revision) &&
      Number.isInteger(c.flags) &&
      c.flags >= 0 &&
      c.flags <= 31 &&
      (c.autoReview === undefined || (c.autoReview === true && !(c.flags & 1))) &&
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
  return {
    revision,
    flags,
    all,
    apps,
    target,
    remember,
    ...(s.autoReview ? { autoReview: true } : {}),
  }
}
// Commands (4), the host browser (8) and host apps (16). Full access also stops asking inside the
// VM (1) and for the selected SSH target (2), which guard nothing by then. The other presets keep
// what was chosen for those two, which full access itself was not.
const HOST_BITS = 28
export type HostMode = 'strict' | 'smart' | 'full'
export function hostMode(c: Pick<PanelChange, 'flags'>): HostMode {
  return c.flags & 4 ? 'full' : c.flags & HOST_BITS ? 'smart' : 'strict'
}
export function presetChange(s: PanelState, c: PanelChange, preset: HostMode): PanelChange {
  const own = s.flags & 4 ? 0 : s.flags & (c.target === s.target ? 3 : 1)
  const kept = c.flags & 4 && preset !== 'full' ? own : c.flags & ~HOST_BITS
  if (preset === 'strict')
    return { ...c, flags: kept, all: false, apps: [], remember: !!kept && c.remember }
  const full = preset === 'full'
  const scoped = !full && s.connected && !c.all && !!(c.flags & 16)
  const flags =
    kept |
    (full ? 5 | (c.target ? 2 : 0) : 0) |
    (s.connected ? 8 : 0) |
    ((full && s.connected) || scoped ? 16 : 0)
  return {
    ...c,
    ...(full ? { autoReview: undefined } : {}),
    flags,
    apps: scoped ? c.apps : [],
    all: full && s.connected,
    remember: !!flags && c.remember,
  }
}
/** Nothing granted, remembered or selected. */
export function revokeAll(s: PanelState): PanelChange {
  return { revision: s.revision, flags: 0, all: false, apps: [], target: '', remember: false }
}
export function changed(s: PanelState, c: PanelChange) {
  return (
    !!s.damaged ||
    s.flags !== c.flags ||
    s.all !== c.all ||
    s.target !== c.target ||
    s.remember !== c.remember ||
    !!s.autoReview !== !!c.autoReview ||
    s.apps.length !== c.apps.length ||
    c.apps.some((id) => !s.apps.includes(id))
  )
}
/** Whether a draft allows more, or for longer, than what holds now. Only that needs a second look. */
export function escalates(s: PanelState, c: PanelChange) {
  return (
    !!(c.flags & ~s.flags) ||
    (c.all && !s.all) ||
    (!c.all && !s.all && c.apps.some((id) => !s.apps.includes(id))) ||
    (!!(c.flags & 2) && c.target !== s.target) ||
    (!!c.autoReview && !s.autoReview && !(s.flags & 1)) ||
    (c.remember && !s.remember)
  )
}
export function toggleGrant(c: PanelChange, bit: number): PanelChange {
  const flags = c.flags ^ bit
  return {
    ...c,
    flags,
    ...(bit === 1 ? { autoReview: undefined } : {}),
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
  return panelIssue(s, c) === null && changed(s, c)
}
export const panelBits = [1, 8, 16, 4, 2] as const
