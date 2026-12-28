import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RefreshIcon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import type { ConfigOption } from '@shared/thread'
import { ISOLATION_AGENT_ID } from '@shared/isolation'
import { preparedFor, useAgentOptionsStore } from '@renderer/stores/agent-options'
import { vmReading } from '@shared/isolation-connect'
import { Button } from '@renderer/components/ui/button'
import { Switch } from '@renderer/components/ui/switch'
import { IsolationAccess } from './isolation-access'
import { errorMessage, hostAt } from '@renderer/lib/host'
import { setStartOnSelect, useStartOnSelect } from './use-start-on-select'
export function StartOnSelect() {
  const auto = useStartOnSelect()
  const { i18n } = useTranslation()
  return (
    <label className="flex items-center gap-2 text-xs text-muted-foreground">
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
    <div className="flex shrink-0 items-center gap-3">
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
      const next = await hostAt(hostId, 'sessions.isolationConnect', { sessionId, choice })
      if (compact || next.find((row) => row.id === 'cage-environment')?.value !== choice) return
      // A prepared session can miss the agent's update event. Never replace newer choices.
      useAgentOptionsStore.setState((state) => {
        const held = preparedFor(state, hostId, ISOLATION_AGENT_ID)
        const summary = held?.summary
        if (
          !held ||
          summary?.id !== sessionId ||
          !summary.prepared ||
          summary.prepared.config !== config
        )
          return state
        return {
          prepared: {
            ...held,
            summary: { ...summary, prepared: { ...summary.prepared, config: next } },
          },
        }
      })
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
  }, [ready, hostId, sessionId, choice, disabled, zh, compact, config])
  useEffect(() => {
    if (!auto) attempted.current = false
    if (!auto || attempted.current || !ready || disabled || !status.follow) return
    // Wait for the confirmed choice and let a same-frame change cancel this request.
    const frame = requestAnimationFrame(() => {
      attempted.current = true
      void connect()
    })
    return () => cancelAnimationFrame(frame)
  }, [ready, disabled, auto, status.follow, connect])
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
  // Beside the message box a refresh is only its icon, and a VM that needs something is a word
  // on it: a sentence there wrapped the row over the next one. The tooltip holds the sentence.
  if (compact) {
    if (!ready) return null
    const word = busy ? '' : error ? (zh ? '连接失败' : 'Failed') : status.short
    const more = error || (status.live ? label : status.message)
    return (
      <Button
        type="button"
        variant="quiet"
        size="sm"
        className={error ? 'text-danger' : undefined}
        aria-label={word ? word + '。' + more : label}
        title={busy ? label : more}
        disabled={busy || disabled}
        onClick={() => void connect()}
      >
        <HugeiconsIcon
          icon={RefreshIcon}
          strokeWidth={1.9}
          className={'size-3.5 ' + (busy ? 'animate-spin motion-reduce:animate-none' : '')}
        />
        {word}
      </Button>
    )
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs">
      <span
        role="status"
        className={'wrap-anywhere ' + (error ? 'text-danger' : 'text-muted-foreground')}
      >
        {error || (busy ? label : status.message)}
      </span>
      {ready && (
        <Button
          type="button"
          variant="quiet"
          size="sm"
          title={status.message + (zh ? '。必要时启动虚拟机。' : '. Starts the VM if required.')}
          disabled={busy || disabled}
          onClick={() => void connect()}
        >
          <HugeiconsIcon
            icon={RefreshIcon}
            strokeWidth={1.9}
            className={busy ? 'animate-spin motion-reduce:animate-none' : undefined}
          />
          {label}
        </Button>
      )}
    </div>
  )
}
