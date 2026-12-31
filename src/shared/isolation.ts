export const ISOLATION_OWNER = 'pca9e00000001'
export const ISOLATION_AGENT_ID = `plugin~${ISOLATION_OWNER}-isolated` as const

/** The mark an agent wears: an isolated chat's is Claude Code, in a VM. */
export const markAgent = <T extends string>(agentId: T): T | 'claude-code' =>
  agentId === ISOLATION_AGENT_ID ? 'claude-code' : agentId

/** The option that says which VM and account a chat runs in. */
const ENVIRONMENT = 'cage-environment'

/** The VM of a chat, or the one last chosen, for another chat to start in; none without a choice. */
export function environmentOf(
  values: Readonly<Record<string, unknown>>,
): Record<string, string | boolean> {
  const choice = values[ENVIRONMENT]
  return typeof choice === 'string' && /^cage-[a-f0-9]{24}$/.test(choice)
    ? { [ENVIRONMENT]: choice }
    : {}
}

/**
 * Each VM lists its own models. A hidden session has no VM, so its presets must never
 * replace the list of a chat.
 */
export const vmListsModels = ({ agentId }: { agentId: string }) => agentId === ISOLATION_AGENT_ID

export function isolationSummary(
  agentId: string,
  config: readonly import('./thread').ConfigOption[] | undefined,
  saved?: Record<string, unknown>,
) {
  if (agentId !== ISOLATION_AGENT_ID) return
  const key = 'cage-environment'
  const choice = config?.find((o) => o.id === key)?.value ?? saved?.[key]
  return typeof choice === 'string' && /^cage-[a-f0-9]{24}$/.test(choice)
    ? { isolationChoice: choice }
    : undefined
}

export function isolationDesktop(platform: string, arch: string) {
  return (
    (platform === 'win32' && arch === 'x64') ||
    (platform === 'darwin' && (arch === 'arm64' || arch === 'x64'))
  )
}

export function supportsDedicatedVM(engine: IsolationRuntime['macEngine']) {
  return engine !== 'standard'
}

export interface IsolationPlan {
  key: string
  name: string
  notice?: 'offline' | 'manual' | 'unavailable' | 'cached'
  limits: import('./agent-host').PlanLimit[]
}

export function isolationNotice(notice: IsolationPlan['notice']): string | undefined {
  switch (notice) {
    case 'offline':
      return '请打开并解锁虚拟机后刷新'
    case 'manual':
      return '请在隔离工作台刷新账号额度'
    case 'unavailable':
      return '暂未读到额度，请检查虚拟机网络和账号登录状态'
    case 'cached':
      return '上次读取'
  }
}

/** A changed picker value takes precedence over a previous agent's cached plan. */
export function isolationSelection(
  session:
    Pick<import('./thread').SessionView, 'agentId' | 'config' | 'isolationPlan'> | null | undefined,
): IsolationPlan | string | undefined {
  if (session?.agentId !== ISOLATION_AGENT_ID) return undefined
  const key = session.config.find((c) => c.id === 'cage-environment')?.value
  if (typeof key !== 'string' || !/^cage-[a-f0-9]{24}$/.test(key)) return undefined
  return session.isolationPlan?.key === key ? session.isolationPlan : key
}

/** Look up only the selected VM. A plan from another VM is never a fallback. */
export function isolationPlanFor(
  plans: readonly IsolationPlan[] | undefined,
  selection: IsolationPlan | string | undefined,
): IsolationPlan | undefined {
  if (!selection) return undefined
  if (typeof selection === 'string') return plans?.find((p) => p.key === selection)
  const fresh = plans?.find((p) => p.key === selection.key)
  if (!fresh || fresh === selection) return selection
  const newest = (plan: IsolationPlan) => Math.max(0, ...plan.limits.map((l) => l.observedAt))
  return newest(fresh) >= newest(selection) ? fresh : selection
}

