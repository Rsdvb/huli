import { Activity, memo, useState } from 'react'
import { NewSessionView } from '@renderer/features/session/new-session'
import { PendingSessionView } from '@renderer/features/session/pending-session'
import { ColumnScroller, HostAway, ThreadSkeleton } from '@renderer/features/session/session-states'
import { SessionView } from '@renderer/features/session/session-view'
import { ClosePaneButton } from '@renderer/features/shell/header-tools'
import { BarGroup, BarRoom, TopBar } from '@renderer/features/shell/top-bar'
import { hostOfPath } from '@renderer/lib/host-paths'
import { isAway, useOtherHost } from '@renderer/stores/hosts'
import { pendingForPane, usePendingSession } from '@renderer/stores/pending-sessions'
import { useProjectsStore } from '@renderer/stores/projects'
import { useSessionsStore } from '@renderer/stores/sessions'
import { useViewStore } from '@renderer/stores/view'
import { findPane } from './layout'
import { newSessionFolder, newSessionProject } from './new-session-project'
import { usePane } from './pane-context'

/** What a pane shows: a session, a session being created, or New session. */
export const PaneContent = memo(function PaneContent({ paneId }: { paneId: string }) {
  const view = useViewStore((s) => findPane(s.layout, paneId)?.view)
  const isNew = view?.kind === 'new'
  const pending = usePendingSession((s) => (isNew ? pendingForPane(s, paneId) : undefined))
  const projects = useProjectsStore((s) => (isNew ? s.projects : null))
  const selected = useViewStore((s) => (isNew ? s.projectPath : null))
  const listed = useSessionsStore((s) => view?.kind === 'session' && !!s.byId[view.sessionId])
  const hostId = view?.kind === 'session' ? hostOfPath(view.projectPath) : null
  const shown = view?.kind === 'session' && (listed || hostId === null) ? view.sessionId : null
  const kept = useKeptSessions(shown)
  if (!view) return null
  // The sessions shown last stay mounted, hidden, so switching back to one only shows it again.
  const sessions = kept.map((sessionId) => (
    <Activity key={sessionId} mode={sessionId === shown ? 'visible' : 'hidden'}>
      <SessionView key={`${paneId}:${sessionId}`} sessionId={sessionId} />
    </Activity>
  ))
  if (pending && view.kind === 'new') {
    return (
      <>
        {sessions}
        <PendingSessionView key={`${paneId}:pending:${pending.id}`} pending={pending} />
      </>
    )
  }
  if (view.kind === 'session') {
    if (shown === null) {
      return (
        <>
          {sessions}
          <WaitingForHost hostId={hostId!} />
        </>
      )
    }
    return sessions
  }
  const project = newSessionProject(view, selected, projects ?? [])
  const folder = newSessionFolder(view, selected, project)
  return (
    <>
      {sessions}
      <NewSessionView
        key={`${paneId}:new`}
        paneId={paneId}
        project={project}
        folder={folder}
        noProject={view.noProject}
        scratchFolder={view.scratchFolder ?? null}
        hostId={view.hostId ?? null}
        parentId={view.parentId ?? null}
        botId={view.botId ?? null}
      />
    </>
  )
})

const BUSY = new Set(['starting', 'running', 'awaiting_permission'])

/** How many sessions a pane keeps mounted: the shown one and the one shown before it. */
const KEPT_SESSIONS = 2

/**
 * The sessions the pane keeps mounted, in the order they were first kept so that none moves in
 * the page: the shown one and the last ones shown before it that are still listed and not archived.
 */
function useKeptSessions(shown: string | null): string[] {
  const [kept, setKept] = useState<{ recent: string[]; order: string[] }>(() => ({
    recent: shown ? [shown] : [],
    order: shown ? [shown] : [],
  }))
  // A hidden session that works would keep rendering what it streams, in the background, so it
  // is let go and built again if shown.
  const gone = useSessionsStore((s) =>
    kept.order
      .filter((id) => {
        const summary = s.byId[id]
        return !summary || summary.archivedAt || (id !== shown && BUSY.has(summary.status))
      })
      .join(' '),
  )
  const dropped = gone ? gone.split(' ') : []
  const live = (id: string) => !dropped.includes(id)
  const recent = (shown ? [shown, ...kept.recent.filter((id) => id !== shown)] : kept.recent)
    .filter((id) => id === shown || live(id))
    .slice(0, KEPT_SESSIONS)
  const order = [...kept.order.filter((id) => recent.includes(id))]
  for (const id of recent) if (!order.includes(id)) order.push(id)
  if (
    recent.length !== kept.recent.length ||
    recent.some((id, i) => id !== kept.recent[i]) ||
    order.length !== kept.order.length ||
    order.some((id, i) => id !== kept.order[i])
  ) {
    setKept({ recent, order })
  }
  return order
}

/** A pane kept from the last run for a session its host has not listed since: it waits for it. */
function WaitingForHost({ hostId }: { hostId: string }) {
  const host = useOtherHost(hostId)
  return (
    <div className="ks-session flex h-full min-h-0 flex-col">
      <TopBar cornered={usePane()?.cornered}>
        <BarRoom />
        <BarGroup className="kp-bar-tools">
          <ClosePaneButton />
        </BarGroup>
      </TopBar>
      {host && isAway(host.connection) ? (
        <ColumnScroller className="flex items-center justify-center px-6 pb-16">
          <HostAway host={host} />
        </ColumnScroller>
      ) : (
        <ColumnScroller>
          <ThreadSkeleton />
        </ColumnScroller>
      )}
    </div>
  )
}
