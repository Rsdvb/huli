import { ISOLATION_AGENT_ID } from '@shared/isolation'
import { vmReading } from '@shared/isolation-connect'
import type { ConfigOption } from '@shared/thread'
import { hostErrorText } from './hostErrors'
import type { HostParams, SessionSummary } from '@shared/agent-host'
import type { HostLink } from '@shared/remote/link'

export const environmentId = 'cage-environment'
export const isVM = (value: unknown): value is string =>
  typeof value === 'string' && /^cage-[a-f0-9]{24}$/.test(value)
type Values = Record<string, string | boolean>
type Snapshot = {
  summary?: SessionSummary
  busy: boolean
  error?: string
  starting?: boolean
  notice?: string
}
type Prepare = HostParams<'sessions.prepare'>

// One prepared session per draft. Serialize writes so a slow discovery cannot
// change the VM after a newer selection, even when its response is ignored.
export function isolationDraft(
  link: Pick<HostLink, 'request'>,
  base: Pick<Prepare, 'projectPath' | 'profileId' | 'parentId'>,
) {
  let epoch = 0
  let startRequested = false
  let held: string | undefined
  let disposed = false
  let discarded: string | undefined
  function discard(sessionId: string | undefined) {
    if (!sessionId || discarded === sessionId) return
    discarded = sessionId
    void link.request('sessions.discard', { sessionId }).catch(() => {})
  }
  let queue = Promise.resolve()
  let values: Values = { [environmentId]: 'cage-default', model: 'default', effort: 'auto' }
  let view: Snapshot = { busy: true }
  const listeners = new Set<() => void>()
  const show = (next: Snapshot) => {
    view = next
    listeners.forEach((fn) => fn())
  }
  async function readModels(summary: SessionSummary, n: number) {
    if (!summary.prepared || n !== epoch) return
    const choice = summary.prepared.config.find((o) => o.id === environmentId)?.value
    if (!isVM(choice)) return
    show({ summary, busy: true, starting: true })
    try {
      const config = (await link.request('sessions.isolationConnect', {
        sessionId: summary.id,
        choice,
      })) as ConfigOption[]
      if (n !== epoch) return
      if (!Array.isArray(config) || config.find((o) => o.id === environmentId)?.value !== choice)
        throw Error('请重新选择虚拟机。')
      values = {
        [environmentId]: choice,
        model: config.find((o) => o.id === 'model')?.value ?? 'default',
        effort: config.find((o) => o.id === 'effort')?.value ?? 'auto',
      }
      show({ busy: false, summary: { ...summary, prepared: { ...summary.prepared, config } } })
    } catch (e) {
      if (n === epoch)
        show({
          busy: false,
          summary,
          notice: hostErrorText(e, '读取失败，请检查电脑端版本和虚拟机状态。'),
        })
    }
  }
  function prepare(replace = false) {
    if (disposed) return queue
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
        if (disposed) return discard(summary.id)
        held = summary.id
        if (n !== epoch) return
        const config = summary.prepared.config
        const returned = config.find((o) => o.id === environmentId)?.value
        // Huli: for a guest held to one VM, the computer answers a draft that names none with it.
        if (options[environmentId] === 'cage-default' && isVM(returned)) {
          options[environmentId] = returned
          values = { ...values, [environmentId]: returned }
        }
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
        if (startRequested && vmReading(config, returned).follow) await readModels(summary, n)
        else show({ summary, busy: false })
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
  function connect() {
    const { summary, busy } = view
    if (
      !disposed &&
      summary &&
      !busy &&
      isVM(summary.prepared?.config.find((o) => o.id === environmentId)?.value)
    ) {
      const n = ++epoch
      show({ summary, busy: true, starting: true })
      queue = queue.then(() => readModels(summary, n))
    }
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
    setAutoStart: (enabled: boolean) => {
      startRequested = enabled
      const config = view.summary?.prepared?.config
      if (enabled && !disposed && !view.busy && vmReading(config, values[environmentId]).follow)
        return connect()
      return queue
    },
    refresh: () => {
      disposed = false
      return prepare(true)
    },
    connect,
    select: (id: string, value: string | boolean, auto = startRequested) => {
      if (id === environmentId) startRequested = auto
      if (!view.busy && view.summary?.prepared?.config.find((o) => o.id === id)?.value === value) {
        if (id === environmentId && auto && vmReading(view.summary.prepared.config, value).follow)
          return connect()
        return queue
      }
      if (id === environmentId)
        values = { [environmentId]: value, model: 'default', effort: 'auto' }
      else if (id === 'model') values = { ...values, model: value, effort: 'auto' }
      else if (id === 'effort') values = { ...values, effort: value }
      else return
      return prepare()
    },
    dispose: () => {
      ++epoch
      disposed = true
      // Closing the host session stops its VM polling. Don't queue this behind the poll.
      discard(held)
      held = undefined
    },
  }
}
