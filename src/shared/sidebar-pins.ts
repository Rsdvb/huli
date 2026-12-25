import { isGloballyPinned, type PinnableSession } from './session-pin'
import { SIDEBAR_PINS_MODES, type SidebarPinsMode } from './settings'

/** Effective placement of pinned projects, No project groups, sessions, and tasks in the sidebar. */
export type SidebarPinsPlacement = 'byHost' | 'top'

/** Type guard for persisted `appearance.sidebarPins` values. */
export function isSidebarPinsMode(value: unknown): value is SidebarPinsMode {
  return (SIDEBAR_PINS_MODES as readonly unknown[]).includes(value)
}

/** Normalizes a persisted `appearance.sidebarPins` value, defaulting invalid entries to `byHost`. */
export function readSidebarPinsMode(value: unknown): SidebarPinsMode {
  return value === 'global' ? 'global' : 'byHost'
}

/**
 * Whether the sidebar renders per-computer host headings: two or more hosts shown in the By computer
 * arrangement. The Flat arrangement and a single shown host have none.
 */
export function hasMultiHostHeadings(
  hosts: readonly (string | null)[] | null | undefined,
  flat = false,
): boolean {
  return !flat && (hosts?.length ?? 0) > 1
}

/**
 * Resolves where pinned items appear for the currently shown hosts, arrangement (`flat`), and
 * `appearance.sidebarPins` preference:
 * - `'byHost'`: 2+ hosts are shown By computer (`!flat`) and `sidebarPins` is `'byHost'` (pins sit
 *   under each host).
 * - `'top'`: single-host view (`hosts` absent or length <= 1), Flat arrangement (`flat === true`),
 *   or `sidebarPins === 'global'` (pins collect into one top-level Pinned group above the hosts).
 */
export function resolveSidebarPinsPlacement(params: {
  hosts: readonly (string | null)[] | null | undefined
  sidebarPins: SidebarPinsMode
  flat?: boolean
}): SidebarPinsPlacement {
  return hasMultiHostHeadings(params.hosts, params.flat) && params.sidebarPins !== 'global'
    ? 'byHost'
    : 'top'
}

/**
 * Whether pinned items sit under each host's heading rather than together above the projects.
 * Supports both 2-arg callers (`(hosts, flat)` or `(hosts, sidebarPins)`) and 3-arg callers
 * (`(hosts, flat, sidebarPinsOrGlobalPins)`).
 */
export function pinsUnderHostHeadings(
  hosts: readonly (string | null)[] | null | undefined,
  flatOrPins?: SidebarPinsMode | boolean,
  sidebarPins?: SidebarPinsMode | boolean,
): boolean {
  if (sidebarPins !== undefined) {
    const globalPins = typeof sidebarPins === 'boolean' ? sidebarPins : sidebarPins === 'global'
    return hasMultiHostHeadings(hosts, Boolean(flatOrPins)) && !globalPins
  }
  if (typeof flatOrPins === 'string') {
    return hasMultiHostHeadings(hosts, false) && flatOrPins !== 'global'
  }
  return hasMultiHostHeadings(hosts, Boolean(flatOrPins))
}

/**
 * Whether changing `appearance.sidebarPins` should expand the top-level Pinned group so a stale
 * collapsed state from an earlier run never hides pins the user just moved to the top.
 */
export function shouldAutoExpandPinnedGroup(
  previous: SidebarPinsMode,
  next: SidebarPinsMode,
): boolean {
  return previous !== 'global' && next === 'global'
}

export interface SidebarPinProjectItem {
  path: string
  pinnedAt?: number | null
  archivedAt?: number | null
}

export interface SidebarPinSessionItem extends PinnableSession {
  id: string
  archivedAt?: number | null
  projectPath: string
  projectOwner?: string | null
}

export interface SidebarPinTaskItem {
  id: string
  pinnedAt?: number | null
  archivedAt?: number | null
  projectPath: string
}

export interface SidebarHostPinBucket<
  TProject extends SidebarPinProjectItem,
  TSession extends SidebarPinSessionItem,
  TTask extends SidebarPinTaskItem,
