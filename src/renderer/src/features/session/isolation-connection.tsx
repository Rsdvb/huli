import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ConfigOption } from '@shared/thread'
import { vmReading } from '@shared/isolation-connect'
import { Switch } from '@renderer/components/ui/switch'
import { IsolationAccess } from './isolation-access'
import { errorMessage, hostAt } from '@renderer/lib/host'

import { setStartOnSelect, useStartOnSelect } from './use-start-on-select'
export function StartOnSelect() {
  const auto = useStartOnSelect()
  const { i18n } = useTranslation()
  return (
    <label className="flex items-center justify-between gap-2 text-small">
      {(i18n.resolvedLanguage ?? i18n.language ?? 'zh').startsWith('zh')
        ? '选中后自动启动'
        : 'Start VM on selection'}
      <Switch checked={auto} onCheckedChange={setStartOnSelect} />
    </label>
  )
}
interface Props {
  hostId: string | null
  sessionId?: string
  config?: readonly ConfigOption[]
  disabled?: boolean
  choice?: unknown
  auto?: boolean
  compact?: boolean
}
export function SessionIsolation(props: Props) {
  const choice = props.config?.find((o) => o.id === 'cage-environment')?.value
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1">
      <IsolationAccess {...props} choice={choice} />
      <IsolationConnection
        key={JSON.stringify([props.sessionId, choice])}
        {...props}
        choice={choice}
        compact
      />
    </div>
  )
}
export function IsolationConnection({
  hostId,
  sessionId,
  config,
  choice,
  auto,
  disabled,
  compact,
}: Props) {
  const { i18n } = useTranslation()
  const zh = (i18n.resolvedLanguage ?? i18n.language ?? 'zh').startsWith('zh')
  const status = vmReading(config, choice, zh)
  const ready =
    !!sessionId &&
    typeof choice === 'string' &&
    config?.find((o) => o.id === 'cage-environment')?.value === choice &&
    /^cage-[a-f0-9]{24}$/.test(choice)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const attempted = useRef(false)
  const connecting = useRef(false)
  const connect = useCallback(async () => {
    if (!ready || connecting.current || disabled) return
    connecting.current = true
    setBusy(true)
    setError('')
    try {
      await hostAt(hostId, 'sessions.isolationConnect', { sessionId, choice })
    } catch (e) {
      const msg = errorMessage(e)
      setError(
        msg && msg !== '[object Object]'
          ? msg
          : zh
            ? '读取失败，请更新电脑端并重试。'
            : 'Could not refresh. Update the host and retry.',
      )
    } finally {
      connecting.current = false
      setBusy(false)
    }
  }, [ready, hostId, sessionId, choice, disabled, zh])
  useEffect(() => {
    if (!auto || attempted.current || !ready || disabled) return
    // Wait for the confirmed choice and let a same-frame change cancel this request.
    const frame = requestAnimationFrame(() => {
      attempted.current = true
      if (status.wake) void connect()
    })
    return () => cancelAnimationFrame(frame)
  }, [ready, disabled, auto, status.wake, connect])
  const label = busy
    ? zh
      ? '正在连接…'
      : 'Connecting…'
    : status.wake
      ? zh
        ? '启动并读取模型'
        : 'Start and load models'
      : zh
        ? '重读模型'
        : 'Refresh models'
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
      {(!compact || !!error || (!status.live && !status.wake && !busy)) && (
        <span
          role="status"
          className={error ? 'break-words text-destructive' : 'text-muted-foreground'}
        >
          {error || (busy ? label : status.message)}
        </span>
      )}
      {ready && (
        <button
          type="button"
          className="shrink-0 rounded-md px-1.5 py-1 font-medium text-primary hover:bg-accent disabled:opacity-50"
          title={status.message + (zh ? '。必要时启动虚拟机。' : '. Starts the VM if required.')}
          disabled={busy || disabled}
          onClick={() => void connect()}
        >
          {label}
        </button>
      )}
    </div>
  )
}
