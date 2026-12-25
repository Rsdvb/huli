import path from 'node:path'
import { ISOLATION_AGENT_ID, ISOLATION_OWNER, type IsolationRuntime } from '@shared/isolation'
import type { AgentManager } from '../agents'

// The runtime is supplied through the main process channel only. No renderer
// request gets to choose the executable or its environment.
export async function setIsolationRuntime(agents: AgentManager, runtime: IsolationRuntime | null) {
  if (!runtime) return agents.removePluginAgent(ISOLATION_AGENT_ID)
  const { adapter, bundle, root, engineDigest } = runtime
  await agents.addPluginAgent(ISOLATION_AGENT_ID, {
    id: 'plugin',
    name: 'Claude · 纸鸢隔离',
    registryId: '',
    plugin: { id: ISOLATION_OWNER, name: 'Kite', icon: null },
    launch: { kind: 'node-script', script: adapter },
    launchEnv: {
      KITE_ISOLATION_ENGINE: path.join(bundle, 'cage.exe'),
      KITE_ISOLATION_PIN: engineDigest ?? '',
      KITE_ISOLATION_ROOT: root,
      KITE_ISOLATION_HELPER: runtime.helper ?? '',
      KITE_ISOLATION_HELPER_PIN: runtime.helperDigest ?? '',
    },
    install: { hint: 'detect.hint.pluginAgent', url: '' },
  })
}
