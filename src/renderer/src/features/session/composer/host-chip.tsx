import { useTranslation } from 'react-i18next'
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip'
import { routeName, routeTip } from '@renderer/features/settings/host-text'
import { HostIcon } from '@renderer/features/settings/remote-parts'
import { useOtherHost } from '@renderer/stores/hosts'
import { useHostInfo } from './host-info'

/** The host on the tray, shown and not chosen; another computer online says its route too. */
export function HostChip({ hostId }: { hostId: string | null }) {
  const { t } = useTranslation('settings')
  const host = useHostInfo(hostId)
  const other = useOtherHost(hostId)
  if (!host.name) return null
  const online = other?.connection.state === 'online' ? other : null
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            className="ui-as-tray-link kettu-tray-link--host"
            data-static=""
            data-remote={hostId ? '' : undefined}
          />
        }
      >
        <HostIcon platform={host.platform} className="size-3.5" />
        <span className="kettu-tray-link__text">{host.name}</span>
        {online && (
          <span className="kettu-tray-link__text text-muted-foreground">
            {routeName(t, online)}
          </span>
        )}
      </TooltipTrigger>
      <TooltipContent>
        {online ? `${host.name} · ${routeTip(t, online)}` : host.name}
      </TooltipContent>
    </Tooltip>
  )
}
