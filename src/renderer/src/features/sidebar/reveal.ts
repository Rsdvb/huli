// Huli: brings a session's row into the sidebar's sight when the user created it or opened it from
// Search or Overview: the window's computer filter, every folded group above it and, for a session
// just created, the settled or snoozed state it would otherwise sit in.

import { settleSession, snoozeSession } from '@renderer/app/actions'
import { errorMessage } from '@renderer/lib/host'
import {
  folderIdOf,
  updateFolder,
  useSessionFoldersStore,
  hostKey,
} from '@renderer/features/session-folders/store'
import { sidebarHosts } from '@renderer/stores/hosts'
import { switchHost } from '@renderer/stores/host-switch'
import { findProjectForSession, noProjectPinned, useProjectsStore } from '@renderer/stores/projects'
import {
  hostGroup,
  hostOfSession,
  noProjectGroup,
  parkedKind,
  useSessionsStore,
} from '@renderer/stores/sessions'
import {
  PINNED_GROUP,
  SETTLED_GROUP,
  SNOOZED_GROUP,
  THIS_COMPUTER,
  useViewStore,
} from '@renderer/stores/view'
import type { SessionSummary } from '@shared/agent-host'
import { wantRow } from './row-window'

/** How many frames the row may take to mount once its groups open. */
const SCROLL_FRAMES = 12

export interface RevealOptions {
  /** The user just created it: it leaves the settled or snoozed group rather than open it. */
  created?: boolean
}

/** Shows the session's row in the sidebar and scrolls to it; nothing for an unknown session. */
export function revealSession(sessionId: string, options: RevealOptions = {}): void {
  const byId = useSessionsStore.getState().byId
  const summary = byId[sessionId]
  if (!summary || summary.archivedAt) return
  // Sub-sessions sit under their parents, which place the tree.
  const ancestors: string[] = []
  let root: SessionSummary = summary
  const seen = new Set<string>([root.id])
  while (root.parentId && byId[root.parentId] && !seen.has(root.parentId)) {
    root = byId[root.parentId]!
    seen.add(root.id)
    ancestors.push(root.id)
  }
  const hostId = hostOfSession(root)
  const hosts = sidebarHosts()
  if (hosts && !hosts.includes(hostId)) {
    // The window was narrowed to another computer, which hid every session of this one.
    console.warn(
      `[sidebar] showing every computer: session ${sessionId} is on ${hostId ?? THIS_COMPUTER}, which the window's computer filter hid`,
    )
    switchHost(null, false)
  }

  const parked = parkedKind(root)
  if (parked && options.created) unpark(root, parked)
  const stayParked = parked !== null && !options.created

  const { projects, noProjects } = useProjectsStore.getState()
  const project = root.scratch ? undefined : findProjectForSession(projects, root)
  const inPinned =
    !stayParked &&
    (root.pinnedAt != null ||
      (root.scratch ? noProjectPinned(noProjects, hostId) : project?.pinnedAt != null))
  const open: string[] = []
  if (stayParked) {
    if (parked === 'snoozed') open.push(SNOOZED_GROUP)
  } else if (inPinned) {
    open.push(PINNED_GROUP)
    if (root.pinnedAt == null) open.push(project?.path ?? noProjectGroup(hostId))
  } else {
    open.push(hostGroup(hostId), project?.path ?? noProjectGroup(hostId))
  }

  useViewStore.setState((s) => {
    const collapsedProjects = { ...s.collapsedProjects }
    let changed = false
    for (const key of open) {
      if (collapsedProjects[key]) {
        delete collapsedProjects[key]
        changed = true
      }
    }
    const wanted = [...ancestors, ...(stayParked && parked === 'settled' ? [SETTLED_GROUP] : [])]
    const missing = wanted.filter((id) => !s.expandedParents[id])
    if (!changed && missing.length === 0) return s
    return {
      collapsedProjects: changed ? collapsedProjects : s.collapsedProjects,
      expandedParents:
        missing.length > 0
          ? { ...s.expandedParents, ...Object.fromEntries(missing.map((id) => [id, true])) }
          : s.expandedParents,
    }
  })

  if (!stayParked) {
    const folderId = folderIdOf(root.id, hostId)
    const folder = folderId
      ? useSessionFoldersStore.getState().byHost[hostKey(hostId)]?.find((f) => f.id === folderId)
      : undefined
    if (folder?.collapsed) void updateFolder(hostId, folder.id, { collapsed: false })
  }

  scrollToRow(sessionId)
}

/** Takes a session the user just created out of the settled or snoozed group, here at once. */
function unpark(root: SessionSummary, kind: 'settled' | 'snoozed'): void {
  const rest = { ...root }
  delete rest.snooze
  delete rest.settled
  useSessionsStore.getState().upsert(rest)
  const done = kind === 'snoozed' ? snoozeSession(root.id, null) : settleSession(root.id, false)
  done.catch((error: unknown) => {
    console.warn(
      `[sidebar] could not bring session ${root.id} back from ${kind}: ${errorMessage(error)}`,
    )
  })
}

/** Scrolls the sidebar to the row once it has mounted, for a few frames at most. */
function scrollToRow(sessionId: string): void {
  // A long group draws its rows near the view only; this one is drawn wherever it is.
  wantRow(sessionId)
  let frames = 0
  const step = () => {
    const row = document.querySelector<HTMLElement>(
      `.kettu-side-list [data-session-id="${CSS.escape(sessionId)}"]`,
    )
    if (row) {
      row.scrollIntoView({ block: 'nearest' })
      return
    }
    if (++frames < SCROLL_FRAMES) requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
}
