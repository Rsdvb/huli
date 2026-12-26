import { IsolationAccess } from '../isolation-access'
import { useTranslation } from 'react-i18next'
import type { AgentStatus } from '@shared/agent-host'
import { RefreshIcon } from '@renderer/components/refresh-icon'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@renderer/components/ui/select'
import { useModelRefresh } from '@renderer/features/agents/use-model-refresh'
import type { draftEnvironment } from './draft-environment'

export function IsolationChoice({
  hostId,
  sessionId,
  status,
  environment,
  busy,
  onSelect,
}: {
  hostId: string | null
  sessionId?: string
  status: AgentStatus | undefined
  environment: NonNullable<ReturnType<typeof draftEnvironment>>
  busy: boolean
  onSelect: (option: string, value: string) => void
}) {
  const { t } = useTranslation('session')
  const reload = useModelRefresh(hostId, status)
  const { choices, selected } = environment
  const selectedName = choices.find((c) => c.value === selected)?.name
  const waiting = busy || reload?.phase === 'turning'
  const label = t('newSession.environment')
  const refresh = t('newSession.refreshEnvironments')
  return (
    <div className="flex min-w-0 items-center gap-2 px-3 py-2 text-small" aria-busy={waiting}>
      <span className="shrink-0 text-muted-foreground">{label}</span>
      {choices.length ? (
        <Select
          value={selected ?? null}
          items={choices.map(({ value, name }) => ({ value, label: name }))}
          disabled={waiting}
          onValueChange={(value) => {
            if (value && choices.some((c) => c.value === value)) onSelect('cage-environment', value)
          }}
        >
          <SelectTrigger
            size="sm"
            aria-label={label}
            title={selectedName}
            className="min-w-0 flex-1"
          >
            <SelectValue className="min-w-0">
              <span className="truncate">{selectedName ?? t('newSession.chooseEnvironment')}</span>
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {choices.map((c) => (
              <SelectItem key={c.value} value={c.value}>
                {c.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <span role="status" className="min-w-0 flex-1 text-muted-foreground">
          {t(waiting ? 'newSession.readingEnvironments' : 'newSession.noEnvironment')}
        </span>
      )}
      <IsolationAccess hostId={hostId} sessionId={sessionId} choice={selected} disabled={waiting} />
      {reload && (
        <button
          className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
          type="button"
          aria-label={refresh}
          title={refresh}
          disabled={waiting}
          onClick={reload.refresh}
        >
          <RefreshIcon phase={reload.phase} className="size-3.5" />
        </button>
      )}
    </div>
  )
}
