import { useTranslation } from 'react-i18next'
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip'
import { routeName, routeTip } from '@renderer/features/settings/host-text'
import { HostIcon } from '@renderer/features/settings/remote-parts'
import { isWeb } from '@renderer/lib/platform'
import { useHostsStore, useOtherHost, useOtherHosts } from '@renderer/stores/hosts'
import { useHostInfo } from './host-info'

/** The host on the tray, shown and not chosen; another computer online says its route too. */
export function HostChip({ hostId }: { hostId: string | null }) {
  const { t } = useTranslation('settings')
  const host = useHostInfo(hostId)
  const other = useOtherHost(hostId)
  const relayNodes = useHostsStore((s) => s.status?.relayNodes ?? null)
  // Among several in a browser, the page's own is one more to tell apart.
  const several = useOtherHosts().length > 0
  const named = hostId !== null || (isWeb && several)
  if (!host.name) return null
  const online = other?.connection.state === 'online' ? other : null
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            className="ui-as-tray-link kettu-tray-link--host"
            data-static=""
            data-remote={named ? '' : undefined}
          />
        }
      >
        <HostIcon platform={host.platform} className="size-3.5" />
        <span className="kettu-tray-link__text">{host.name}</span>
        {online && (
          <span className="kettu-tray-link__text text-muted-foreground">
            {routeName(t, online, relayNodes)}
          </span>
        )}
      </TooltipTrigger>
      <TooltipContent>
        {online ? `${host.name} · ${routeTip(t, online)}` : host.name}
      </TooltipContent>
    </Tooltip>
  )
}
