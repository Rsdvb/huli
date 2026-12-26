import { ISOLATION_AGENT_ID } from '@shared/isolation'
import { hostErrorText } from './hostErrors'
import type { HostParams, SessionSummary } from '@shared/agent-host'
import type { HostLink } from '@shared/remote/link'

export const environmentId = 'cage-environment'
export const isVM = (value: unknown): value is string =>
  typeof value === 'string' && /^cage-[a-f0-9]{24}$/.test(value)
type Values = Record<string, string | boolean>
type Snapshot = { summary?: SessionSummary; busy: boolean; error?: string }
type Prepare = HostParams<'sessions.prepare'>

// One prepared session per draft. Serialize writes so a slow discovery cannot
// change the VM after a newer selection, even when its response is ignored.
export function isolationDraft(
  link: Pick<HostLink, 'request'>,
  base: Pick<Prepare, 'projectPath' | 'profileId' | 'parentId'>,
) {
  let epoch = 0
  let held: string | undefined
  let queue = Promise.resolve()
  let values: Values = { [environmentId]: 'cage-default', model: 'default', effort: 'auto' }
  let view: Snapshot = { busy: true }
  const listeners = new Set<() => void>()
  const show = (next: Snapshot) => {
    view = next
    listeners.forEach((fn) => fn())
  }
  function prepare(replace = false) {
    const n = ++epoch
    const options = { ...values }
    show({ busy: true, summary: view.summary })
    queue = queue.then(async () => {
      if (n !== epoch) return
      try {
        const params: Prepare = { ...base, agentId: ISOLATION_AGENT_ID, options, replace }
        const summary = (await link.request('sessions.prepare', params)) as SessionSummary
        if (!summary?.prepared || summary.agentId !== ISOLATION_AGENT_ID)
          throw Error('电脑端未返回隔离环境，请更新纸鸢后重试。')
        held = summary.id
        if (n !== epoch) return
        const config = summary.prepared.config
        const returned = config.find((o) => o.id === environmentId)?.value
        if (!returned || returned !== options[environmentId]) {
          values = { [environmentId]: 'cage-default', model: 'default', effort: 'auto' }
          throw Error('环境已变更，请刷新并重新选择虚拟机。')
        }
        if (
          ['model', 'effort'].some(
            (key) => config.find((o) => o.id === key)?.value !== options[key],
          )
        ) {
          values = { [environmentId]: returned, model: 'default', effort: 'auto' }
          throw Error('模型或思考档位已变更，请刷新后重选。')
        }
        show({ summary, busy: false })
      } catch (e) {
        if (n === epoch)
          show({
            busy: false,
            error:
              e instanceof Error && e.message
                ? e.message
                : hostErrorText(e, '未能读取隔离环境，请重新选择。'),
          })
      }
    })
    return queue
  }
  return {
    read: () => view,
    subscribe: (fn: () => void) => {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    refresh: () => prepare(true),
    select: (id: string, value: string | boolean) => {
      if (id === environmentId)
        values = { [environmentId]: value, model: 'default', effort: 'auto' }
      else if (id === 'model') values = { ...values, model: value, effort: 'auto' }
      else if (id === 'effort') values = { ...values, effort: value }
      else return
      return prepare()
    },
    dispose: () => {
      ++epoch
      void queue.then(() => {
        if (held) void link.request('sessions.discard', { sessionId: held }).catch(() => {})
      })
    },
  }
}
