import { IsolationAccess } from '../isolation-access'
import { ISOLATION_AGENT_ID } from '@shared/isolation'
import type { draftEnvironment } from '@shared/isolation-connect'
import { preparedFor, useAgentOptionsStore } from '@renderer/stores/agent-options'
import { StartOnSelect, IsolationConnection } from '../isolation-connection'
import { useStartOnSelect } from '../use-start-on-select'
import { useTranslation } from 'react-i18next'
import type { AgentStatus } from '@shared/agent-host'
import { RefreshIcon } from '@renderer/components/refresh-icon'
import { Button } from '@renderer/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@renderer/components/ui/select'
import { useModelRefresh } from '@renderer/features/agents/use-model-refresh'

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
  const auto = useStartOnSelect()
  const config = useAgentOptionsStore(
    (s) => preparedFor(s, hostId, ISOLATION_AGENT_ID)?.summary?.prepared?.config,
  )
  const selectedName = choices.find((c) => c.value === selected)?.name
  const waiting = busy || reload?.phase === 'turning'
  const label = t('newSession.environment')
  const refresh = t('newSession.refreshEnvironments')
  return (
    <div className="grid min-w-0 gap-1.5 px-3 py-2" aria-busy={waiting}>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <span className="mr-0.5 shrink-0 text-control text-muted-foreground">{label}</span>
        {choices.length ? (
          <Select
            value={selected ?? null}
            items={choices.map(({ value, name }) => ({ value, label: name }))}
            disabled={waiting}
            onValueChange={(value) => {
              if (value && choices.some((c) => c.value === value)) {
                onSelect('cage-environment', value)
              }
            }}
          >
            <SelectTrigger
              aria-label={label}
              title={selectedName}
              className="h-(--control-height) min-w-0 flex-[1_1_8rem]"
            >
              <SelectValue className="min-w-0">
                <span className="truncate">
                  {selectedName ?? t('newSession.chooseEnvironment')}
                </span>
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
          <span role="status" className="min-w-0 flex-1 text-control text-muted-foreground">
            {t(waiting ? 'newSession.readingEnvironments' : 'newSession.noEnvironment')}
          </span>
        )}
        <IsolationAccess
          hostId={hostId}
          sessionId={sessionId}
          choice={selected}
          disabled={waiting || config?.find((o) => o.id === 'cage-environment')?.value !== selected}
        />
        {reload && (
          <Button
            type="button"
            variant="quiet"
            size="icon-sm"
            aria-label={refresh}
            title={refresh}
            disabled={waiting}
            onClick={reload.refresh}
          >
            <RefreshIcon phase={reload.phase} className="size-3.5" />
          </Button>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <IsolationConnection
          key={JSON.stringify([sessionId, selected])}
          hostId={hostId}
          sessionId={sessionId}
          choice={selected}
          config={config}
          disabled={waiting}
          auto={auto}
        />
        <StartOnSelect />
      </div>
    </div>
  )
}
