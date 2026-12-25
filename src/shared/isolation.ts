export const ISOLATION_OWNER = 'pca9e00000001'
export const ISOLATION_AGENT_ID = `plugin~${ISOLATION_OWNER}-isolated` as const

/** A public summary. Credentials, the launch fragment and config paths stay off IPC. */
export interface IsolationSpace {
  id: string
  name: string
  opened: boolean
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
}

export type IsolationAction =
  | { action: 'list' }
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
  | (IsolationAction & { key?: string })
  | { action: 'layout'; id: string; key: string; rect: IsolationBounds | null }
  | { action: 'closeView'; id: string; key: string }

export interface IsolationResult {
  spaces: IsolationSpace[]
  engine?: { active: number; next?: number; rejected: boolean }
  update?: 'saved' | 'current' | 'cancelled'
  current?: string
  error?:
    | 'unavailable'
    | 'invalid'
    | 'duplicate'
    | 'failed'
    | 'busy'
    | 'stopFailed'
    | 'legacyMissing'
    | 'legacyBusy'
    | 'stale'
    | 'notReady'
    | 'release'
}

export interface IsolationRuntime {
  adapter: string
  engineDigest?: string
  bundle: string
  root: string
}
