// The sidebar's one reveal engine: Kettu's Locate and auto-follow, and Huli's reveal of a session
// the user created or opened from Search or Overview, which also knows Kite's folders, parked
// groups, computer filter and windowed rows.

import { useEffect, useMemo, useRef } from 'react'
import {
  applyRevealPlanToViewState,
  checkSessionRevealAvailability,
  computeSessionRevealPlan,
  pickPreferredRevealRowIndex,
  type SidebarRevealAvailability,
  type SidebarRevealPlan,
  type SidebarRevealResult,
  type SidebarRevealUnavailableReason,
} from '@shared/sidebar-reveal'
import { allTaskStepSessionIds } from '@shared/workflow-step-rows'
import { settleSession, snoozeSession } from '@renderer/app/actions'
import { toast } from '@renderer/components/ui/toast'
import {
  folderIdOf,
  hostKey,
  updateFolder,
  useSessionFoldersStore,
} from '@renderer/features/session-folders/store'
import { draftedIds } from '@renderer/features/session/composer/drafts'
import { isNarrowWindow, useNarrowWindow } from '@renderer/features/shell/narrow'
import { errorMessage } from '@renderer/lib/host'
import { hostOfPath } from '@renderer/lib/host-paths'
import { i18n } from '@renderer/lib/i18n'
import { awayHosts, isAway, shownHosts, sidebarHosts, useOtherHosts } from '@renderer/stores/hosts'
import { switchHost } from '@renderer/stores/host-switch'
import { shownProjectBotIdsKey, parseShownProjectBotIds, useBotsStore } from '@renderer/stores/bots'
import { noProjectKey, useProjectsStore } from '@renderer/stores/projects'
import {
  childSummaries,
  hostGroup,
  hostOfSession,
  noProjectGroup,
  parkedKind,
  useSessionsStore,
} from '@renderer/stores/sessions'
import { prefersReducedMotion, useSettingsStore } from '@renderer/stores/settings'
import { useTasksStore } from '@renderer/stores/tasks'
import {
  PINNED_GROUP,
  SETTLED_GROUP,
  SNOOZED_GROUP,
  THIS_COMPUTER,
  useViewStore,
} from '@renderer/stores/view'
import type { SessionSummary } from '@shared/agent-host'
import { wantRow } from './row-window'
import { sidebarScroller } from './sidebar-glide'

/**
 * `manual` is Locate, `auto` auto-follow; Huli: `open` is a session the user just created or
 * opened from Search or Overview, which lifts the window's computer filter and unfolds its project
 * even while it is in front.
 */
export type RevealSessionSource = 'manual' | 'auto' | 'open'

export interface RevealSessionOptions {
  source?: RevealSessionSource
  /** Huli: the user just created it, so it leaves the settled or snoozed group rather than open it. */
  created?: boolean
}

export type RevealSessionOutcome =
  | { ok: true; plan: SidebarRevealPlan; expanded: boolean }
  | { ok: false; reason: SidebarRevealUnavailableReason | 'no-session' }

export type ActiveSessionLocateState =
  | { sessionId: null; availability: 'no-session' }
  | { sessionId: string; availability: SidebarRevealAvailability }

const REVEAL_PULSE_ATTR = 'data-reveal-pulse'
const REVEAL_PULSE_MS = 950
const REVEAL_PULSE_REDUCED_MS = 750
const VISIBLE_EDGE_MARGIN_PX = 8
const MAX_FIND_FRAMES = 10
/** Twice what a fold takes to glide open. */
const MAX_GLIDE_WAIT_MS = 640

const SIDEBAR_REVEAL_KEYS = {
  pinnedGroup: PINNED_GROUP,
  noProjectGroup,
  hostGroup,
  noProjectKey,
} as const

let activeRevealSeq = 0
/** Huli: the latest opened session's reveal, which auto-follow leaves alone unless it gave up. */
let openedReveal: { sessionId: string; seq: number; missed: boolean } | null = null
let pendingRafId: number | null = null
let activePulseRow: HTMLElement | null = null
let activePulseTimer: ReturnType<typeof setTimeout> | null = null

function cancelPendingRevealFrame(): void {
  if (pendingRafId !== null && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(pendingRafId)
  }
  pendingRafId = null
}

function clearActivePulse(): void {
  if (activePulseTimer !== null) {
    clearTimeout(activePulseTimer)
    activePulseTimer = null
  }
  if (activePulseRow) {
    activePulseRow.removeAttribute(REVEAL_PULSE_ATTR)
    activePulseRow = null
  }
}

