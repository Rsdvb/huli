import path from 'node:path'
import { ISOLATION_AGENT_ID, ISOLATION_OWNER, type IsolationRuntime } from '@shared/isolation'
import type { AgentManager } from '../agents'

// The runtime is supplied through the main process channel only. No renderer
// request gets to choose the executable or its environment.
export async function setIsolationRuntime(agents: AgentManager, runtime: IsolationRuntime | null) {
  if (!runtime) return agents.removePluginAgent(ISOLATION_AGENT_ID)
  const { adapter, bundle, root, engineDigest, macEngine } = runtime
  if (macEngine && !/^[a-f0-9]{64}$/.test(engineDigest ?? '')) throw Error('Invalid Cage engine')
  await agents.addPluginAgent(ISOLATION_AGENT_ID, {
    id: 'plugin',
    name: '纸鸢虚拟机',
    readsContext: true,
    registryId: '',
    plugin: { id: ISOLATION_OWNER, name: 'Kite', icon: null },
    launch: { kind: 'node-script', script: adapter },
    launchEnv: {
      KITE_ISOLATION_ENGINE: path.join(bundle, macEngine ? 'cage' : 'cage.exe'),
      KITE_ISOLATION_PIN: engineDigest ?? '',
      KITE_ISOLATION_MAC: macEngine ?? '',
      KITE_ISOLATION_DATA: runtime.data ?? '',
      KITE_ISOLATION_ROOT: root,
      KITE_ISOLATION_HELPER: runtime.helper ?? '',
      KITE_ISOLATION_HELPER_PIN: runtime.helperDigest ?? '',
    },
    install: { hint: 'detect.hint.pluginAgent', url: '' },
  })
}
