export const ISOLATION_OWNER = 'pca9e00000001'
export const ISOLATION_AGENT_ID = `plugin~${ISOLATION_OWNER}-isolated` as const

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
export interface IsolationSpace {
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
  activation?: 'available' | 'download'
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
  }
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
    | 'install'
}

export interface IsolationRuntime {
  adapter: string
  engineDigest?: string
  helper?: string
  helperDigest?: string
  bundle: string
  root: string
}
