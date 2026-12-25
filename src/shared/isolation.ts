export const ISOLATION_OWNER = 'pca9e00000001'
export const ISOLATION_AGENT_ID = `plugin~${ISOLATION_OWNER}-isolated` as const

/** A public summary. Credentials, the launch fragment and config paths stay off IPC. */
export interface IsolationSpace {
  id: string
  name: string
  opened: boolean
  shared?: boolean
  state: 'offline' | 'setup' | 'locked' | 'stopped' | 'running' | 'ready' | 'blocked' | 'invalid'
}

export type IsolationRequest =
  | { action: 'list' }
  | { action: 'create'; name: string; shared?: true }
  | { action: 'open' | 'stop' | 'browser' | 'terminal' | 'project' | 'settings'; id: string }

export interface IsolationResult {
  spaces: IsolationSpace[]
  error?: 'unavailable' | 'invalid' | 'duplicate' | 'failed' | 'busy' | 'stopFailed'
}

export interface IsolationRuntime {
  adapter: string
  bundle: string
  root: string
}