export interface Installation {
  phase: 'image' | 'packages' | 'tools' | 'services'
  mode: 'active' | 'paused' | 'failed'
  verifying: boolean
  received?: number
  total?: number
  speed?: number
}
export interface IsolationAccount {
  number: number
  enabled: boolean
  token: string
}

/** A public summary. Credentials, the launch fragment and config paths stay off IPC. */
export type ClipboardMode = 'ask' | 'allow' | 'deny'
export interface IsolationSpace {
  clipboard?: { mode: ClipboardMode; token: string }
  id: string
  name: string
  opened: boolean
  installation?: Installation
  accounts?: IsolationAccount[]
  shared?: boolean
  state:
    | 'offline'
    | 'setup'
    | 'locked'
    | 'stopped'
    | 'running'
    | 'ready'
    | 'blocked'
    | 'invalid'
    | 'external'
    | 'diskMissing'
}

export type IsolationAction =
  | { action: 'activation'; source: 'enable' | 'download' | 'file' | 'disable'; confirmed: true }
  | { action: 'list'; checkAlerts?: true }
  | { action: 'engineAlerts'; enabled: boolean }
  | { action: 'clipboard'; id: string; mode: ClipboardMode; token: string }
  | { action: 'power'; id: string }
  | { action: 'remove'; id: string }
  | { action: 'importVM'; password: string }
  | { action: 'exportVM'; id: string; password: string }
  | { action: 'recovery' | 'network' | 'storage' | 'reset'; id: string }
  | { action: 'chatAccess'; id: string; token: string; allow: boolean; confirmed: true }
  | { action: 'checkEngine' }
  | { action: 'rollbackEngine' }
  | { action: 'link'; confirmed?: true }
  | { action: 'unlink'; confirmed?: true }
  | { action: 'create'; name: string; shared?: true }
  | { action: 'open' | 'stop' | 'browser' | 'terminal' | 'project' | 'settings'; id: string }

export interface IsolationBounds {
  x: number
  y: number
  width: number
  height: number
}
export type IsolationRequest =
  | { action: 'browserMode'; session: string; key?: string }
  | { action: 'browserHost'; session: string; confirmed: true }
  | { action: 'browserGuest'; session: string; key: string; id: string; confirmed: true }
  | (IsolationAction & { key?: string })
  | { action: 'layout'; id: string; key: string; rect: IsolationBounds | null }
  | { action: 'closeView'; id: string; key: string }

export interface IsolationResult {
  macBuiltin?: boolean
  macNative?: boolean
  activation?: 'available' | 'download' | 'mac'
  macEngine?: 'standard' | 'direct'
  installing?: { phase: 'download' | 'verify' | 'extract'; current: number; total: number }
  browserMode?: 'host' | 'guest' | 'paused'
  spaces: IsolationSpace[]
  engine?: {
    active: number
    next?: number
    rejected: boolean
    alerts: boolean
    checking: boolean
    available?: number
    failed: boolean
    /** The engine being downloaded; all of it here, it is being checked. */
    download?: { version: number; current: number; total: number }
  }
  /** A whole VM is going into or out of a package. */
  transferring?: 'importVM' | 'exportVM'
  update?: 'saved' | 'current' | 'cancelled'
  current?: string
  settingsPending?: boolean
  vmTransfer?: 'imported' | 'exported'
  error?:
    | 'unavailable'
    | 'invalid'
    | 'duplicate'
    | 'failed'
    | 'busy'
    | 'stopFailed'
    | 'badVM'
    | 'vmSource'
    | 'vmSpace'
    | 'vmDestination'
    | 'transfer'
    | 'chooseTransfer'
    | 'stopFirst'
    | 'trashFailed'
    | 'legacyMissing'
    | 'legacyBusy'
    | 'stale'
    | 'notReady'
    | 'setupFirst'
    | 'release'
    | 'socketPath'
    | 'install'
}

export interface IsolationRuntime {
  data?: string
  macEngine?: 'standard' | 'direct'
  adapter: string
  engineDigest?: string
  helper?: string
  helperDigest?: string
  bundle: string
  root: string
}