> {
  hostId: string | null
  projects: TProject[]
  noProjectPinned: boolean
  sessions: TSession[]
  tasks: TTask[]
}

export interface SidebarPinsLayout<
  TProject extends SidebarPinProjectItem,
  TSession extends SidebarPinSessionItem,
  TTask extends SidebarPinTaskItem,
> {
  placement: SidebarPinsPlacement
  /** Populated when `placement === 'top'`; empty when `placement === 'byHost'`. */
  top: {
    projects: TProject[]
    noProjectHosts: (string | null)[]
    sessions: TSession[]
    tasks: TTask[]
  }
  /** Populated per shown host when `placement === 'byHost'`; empty buckets when `placement === 'top'`. */
  byHost: SidebarHostPinBucket<TProject, TSession, TTask>[]
}

/**
 * Partitions visible pinned projects, No project groups, globally pinned sessions, and pinned tasks
 * into either the top-level Pinned group (`placement === 'top'`) or each host's pinned section
 * (`placement === 'byHost'`), consistently excluding archived projects and sessions/tasks inside
 * archived projects.
 */
export function partitionSidebarPins<
  TProject extends SidebarPinProjectItem,
  TSession extends SidebarPinSessionItem,
  TTask extends SidebarPinTaskItem,
>(params: {
  hosts: readonly (string | null)[] | null | undefined
  sidebarPins: SidebarPinsMode
  flat?: boolean
  projects: readonly TProject[]
  sessions: readonly TSession[]
  tasks?: readonly TTask[]
  pinnedNoProjectHosts?: readonly (string | null)[]
  hostOfPath: (path: string) => string | null
  hostOfSession: (session: TSession) => string | null
  isSessionInArchivedProject: (session: TSession) => boolean
  isPathInArchivedProject: (path: string) => boolean
}): SidebarPinsLayout<TProject, TSession, TTask> {
  const shownHosts = params.hosts && params.hosts.length > 0 ? params.hosts : [null]
  const shownHostSet = new Set<string | null>(shownHosts)
  const placement = resolveSidebarPinsPlacement({
    hosts: params.hosts,
    sidebarPins: params.sidebarPins,
    flat: params.flat,
  })

  const visibleProjects = params.projects.filter(
    (project) =>
      project.pinnedAt != null &&
      project.archivedAt == null &&
      shownHostSet.has(params.hostOfPath(project.path)),
  )
  const visibleNoProjectHosts = (params.pinnedNoProjectHosts ?? []).filter((hostId) =>
    shownHostSet.has(hostId),
  )
  const visibleSessions = params.sessions.filter(
    (session) =>
      session.archivedAt == null &&
      isGloballyPinned(session) &&
      shownHostSet.has(params.hostOfSession(session)) &&
      !params.isSessionInArchivedProject(session),
  )
  const visibleTasks = (params.tasks ?? []).filter(
    (task) =>
      task.pinnedAt != null &&
      task.archivedAt == null &&
      shownHostSet.has(params.hostOfPath(task.projectPath)) &&
      !params.isPathInArchivedProject(task.projectPath),
  )

  if (placement === 'top') {
    return {
      placement,
      top: {
        projects: visibleProjects,
        noProjectHosts: visibleNoProjectHosts,
        sessions: visibleSessions,
        tasks: visibleTasks,
      },
      byHost: shownHosts.map((hostId) => ({
        hostId,
        projects: [],
        noProjectPinned: false,
        sessions: [],
        tasks: [],
      })),
    }
  }

  const noProjectSet = new Set<string | null>(visibleNoProjectHosts)
  return {
    placement,
    top: {
      projects: [],
      noProjectHosts: [],
      sessions: [],
      tasks: [],
    },
    byHost: shownHosts.map((hostId) => ({
      hostId,
      projects: visibleProjects.filter((project) => params.hostOfPath(project.path) === hostId),
      noProjectPinned: noProjectSet.has(hostId),
      sessions: visibleSessions.filter((session) => params.hostOfSession(session) === hostId),
      tasks: visibleTasks.filter((task) => params.hostOfPath(task.projectPath) === hostId),
    })),
  }
}
