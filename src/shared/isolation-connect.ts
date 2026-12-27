import type { SessionSummary } from './agent-host'
import { ISOLATION_AGENT_ID } from './isolation'
import type { ConfigOption } from './thread'

export function vmReading(
  config: readonly ConfigOption[] | null | undefined,
  choice: unknown,
  zh = true,
) {
  const tr = (a: string, b: string) => (zh ? a : b)
  const row = config?.find((o) => o.id === 'cage-environment')
  const selected = typeof choice === 'string' && /^cage-[a-f0-9]{24}$/.test(choice)
  const state =
    selected && row?.value === choice && row.description?.startsWith('kite-vm:')
      ? row.description.slice(8)
      : ''
  const wake = state === 'offline' || state === 'stopped'
  const live = state === 'ready'
  // On a cold start the confirmed choice can arrive before the first status.
  const follow = selected && row?.value === choice && (wake || state === 'starting' || !state)
  const notes: Record<string, string> = {
    locked: tr('请在隔离环境中解锁账号', 'Unlock the account in Cage'),
    storage: tr('请在隔离环境中检查虚拟机存储目录', 'Check the VM storage folder in Cage'),
    share: tr('请检查虚拟机当前共享的项目', 'Check the VM’s shared project'),
    starting: tr('虚拟机正在启动，等待就绪', 'Waiting for VM startup'),
    busy: tr('虚拟机忙，请稍后重试', 'VM busy, retry shortly'),
    setup: tr('请先在隔离环境中完成初始化或更新', 'Finish setup or updates in Cage first'),
    network: tr('请检查隔离环境的网络验证', 'Check network verification in Cage'),
    failed: tr('启动失败，请检查隔离环境', 'Could not start the VM'),
    stopped: tr('虚拟机已关机', 'VM stopped'),
    offline: tr('隔离服务未连接', 'Cage disconnected'),
    changed: tr('环境有变，请重新选择', 'Select the VM again'),
    models: tr('请检查所选虚拟机的账号登录状态', 'Check the account sign-in in the selected VM'),
  }
  const preset = config
    ?.find((o) => o.category === 'model')
    ?.choices?.some((o) => o.name.includes('预设'))
  const source = preset
    ? tr('使用预设模型', 'Using presets')
    : tr('显示上次读到的模型', 'Showing the last known models')
  const message = !selected
    ? tr('选择虚拟机后可设置权限', 'Select a VM to set permissions')
    : live
      ? tr('模型与思考档位来自虚拟机', 'Options from the VM')
      : [notes[state], source].filter(Boolean).join(' · ')
  return { wake, live, message, follow }
}
export function isolationSessions<
  T extends Pick<SessionSummary, 'agentId' | 'isolationChoice' | 'updatedAt' | 'guest'> & {
    archivedAt?: number | null
  },
>(list: readonly T[]) {
  return list
    .filter(
      (s) => s.agentId === ISOLATION_AGENT_ID && !s.archivedAt && !s.guest && s.isolationChoice,
    )
    .sort((a, b) => b.updatedAt - a.updatedAt)
}