function findSidebarSessionRow(sessionId: string): HTMLElement | null {
  if (typeof document === 'undefined') return null
  const list = document.querySelector<HTMLElement>('.kettu-side-list')
  if (!list) return null
  const escaped =
    typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(sessionId)
      : sessionId.replace(/["\\]/g, '\\$&')
  const matches = Array.from(list.querySelectorAll<HTMLElement>(`[data-session-id="${escaped}"]`))
  if (matches.length === 0) return null
  const index = pickPreferredRevealRowIndex(
    matches.map((match) => ({
      inPinnedRows: Boolean(match.closest('[data-pinned-rows]')),
      inNeedsYou: Boolean(match.closest('[data-needs-you-group]')),
    })),
  )
  return index >= 0 ? (matches[index] ?? null) : null
}

function scrollRowIntoSidebar(row: HTMLElement, reducedMotion: boolean): boolean {
  const container = sidebarScroller(row)
  if (!container || container.clientHeight <= 0) return false
  const containerRect = container.getBoundingClientRect()
  const rowRect = row.getBoundingClientRect()
  if (rowRect.height <= 0) return false
  const alreadyVisible =
    rowRect.top >= containerRect.top + VISIBLE_EDGE_MARGIN_PX &&
    rowRect.bottom <= containerRect.bottom - VISIBLE_EDGE_MARGIN_PX
  if (alreadyVisible) return false
  const maxTop = Math.max(0, container.scrollHeight - container.clientHeight)
  const desiredTop =
    container.scrollTop +
    (rowRect.top - containerRect.top) -
    (container.clientHeight - rowRect.height) / 2
  const targetTop = Math.max(0, Math.min(desiredTop, maxTop))
  if (Math.abs(targetTop - container.scrollTop) < 1) return false
  container.scrollTo({
    top: targetTop,
    behavior: reducedMotion ? 'auto' : 'smooth',
  })
  return true
}

function pulseSidebarRow(row: HTMLElement, reducedMotion: boolean): void {
  clearActivePulse()
  row.removeAttribute(REVEAL_PULSE_ATTR)
  // Force style flush so re-locating the same row restarts the pulse cleanly.
  void row.offsetWidth
  row.setAttribute(REVEAL_PULSE_ATTR, '')
  activePulseRow = row
  activePulseTimer = setTimeout(
    () => {
      if (activePulseRow === row) {
        row.removeAttribute(REVEAL_PULSE_ATTR)
        activePulseRow = null
      }
      activePulseTimer = null
    },
    reducedMotion ? REVEAL_PULSE_REDUCED_MS : REVEAL_PULSE_MS,
  )
}

function scheduleRowReveal(
  seq: number,
  targetSessionId: string,
  source: RevealSessionSource,
  didExpand: boolean,
): void {
  if (typeof requestAnimationFrame !== 'function') return
  let attempts = 0
  const giveUpAt = performance.now() + MAX_GLIDE_WAIT_MS
  const tick = () => {
    pendingRafId = null
    if (seq !== activeRevealSeq) return
    const row = findSidebarSessionRow(targetSessionId)
    if (!row) {
      if (++attempts < MAX_FIND_FRAMES) {
        pendingRafId = requestAnimationFrame(tick)
      } else if (openedReveal?.seq === seq) {
        openedReveal.missed = true
      }
      return
    }
    // While a list around the row glides open, there is not yet room to scroll the row into.
    if (row.closest('[data-folding]') && performance.now() < giveUpAt) {
      pendingRafId = requestAnimationFrame(tick)
      return
    }
    const reduced = prefersReducedMotion()
    const didScroll = scrollRowIntoSidebar(row, reduced)
    if (source === 'manual' || didExpand || didScroll) {
      pulseSidebarRow(row, reduced)
    }
  }
  pendingRafId = requestAnimationFrame(tick)
}

/** What to open for the row of `sessionId` to show, or why the sidebar lists no such row. */
function revealPlan(sessionId: string): SidebarRevealResult {
  const projectsState = useProjectsStore.getState()
  return computeSessionRevealPlan({
    sessionId,
    sessionsById: useSessionsStore.getState().byId,
    projects: projectsState.projects,
    tasks: useTasksStore.getState().summaries,
    noProjects: projectsState.noProjects,
    projectGroups: projectsState.projectGroups,
    hosts: sidebarHosts(),
    away: awayHosts(),
    sessionStatusFilters: useViewStore.getState().sessionStatusFilters,
    flat: useSettingsStore.getState().settings.appearance.sidebarArrangement === 'flat',
    globalPins: useSettingsStore.getState().settings.appearance.sidebarPins === 'global',
    draftedIds: draftedIds(),
    shownBotIds: parseShownProjectBotIds(shownProjectBotIdsKey(useBotsStore.getState().byId)),
    fallbackTitle: i18n.t('app:newSession'),
    locale: i18n.language || undefined,
    hostOfPath,
    keys: SIDEBAR_REVEAL_KEYS,
  })
}

/** The headings, groups and folder around the row of `sessionId`, outermost first. */
export function sessionContainerKeys(sessionId: string): readonly string[] {
  const plan = revealPlan(sessionId)
  return plan.ok ? plan.expandCollapsedKeys : []
}

/**
 * Reveals `sessionId` in the sidebar by expanding every collapsed ancestor container (Pinned,
 * multi-host computer and Projects headings, named project group, project/No-project folder),
 * ancestor parent session chain or owning workflow task, and truncated "Show more" list, then
 * scrolling the canonical `[data-session-id]` row into the sidebar viewport with a subtle pulse.
 */
export function revealSession(
  sessionId: string,
  options?: RevealSessionOptions,
): RevealSessionOutcome {
  const source: RevealSessionSource = options?.source ?? 'manual'
  if (source === 'open') prepareOpened(sessionId, options?.created === true)
  const sessionsState = useSessionsStore.getState()
  const plan = revealPlan(sessionId)
  if (!plan.ok) return plan
  const place = kitePlace(plan, sessionsState.byId)

  const seq = ++activeRevealSeq
  openedReveal = source === 'open' ? { sessionId, seq, missed: false } : null
  cancelPendingRevealFrame()
  clearActivePulse()

  let expanded = false
  useViewStore.setState((s) => {
    const viewPatch = applyRevealPlanToViewState(s, place.plan)
    expanded = viewPatch.changed
    const next: Partial<typeof s> = {}
    if (viewPatch.collapsedProjects) next.collapsedProjects = viewPatch.collapsedProjects
    if (viewPatch.expandedParents) next.expandedParents = viewPatch.expandedParents
    if (viewPatch.allRowsShown) next.allRowsShown = viewPatch.allRowsShown

    // Unfold the owning Activity bar explorer view when revealing a session inside it.
    // Top-level Pinned opens via `collapsedProjects[PINNED_GROUP]` above.
    if (!plan.expandCollapsedKeys.includes(PINNED_GROUP) && s.activityViewCollapsed.projects) {
      next.activityViewCollapsed = { ...s.activityViewCollapsed, projects: false }
      expanded = true
    }

    if (source === 'manual') {
      if (s.sidebarView !== 'projects') {
        next.sidebarView = 'projects'
        expanded = true
      }
      if (isNarrowWindow()) {
        if (!s.sidebarDrawer) {
          next.sidebarDrawer = true
          expanded = true
        }
      } else if (s.sidebarCollapsed) {
        next.sidebarCollapsed = false
        next.sidebarPeek = null
        expanded = true
      }
    }

    return Object.keys(next).length > 0 ? next : s
  })

  if (place.folder) {
    expanded = true
    void updateFolder(place.folder.hostId, place.folder.id, { collapsed: false })
  }

  // A long group draws its rows near the view only; this one is drawn wherever it is.
  wantRow(plan.targetSessionId)
  scheduleRowReveal(seq, plan.targetSessionId, source, expanded)
  return { ok: true, plan: place.plan, expanded }
}

/**
 * Huli: before an opened session's plan, shows every computer if the window's filter hid this
 * one, and takes a session just created out of the settled or snoozed group.
 */
function prepareOpened(sessionId: string, created: boolean): void {
  const root = rootOf(sessionId, useSessionsStore.getState().byId)
  if (!root || root.archivedAt) return
  const hostId = hostOfSession(root)
  const hosts = sidebarHosts()
  if (hosts && !hosts.includes(hostId)) {
    console.warn(
      `[sidebar] showing every computer: session ${sessionId} is on ${hostId ?? THIS_COMPUTER}, which the window's computer filter hid`,
    )
    switchHost(null, false)
  }
  const parked = parkedKind(root)
  if (parked && created) unpark(root, parked)
}

function rootOf(
  sessionId: string,
  byId: Readonly<Record<string, SessionSummary>>,
): SessionSummary | undefined {
  let root = byId[sessionId]
  const seen = new Set<string>()
  while (root?.parentId && byId[root.parentId] && !seen.has(root.id)) {
    seen.add(root.id)
    root = byId[root.parentId]
  }
  return root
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

/**
 * Huli: where Kite draws the row, which Kettu's plan does not know: a snoozed or settled session
 * sits in its parked group and one in a user's folder in that folder, each beside the projects,
 * so their project, project group and Show more stay as they are.
 */
function kitePlace(
  plan: SidebarRevealPlan,
  byId: Readonly<Record<string, SessionSummary>>,
): { plan: SidebarRevealPlan; folder: { hostId: string | null; id: string } | null } {
  const root = rootOf(plan.targetSessionId, byId)
  if (!root) return { plan, folder: null }
  const parked = parkedKind(root)
  if (parked) {
    return {
      plan: {
        ...plan,
        expandCollapsedKeys: parked === 'snoozed' ? [SNOOZED_GROUP] : [],
        expandParentIds:
          parked === 'settled' ? [...plan.expandParentIds, SETTLED_GROUP] : plan.expandParentIds,
        showAllRowsKey: null,
      },
      folder: null,
    }
  }
  if (root.pinnedAt != null) return { plan, folder: null }
  const folderId = folderIdOf(root.id, plan.hostId)
  if (!folderId) return { plan, folder: null }
  const folder = useSessionFoldersStore
    .getState()
    .byHost[hostKey(plan.hostId)]?.find((f) => f.id === folderId)
  return {
    plan: {
      ...plan,
      expandCollapsedKeys: [hostGroup(plan.hostId)],
      showAllRowsKey: null,
    },
    folder: folder?.collapsed ? { hostId: plan.hostId, id: folderId } : null,
  }
}

/** Whether the latest reveal opened this session and found its row (or still looks), once. */
function takeOpenedReveal(sessionId: string): boolean {
  const taken = openedReveal?.sessionId === sessionId && !openedReveal.missed
  openedReveal = null
  return taken
}

export function locateUnavailableMessage(
  reason: SidebarRevealUnavailableReason | 'no-session',
): string {
  switch (reason) {
    case 'no-session':
      return i18n.t('sidebar:nav.locateSessionUnavailable.noSession')
    case 'archived':
      return i18n.t('sidebar:nav.locateSessionUnavailable.archived')
    case 'archived-project':
      return i18n.t('sidebar:nav.locateSessionUnavailable.archivedProject')
    case 'host-filtered':
      return i18n.t('sidebar:nav.locateSessionUnavailable.hostFiltered')
    case 'status-filtered':
      return i18n.t('sidebar:nav.locateSessionUnavailable.statusFiltered')
    case 'unlisted':
      return i18n.t('sidebar:nav.locateSessionUnavailable.unlisted')
    case 'not-found':
      return i18n.t('sidebar:nav.locateSessionUnavailable.notFound')
  }
}

/** Locates the currently focused session in the sidebar, surfacing a clear notice if unavailable. */
export function locateCurrentSession(): RevealSessionOutcome {
  const view = useViewStore.getState()
  const activeSessionId =
    !view.settings.open && view.main.kind === 'session' ? view.main.sessionId : null
  if (!activeSessionId) {
    toast(locateUnavailableMessage('no-session'))
    return { ok: false, reason: 'no-session' }
  }
  const outcome = revealSession(activeSessionId, { source: 'manual' })
  if (!outcome.ok) {
    toast(locateUnavailableMessage(outcome.reason))
  }
  return outcome
}

/**
 * Narrow-selector subscription reporting the active session's locate availability without
 * re-rendering on streaming or background updates of unrelated sessions.
 */
export function useActiveSessionLocateState(): ActiveSessionLocateState {
  const sessionId = useViewStore((s) =>
    !s.settings.open && s.main.kind === 'session' ? s.main.sessionId : null,
  )
  const projects = useProjectsStore((s) => s.projects)
  const tasks = useTasksStore((s) => s.summaries)
  const others = useOtherHosts()
  const hostFilter = useViewStore((s) => s.hostFilter)
  const hostOrder = useViewStore((s) => s.hostOrder)
  const hostWorkspaces = useSettingsStore((s) => s.settings.hostWorkspaces)
  const sessionStatusFilters = useViewStore((s) => s.sessionStatusFilters)
  const hosts = useMemo(
    () => (others.length > 0 ? shownHosts(others, hostFilter, hostOrder, hostWorkspaces) : null),
    [others, hostFilter, hostOrder, hostWorkspaces],
  )
  const away = useMemo(
    () => others.filter((host) => isAway(host.connection)).map((host) => host.id),
    [others],
  )
  const shownBotKey = useBotsStore((s) => shownProjectBotIdsKey(s.byId))
  const shownBotIds = useMemo(() => parseShownProjectBotIds(shownBotKey), [shownBotKey])
  const availability = useSessionsStore((s): SidebarRevealAvailability | 'no-session' => {
    if (!sessionId) return 'no-session'
    return checkSessionRevealAvailability({
      sessionId,
      sessionsById: s.byId,
      childrenOf: (parentId) => childSummaries(s.byId, parentId),
      projects,
      tasks,
      hosts,
      away,
      sessionStatusFilters,
      shownBotIds,
      hostOfPath,
      keys: SIDEBAR_REVEAL_KEYS,
    })
  })
  if (!sessionId || availability === 'no-session') {
    return { sessionId: null, availability: 'no-session' }
  }
  return { sessionId, availability }
}

/**
 * Automatically reveals the active session in the sidebar when `appearance.sidebarAutoFollow` is
 * enabled and the focused session identity changes. Never pops open a collapsed sidebar or leaves
 * Activity view automatically; instead defers the reveal until the Projects sidebar becomes visible.
 */
export function useAutoFollowActiveSession(): void {
  const autoFollow = useSettingsStore((s) => s.settings.appearance.sidebarAutoFollow)
  const settingsLoaded = useSettingsStore((s) => s.loaded)
  const projectsLoaded = useProjectsStore((s) => s.loaded)
  const sessionsLoaded = useSessionsStore((s) => s.loaded)
  const narrow = useNarrowWindow()
  const settingsOpen = useViewStore((s) => s.settings.open)
  const sidebarView = useViewStore((s) => s.sidebarView)
  const sidebarCollapsed = useViewStore((s) => s.sidebarCollapsed)
  const sidebarDrawer = useViewStore((s) => s.sidebarDrawer)
  const sidebarPeek = useViewStore((s) => s.sidebarPeek)
  const mainSessionId = useViewStore((s) => (s.main.kind === 'session' ? s.main.sessionId : null))
  const activeSummaryPresent = useSessionsStore((s) =>
    Boolean(mainSessionId && s.byId[mainSessionId]),
  )
  const activeTaskPresent = useTasksStore((s) => {
    if (!mainSessionId || activeSummaryPresent) return false
    return Object.values(s.summaries).some((task) =>
      allTaskStepSessionIds(task).includes(mainSessionId),
    )
  })
  const targetKnown = activeSummaryPresent || activeTaskPresent

  const sidebarVisible = narrow ? sidebarDrawer : !sidebarCollapsed || sidebarPeek === 'open'
  const ready = settingsLoaded && projectsLoaded && sessionsLoaded

  const lastFollowedRef = useRef<string | null>(null)
  const pendingRef = useRef<string | null>(null)

  useEffect(() => {
    if (!ready) return

    if (!mainSessionId) {
      lastFollowedRef.current = null
      pendingRef.current = null
      return
    }

    if (!autoFollow) {
      lastFollowedRef.current = null
      pendingRef.current = null
      return
    }

    if (lastFollowedRef.current === mainSessionId && pendingRef.current !== mainSessionId) {
      return
    }

    if (settingsOpen || !sidebarVisible || sidebarView !== 'projects') {
      pendingRef.current = mainSessionId
      return
    }

    if (!targetKnown) return

    // Huli: an opened or created session's own reveal already brings it in; a second would
    // restart the scroll and pulse.
    if (takeOpenedReveal(mainSessionId)) {
      pendingRef.current = null
      lastFollowedRef.current = mainSessionId
      return
    }

    const outcome = revealSession(mainSessionId, { source: 'auto' })
    pendingRef.current = null
    if (outcome.ok || outcome.reason !== 'not-found') {
      lastFollowedRef.current = mainSessionId
    }
  }, [ready, autoFollow, mainSessionId, targetKnown, settingsOpen, sidebarVisible, sidebarView])
}
