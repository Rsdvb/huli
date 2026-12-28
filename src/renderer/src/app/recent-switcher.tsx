import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SessionIndicator } from '@renderer/features/sidebar/session-indicator'
import { rowStatus } from '@renderer/features/sidebar/row-status'
import { PlaceIcon, PlaceTitle } from '@renderer/features/shell/place'
import { cn } from '@renderer/lib/utils'
import { useSessionsStore } from '@renderer/stores/sessions'
import { openRecent, useRecentSwitcher, watchRecentKeys } from './recent-sessions'

/** A quick press only switches, without the list flashing by. */
const SHOWN_MS = 120

/** Huli: the sessions Ctrl+Tab goes through, while Ctrl is held. */
export function RecentSwitcher() {
  const open = useRecentSwitcher((s) => s.ids.length > 0)
  useEffect(watchRecentKeys, [])
  return open ? <RecentList /> : null
}

function RecentList() {
  const { t } = useTranslation('shell')
  const { ids, at } = useRecentSwitcher()
  const [shown, setShown] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), SHOWN_MS)
    return () => clearTimeout(timer)
  }, [])
  if (!shown) return null
  return (
    <div className="pointer-events-none fixed inset-0 z-[70] grid place-items-center">
      <ul
        role="listbox"
        aria-label={t('shortcuts.recentSession')}
        className="pointer-events-auto flex w-[min(420px*var(--ui-scale),90vw)] flex-col rounded-xl bg-popover p-1.5 text-sm text-popover-foreground shadow-menu"
      >
        {ids.map((id, i) => (
          <li
            key={id}
            role="option"
            aria-selected={i === at}
            className={cn(
              'flex h-8 items-center gap-2.25 rounded-lg px-2.5',
              i === at && 'bg-accent text-accent-foreground',
            )}
            onPointerMove={() => i !== at && useRecentSwitcher.setState({ at: i })}
            onClick={() => openRecent(id)}
          >
            <PlaceIcon place={{ kind: 'session', sessionId: id }} />
            <PlaceTitle
              place={{ kind: 'session', sessionId: id }}
              className="min-w-0 flex-1 truncate"
            />
            <Status sessionId={id} />
          </li>
        ))}
      </ul>
    </div>
  )
}

function Status({ sessionId }: { sessionId: string }) {
  const summary = useSessionsStore((s) => s.byId[sessionId])
  if (!summary) return null
  const own = { permissionCount: summary.permissionCount, running: summary.status === 'running' }
  const node = {
    summary,
    children: [],
    subagents: [],
    latestAt: summary.updatedAt,
    ...own,
    own,
  }
  const status = rowStatus(node, false)
  return <SessionIndicator status={status} expiring={null} collapseEmpty />
}
