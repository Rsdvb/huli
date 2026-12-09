import { useCallback, useDeferredValue, useMemo, useState, type KeyboardEvent } from 'react'
import { Add01Icon, ArrowRight01Icon, MoreHorizontalIcon } from '@hugeicons/core-free-icons'
import { AnimatePresence } from 'motion/react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import type { AgentStatus, Project, SessionSortMode } from '@shared/agent-host'
import { newSession } from '@renderer/app/actions'
import { retryHostState } from '@renderer/app/bootstrap'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from '@renderer/components/ui/context-menu'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@renderer/components/ui/dropdown-menu'
import { Button } from '@renderer/components/ui/button'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@renderer/components/ui/hover-card'
import { Skeleton } from '@renderer/components/ui/skeleton'
import { toast } from '@renderer/components/ui/toast'
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip'
import { HostSwitchBar } from '@renderer/features/account/host-switch'
import { Glyph } from '@renderer/features/shell/glyph'
import { NO_PROJECT_ICON } from '@renderer/features/shell/no-project-icon'
import { ProjectMark } from '@renderer/features/shell/project-icon'
import { UpdateCardView } from '@renderer/features/updates/update-card'
import { FleetSidebarCard } from '@renderer/features/updates/fleet-sidebar-card'
import { NoticeCard } from '@renderer/features/updates/update-notice'
import { useUpdates } from '@renderer/features/updates/use-updates'
import { errorMessage, hostAt } from '@renderer/lib/host'
import { hostOfPath, hostPath } from '@renderer/lib/host-paths'
import { cn } from '@renderer/lib/utils'
import { useSameList } from '@renderer/lib/use-same-list'
import { useFleetSidebarSummary } from '@renderer/stores/fleet-updates'
import { loadProjectRepositories } from '@renderer/stores/git'
import { isMultiRepoProject, isProjectRepository } from '@renderer/stores/project-repos'
import { isAway, shownHosts, useOtherHost, useOtherHosts } from '@renderer/stores/hosts'
import { useInsecureState } from '@renderer/stores/insecure-notice'
import {
  activeProjects,
  canReorderPinnedProjects,
  canSortNoProjectSessions,
  findProjectForPath,
  isProjectArchived,
  isSessionInArchivedProject,
  noProjectKey,
  noProjectPinned,
  pinnedFolderKey,
  pinnedFolders,
  pinnedProjectOrder,
  projectFolders,
  projectSessionSort,
  reorderPinnedProjectOrder,
  useProjectsStore,
} from '@renderer/stores/projects'
import {
  compareSidebarRows,
  byPin,
  hasNoProjectSessions,
  hostGroup,
  hostOfSession,
  hostsWithNoProjectSessions,
  keepSameNodes,
  noProjectGroup,
  pinnedSummaries,
  pinnedTree,
  projectGroupSummaries,
  projectSessionTree,
  sessionTree,
  sidebarRows,
  sidebarTabStop,
  type SessionNode,
  type SidebarRow,
  type SidebarTabStop,
  useSessionsStore,
} from '@renderer/stores/sessions'
import { listedTasks, pinnedTasks, useTasksStore } from '@renderer/stores/tasks'
import { botsOn, useBotsStore } from '@renderer/stores/bots'
import {
  openAgentSettings,
  openSettings,
  PINNED_GROUP,
  showAllRows,
  THIS_COMPUTER,
  useViewStore,
} from '@renderer/stores/view'
import { dismissSignIn } from '@renderer/stores/sign-in-notice'
import { StarCard } from '@renderer/features/github-star/star-prompts'
import { IdleBotsCard } from '@renderer/features/bots/idle-bots-card'
import { useIdleBots } from '@renderer/features/bots/use-idle-bots'
import { useUngroupDrop } from '@renderer/features/session-folders/drag'
import { SessionFolderDialogs } from '@renderer/features/session-folders/folder-dialogs'
import { FolderSection } from '@renderer/features/session-folders/folder-section'
import { useUnfoldered } from '@renderer/features/session-folders/store'
import { projectNameHints } from '@renderer/features/session/project-names'
import { ActivityView } from './activity-view'
import { AddProjectButton, HostAddButton } from './add-project'
import { ArchiveProjectDialog } from './archive-project'
import { EditProjectDialog } from './edit-project'
import { BotsGroup, HostBots } from './bot-group'
import { HostEmpty, HostFilterBar, HostHeading, HostStateText, NeedsYouGroup } from './host-groups'
import { useHostLabel } from './host-label'
import { RemoteHostPill } from './host-pill'
import { resolveRemoteHostPill, showsHostAcrossHosts } from './host-pill-model'
import { ImportSessionsDialog } from './import-sessions'
import { InsecureCard } from './insecure-card'
import { RemoteOfferCard } from './remote-offer-card'
import { useRemoteOffer } from './use-remote-offer'
import { usesModelProviders } from '@renderer/features/agents/readiness'
import { signInLabel, useNotices } from './notices'
import { SignInEndCard } from './sign-in-end-card'
import { SignInAgentMark, SignInMarkStack } from './sign-in-mark'
import { NoProjectMenuItems, ProjectMenuItems } from './project-menu'
import { ProjectReposCard, ProjectRepoSummaryBadge } from './project-repos-card'
import { RemoveProjectDialog } from './remove-project'
import { GroupRenameHints } from './rename-hints'
import { RenameScope } from './rename-scope'
import { collapsedFolderStatus, folderStatusText } from './folder-status'
import { limitRows, rowInSight, ROWS_SHOWN, sightIds } from './row-limit'
import { hasSessionIndicator } from './row-status'
import { RowEnd, SessionIndicator } from './session-indicator'
import { SessionRow } from './session-row'
import { rowHolds, useRowWindow } from './row-window'
import { sidePointer } from './side-pointer'
import { SortableGroup, SortableList } from './sortable-list'
import { TaskRow } from './task-row'
import { useRowGroup, type RowGroup } from './row-drag'
import { ParkedGroup } from './parked-group'

/**
 * The sidebar's list under its menu, in App Shell's look: Pinned, then No project and the projects
 * as folders holding their sessions; with other hosts, Needs you and each host's projects
 * under its heading.
 */
export function SidebarList() {
  const { t } = useTranslation(['sidebar', 'common'])
  const projects = useProjectsStore((s) => s.projects)
  const visibleProjects = useMemo(() => activeProjects(projects), [projects])
  const noProjects = useProjectsStore((s) => s.noProjects)
  const projectsLoaded = useProjectsStore((s) => s.loaded)
  const sessionsLoaded = useSessionsStore((s) => s.loaded)
  const loaded = projectsLoaded && sessionsLoaded
  const loadError = useProjectsStore((s) => s.error)
  const sessionsError = useSessionsStore((s) => s.error)
  // Every project stays listed, with sessions or without, until it is removed from its menu; the
  // list follows its Tab stop, and each group follows its own sessions.
  const tasks = useTasksStore((s) => s.summaries)
  const main = useViewStore((s) => s.main)
  const sidebarView = useViewStore((s) => s.sidebarView)
  const collapsedProjects = useViewStore((s) => s.collapsedProjects)
  const expandedParents = useViewStore((s) => s.expandedParents)
  const others = useOtherHosts()
  const hostFilter = useViewStore((s) => s.hostFilter)
  const hostOrder = useViewStore((s) => s.hostOrder)
  // With other hosts, the list groups by host; with none, it is as it always was.
  const hosts = useMemo(
    () => (others.length > 0 ? shownHosts(others, hostFilter, hostOrder) : null),
    [others, hostFilter, hostOrder],
  )
  const away = useMemo(
    () => others.filter((host) => isAway(host.connection)).map((host) => host.id),
    [others],
  )
  // The list has one Tab stop, chosen from the store so a hidden shown row leaves it to a header.
  const stopKey = useSessionsStore((s) =>
    tabStopKey(
      sidebarTabStop(
        { main, collapsedProjects, expandedParents, hosts, away },
        s.byId,
        projects,
        tasks,
        noProjects,
      ),
    ),
  )
  const stop = useMemo(() => tabStopOf(stopKey), [stopKey])
  // One dialog each serves every project; they mount the first time a project asks for them.
  const [importing, setImporting] = useState<{ project: Project; open: boolean } | null>(null)
  const [editing, setEditing] = useState<{ path: string; open: boolean } | null>(null)
  const [archiving, setArchiving] = useState<{ project: Project; open: boolean } | null>(null)
  const [removing, setRemoving] = useState<{ project: Project; open: boolean } | null>(null)
  const importSessions = (project: Project) => setImporting({ project, open: true })
  const editProject = (project: Project) => setEditing({ path: project.path, open: true })
  const archiveProject = (project: Project) => setArchiving({ project, open: true })
  const removeProject = (project: Project) => setRemoving({ project, open: true })
  const editingProject = editing
    ? (projects.find((item) => item.path === editing.path) ?? null)
    : null

  return (
    <div ref={sidePointer} className="kettu-side-list" role="presentation" onKeyDown={moveRowFocus}>
      <HostSwitchBar />
      <div
        role="group"
        aria-label={t('nav.sessions')}
        className={cn(
          'flex flex-col',
          loaded &&
            'motion-safe:animate-in motion-safe:fade-in motion-safe:animation-duration-(--duration-base)',
        )}
      >
        {!loaded && (loadError || sessionsError) ? (
          <div className="ui-as-side__empty mt-4 flex flex-col items-start gap-2">
            <p>{loadError ? t('nav.unavailable') : t('nav.sessionsUnavailable')}</p>
            <Button variant="outline" size="xs" onClick={() => void retryHostState()}>
              {t('common:actions.retry')}
            </Button>
          </div>
        ) : !loaded ? (
          // A group's label and its rows at their real sizes, so nothing moves as they arrive.
          <div className="ui-as-side__group">
            <span className="ui-as-side__label">
              <Skeleton className="h-3 w-16" />
            </span>
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex h-[30px] items-center gap-2 px-1.5">
                <Skeleton className="size-4 rounded-sm" />
                <Skeleton className="h-3" style={{ width: `${55 + ((i * 17) % 30)}%` }} />
              </div>
            ))}
          </div>
        ) : sidebarView === 'activity' ? (
          <ActivityView />
        ) : hosts ? (
          <>
            <HostFilterBar hosts={hosts} />
            <NeedsYouGroup hosts={hosts} away={away} />
            {/* 仅选中单台主机时，Bots 独立成组且项目区隐藏冗余主机头，直接回退为标准 Projects 分组。 */}
            {hosts.length === 1 && (
              <BotsGroup hostId={hosts[0]} away={hosts[0] !== null && away.includes(hosts[0])} />
            )}
            <PinnedGroup
              projects={visibleProjects}
              allProjects={projects}
              stop={stop}
              hosts={hosts}
              away={away}
              onEdit={editProject}
              onImport={importSessions}
              onArchive={archiveProject}
              onRemove={removeProject}
            />
            {hosts.length === 1 ? (
              <>
                <FolderSection hostId={hosts[0]} at="above" stop={stop} />
                <SingleHostProjects
                  hostId={hosts[0]}
                  projects={visibleProjects}
                  stop={stop}
                  onEdit={editProject}
                  onImport={importSessions}
                  onArchive={archiveProject}
                  onRemove={removeProject}
                />
                <FolderSection hostId={hosts[0]} at="below" stop={stop} />
              </>
            ) : (
              <SortableList
                className="kettu-side-hosts"
                onMove={(from, to) => moveHost(hosts, from, to)}
                onPress={toggleGroup}
              >
                {hosts.map((hostId, index) => (
                  <HostSection
                    key={hostId ?? THIS_COMPUTER}
                    hostId={hostId}
                    index={index}
                    projects={visibleProjects}
                    stop={stop}
                    onEdit={editProject}
                    onImport={importSessions}
                    onArchive={archiveProject}
                    onRemove={removeProject}
                  />
                ))}
              </SortableList>
            )}
            <ParkedGroup kind="snoozed" stop={stop} hosts={hosts} />
            <ParkedGroup kind="settled" stop={stop} hosts={hosts} />
          </>
        ) : (
          <>
            <BotsGroup />
            <PinnedGroup
              projects={visibleProjects}
              allProjects={projects}
              stop={stop}
              onEdit={editProject}
              onImport={importSessions}
              onArchive={archiveProject}
              onRemove={removeProject}
            />
            <FolderSection hostId={null} at="above" stop={stop} />
            <SingleHostProjects
              hostId={null}
              projects={visibleProjects}
              stop={stop}
              onEdit={editProject}
              onImport={importSessions}
              onArchive={archiveProject}
              onRemove={removeProject}
            />
            <FolderSection hostId={null} at="below" stop={stop} />
            <ParkedGroup kind="snoozed" stop={stop} />
            <ParkedGroup kind="settled" stop={stop} />
          </>
        )}
      </div>
      <SessionFolderDialogs />
      {importing && (
        <ImportSessionsDialog
          project={importing.project}
          open={importing.open}
          onOpenChange={(open) => setImporting({ ...importing, open })}
        />
      )}
      {editing && editingProject && (
        <EditProjectDialog
          project={editingProject}
          open={editing.open}
          onOpenChange={(open) => setEditing(open ? editing : { ...editing, open: false })}
          onRequestRemove={removeProject}
        />
      )}
      {archiving && (
        <ArchiveProjectDialog
          project={archiving.project}
          open={archiving.open}
          onOpenChange={(open) => setArchiving({ ...archiving, open })}
        />
      )}
      {removing && (
        <RemoveProjectDialog
          project={removing.project}
          open={removing.open}
          onOpenChange={(open) => setRemoving({ ...removing, open })}
        />
      )}
    </div>
  )
}

/** Whether `hostId` has a session started with No project that the list shows. */
function useHasNoProjectSessions(hostId: string | null): boolean {
  return useSessionsStore((s) => hasNoProjectSessions(s.byId, hostId))
}

/** `hosts` with the one at `from` moved to `to`, kept as this window's order. */
function moveHost(hosts: readonly (string | null)[], from: number, to: number): void {
  const order = hosts.map((hostId) => hostId ?? THIS_COMPUTER)
  const [moved] = order.splice(from, 1)
  order.splice(to, 0, moved!)
  useViewStore.setState({ hostOrder: order })
}

/**
 * A host's projects outside Pinned, in the order it keeps; a host that keeps one lets them be
 * dragged within its list, and an older one does not.
 */
function ProjectList({
  projects,
  stop,
  onEdit,
  onImport,
  onArchive,
  onRemove,
  hostId = null,
  away = false,
}: {
  projects: readonly Project[]
  stop: SidebarTabStop | null
  onEdit: (project: Project) => void
  onImport: (project: Project) => void
  onArchive: (project: Project) => void
  onRemove: (project: Project) => void
  hostId?: string | null
  away?: boolean
}) {
  const shown = projects.filter((project) => project.pinnedAt == null)
  const movable = !away && shown.length > 1 && shown.every((p) => p.order !== undefined)
  const move = (from: number, to: number) => {
    const order = shown.map((project) => project.path)
    const [path] = order.splice(from, 1)
    order.splice(to, 0, path!)
    useProjectsStore
      .getState()
      .move(path!, order[to + 1] ?? null)
      .catch((error: unknown) => toast(errorMessage(error), undefined, { tone: 'warning' }))
  }
  return (
    <SortableList onMove={move} onPress={toggleGroup}>
      {shown.map((project, index) => (
        <SortableGroup
          key={project.path}
          id={project.path}
          index={index}
          disabled={!movable}
          chip={project.name}
        >
          {(handleRef) => (
            <ProjectGroup
              project={project}
              stop={stop}
              onEdit={onEdit}
              onImport={onImport}
              onArchive={onArchive}
              onRemove={onRemove}
              hostId={hostId}
              away={away}
              handleRef={handleRef}
            />
          )}
        </SortableGroup>
      ))}
    </SortableList>
  )
}

/**
 * 单主机视图（无其他主机，或筛选为指定单台电脑）下的项目分组：
 * 隐藏冗余主机标题，直接展示标准 Projects 标题行；远端主机非在线时右侧以轻量状态文本替代添加按钮。
 */
function SingleHostProjects({
  hostId,
  projects,
  stop,
  onEdit,
  onImport,
  onArchive,
  onRemove,
}: {
  hostId: string | null
  projects: readonly Project[]
  stop: SidebarTabStop | null
  onEdit: (project: Project) => void
  onImport: (project: Project) => void
  onArchive: (project: Project) => void
  onRemove: (project: Project) => void
}) {
  const { t } = useTranslation('sidebar')
  const remoteHost = useOtherHost(hostId)
  const away = isAway(remoteHost?.connection ?? null)
  const own = useMemo(
    () => projects.filter((project) => hostOfPath(project.path) === hostId),
    [projects, hostId],
  )
  const scratch = useHasNoProjectSessions(hostId)
  const pinned = useProjectsStore((s) => noProjectPinned(s.noProjects, hostId))
  const showState = remoteHost !== null && remoteHost.connection.state !== 'online'
  return (
    <div className="ui-as-side__group" role="group" aria-label={t('nav.projects')}>
      <div className="ui-as-side__label kettu-projects-label">
        <span>{t('nav.projects')}</span>
        {showState ? (
          <span className="kettu-projects-state">
            <HostStateText host={remoteHost} />
          </span>
        ) : (
          !away && <AddProjectButton hostId={hostId} />
        )}
      </div>
      {own.length === 0 &&
        !scratch &&
        (hostId === null ? (
          <span className="ui-as-side__empty">{t('nav.empty')}</span>
        ) : (
          <HostEmpty />
        ))}
      {!pinned && (
        <ProjectGroup
          project={null}
          stop={stop}
          onEdit={onEdit}
          onImport={onImport}
          onArchive={onArchive}
          onRemove={onRemove}
          hostId={hostId}
          away={away}
        />
      )}
      <ProjectList
        projects={own}
        stop={stop}
        onEdit={onEdit}
        onImport={onImport}
        onArchive={onArchive}
        onRemove={onRemove}
        hostId={hostId}
        away={away}
      />
    </div>
  )
}

/** 多机视图下某台主机的完整分组（含可折叠主机头、该机 Bots、无项目组与项目列表）。 */
function HostSection({
  hostId,
  index,
  projects,
  stop,
  onEdit,
  onImport,
  onArchive,
  onRemove,
}: {
  hostId: string | null
  index: number
  projects: readonly Project[]
  stop: SidebarTabStop | null
  onEdit: (project: Project) => void
  onImport: (project: Project) => void
  onArchive: (project: Project) => void
  onRemove: (project: Project) => void
}) {
  const away = isAway(useOtherHost(hostId)?.connection ?? null)
  const own = projects.filter((project) => hostOfPath(project.path) === hostId)
  const scratch = useHasNoProjectSessions(hostId)
  const pinned = useProjectsStore((s) => noProjectPinned(s.noProjects, hostId))
  const key = hostGroup(hostId)
  const open = useViewStore((s) => !s.collapsedProjects[key])
  const label = useHostLabel(hostId)
  const hasBots = useBotsStore((s) => botsOn(s.byId, s.homes, hostId).length > 0)
  return (
    <SortableGroup
      id={key}
      index={index}
      disabled={false}
      as="section"
      label={label}
      className="ui-as-side__group"
    >
      {(handleRef) => (
        <>
          <div className="kettu-host-head">
            <HostHeading
              hostId={hostId}
              open={open}
              stop={stop}
              onToggle={() => toggleGroup(key)}
              handleRef={handleRef}
            />
            {!away && <HostAddButton hostId={hostId} hostName={label} />}
          </div>
          {open && (
            <>
              <HostBots hostId={hostId} away={away} />
              <FolderSection hostId={hostId} at="above" stop={stop} />
              {!pinned && (
                <ProjectGroup
                  project={null}
                  stop={stop}
                  onEdit={onEdit}
                  onImport={onImport}
                  onArchive={onArchive}
                  onRemove={onRemove}
                  hostId={hostId}
                  away={away}
                />
              )}
              <ProjectList
                projects={own}
                stop={stop}
                onEdit={onEdit}
                onImport={onImport}
                onArchive={onArchive}
                onRemove={onRemove}
                hostId={hostId}
                away={away}
              />
              {own.length === 0 && !scratch && !hasBots && <HostEmpty hostId={hostId} />}
              <FolderSection hostId={hostId} at="below" stop={stop} />
            </>
          )}
        </>
      )}
    </SortableGroup>
  )
}

/**
 * A project's folder and its sessions and tasks, the latest first, or with a null project the
 * sessions started with No project on `hostId`, if any. An offline host's offer nothing to start.
 */
function ProjectGroup({
  project,
  stop,
  onEdit,
  onImport,
  onArchive,
  onRemove,
  hostId = null,
  away = false,
  showHost = false,
  handleRef,
}: {
  project: Project | null
  stop: SidebarTabStop | null
  onEdit: (project: Project) => void
  onImport: (project: Project) => void
  onArchive: (project: Project) => void
  onRemove: (project: Project) => void
  hostId?: string | null
  away?: boolean
  showHost?: boolean
  /** Where a drag picks the folder up, when its list can be reordered. */
  handleRef?: (element: Element | null) => void
}) {
  const key = project?.path ?? noProjectGroup(hostId)
  const { t } = useTranslation('sidebar')
  const name = project?.name ?? t('project.noProject')
  const allProjects = useProjectsStore((s) => s.projects)
  const visibleProjects = useMemo(() => activeProjects(allProjects), [allProjects])
  // What tells the project from another of the same display name, as New session's project menu shows it.
  const hint = useMemo(
    () => (project ? projectNameHints(visibleProjects).get(project.path) : undefined),
    [visibleProjects, project],
  )
  const remoteHost = useOtherHost(hostId)
  // 多机置顶项目与置顶会话保持一致：本机免标，仅远端展示 OS 图标轻胶囊。
  const remoteHostPill = resolveRemoteHostPill({
    showHost,
    hostId,
    remoteHost,
    away,
  })
  const open = useViewStore((s) => !s.collapsedProjects[key])
  const allShown = useViewStore((s) => !!s.allRowsShown[key])
  // Show more renders up to every row of the group: drawn after the click's frame, in pieces.
  const allRowsDrawn = useDeferredValue(allShown)
  const [moreOpen, setMoreOpen] = useState(false)
  const [moreMounted, setMoreMounted] = useState(false)
  if (moreOpen && !moreMounted) setMoreMounted(true)
  const [menuOpen, setMenuOpen] = useState(false)
  const [menuMounted, setMenuMounted] = useState(false)
  if (menuOpen && !menuMounted) setMenuMounted(true)
  const [reposCardOpen, setReposCardOpen] = useState(false)
  const [reposCardMounted, setReposCardMounted] = useState(false)
  if (reposCardOpen && !reposCardMounted) setReposCardMounted(true)
  const multiRepo = !!project && isMultiRepoProject(project)
  const noProject = useProjectsStore((s) =>
    project ? undefined : s.noProjects[noProjectKey(hostId)],
  )
  const projectPath = project?.path ?? null
  const folders = useMemo(() => (project ? projectFolders(project) : []), [project])
  const summaries = useSessionsStore(
    useSameList((s) => projectGroupSummaries(s.byId, project, hostId, allProjects)),
  )
  // Huli: a session in one of the user's folders shows there instead; the header takes it back.
  const listed = useUnfoldered(summaries, hostId)
  const [ungroupTarget, ungroupOver] = useUngroupDrop(key, hostId)
  // The row is both where a dragged session leaves its folder and the handle that moves the group.
  const rowRef = useCallback(
    (element: Element | null) => {
      ungroupTarget(element)
      handleRef?.(element)
    },
    [ungroupTarget, handleRef],
  )
  const tree = useKeptNodes(
    useMemo(() => {
      const subset = Object.fromEntries(listed.map((x) => [x.id, x]))
      return project
        ? projectSessionTree(subset, project, allProjects)
        : sessionTree(subset, null, hostId)
    }, [listed, project, allProjects, hostId]),
  )
  const tasks = useTasksStore(useShallow((s) => (project ? listedTasks(s.summaries, folders) : [])))
  // Kettu's sort modes; Kite's dragged order is the `custom` one (an older order reads as it).
  const sortMode: SessionSortMode = project
    ? projectSessionSort(project)
    : (noProject?.sessionSort ?? (noProject?.sessionOrder ? 'custom' : 'activity'))
  const order = project ? project.sessionOrder : noProject?.sessionOrder
  const rows = useMemo(
    () =>
      sidebarRows(tree, tasks, () => 0).sort(
        compareSidebarRows(sortMode, order ?? undefined, 'top'),
      ),
    [tree, tasks, sortMode, order],
  )
  const persistSort = useCallback(
    (nextSort: SessionSortMode, nextOrder?: readonly string[]) => {
      const store = useProjectsStore.getState()
      const promise = projectPath
        ? store.setProjectSessionSort(projectPath, nextSort, nextOrder)
        : store.setNoProjectSessionSort(hostId, nextSort, nextOrder)
      promise.catch((error: unknown) => toast(errorMessage(error), undefined, { tone: 'warning' }))
    },
    [projectPath, hostId],
  )
  const handleSortChange = useCallback(
    (nextSort: SessionSortMode) => {
      if (nextSort === 'custom' && (!order || order.length === 0)) {
        persistSort(
          'custom',
          rows.map((row) => row.id),
        )
      } else {
        persistSort(nextSort)
      }
    },
    [order, persistSort, rows],
  )
  const rowIds = useMemo(() => rows.map((row) => row.id), [rows])
  useRowGroup(
    useMemo(
      (): RowGroup => ({
        key,
        kind: project ? 'project' : 'noProject',
        hostId,
        path: projectPath,
        folderId: null,
        name,
        rows: rowIds,
        order,
        away,
        missing: !!project?.missing,
      }),
      [key, project, hostId, projectPath, name, rowIds, order, away],
    ),
  )
  const folderSummary = useMemo(
    () => collapsedFolderStatus(tree, { collapsed: !open, away, tasks }),
    [tree, open, away, tasks],
  )
  const folderLabel = folderSummary ? folderStatusText(t, folderSummary.counts) : undefined
  const ownIds = useMemo(() => sightIds(rows), [rows])
  const shownId = useViewStore((s) => {
    const id =
      s.main.kind === 'session' ? s.main.sessionId : s.main.kind === 'task' ? s.main.taskId : null
    return id !== null && ownIds.has(id) ? id : null
  })
  const limited = limitRows(rows, allRowsDrawn, (row) => rowInSight(row, shownId))
  const tabStopId = stop?.kind === 'session' ? stop.id : null
  const { parts, attach, onFocus, onBlur } = useRowWindow(
    limited.rows,
    (row) => rowHolds(row, tabStopId) || rowHolds(row, shownId),
  )
  if (!project && tree.length === 0) return null
  const toggle = () => toggleGroup(key)
  const groupStop = stop?.kind === 'group' && stop.key === key
  const newLabel = project ? t('project.newSessionIn', { name }) : t('project.newSessionNoProject')
  const canStart = !project?.missing && !away
  const hasEndContent =
    Boolean(remoteHostPill) ||
    (multiRepo && Boolean(project)) ||
    Boolean(folderSummary && hasSessionIndicator(folderSummary.row, null))

  const row = (
    <button
      ref={rowRef}
      type="button"
      data-sidebar-row=""
      data-sidebar-group={key}
      tabIndex={groupStop ? 0 : -1}
      aria-expanded={open}
      data-drop={ungroupOver || undefined}
      onClick={(event) => {
        // A drag that ends on the row clicks it; its list folds it then, if it was a press.
        if (!event.defaultPrevented) toggle()
      }}
      onKeyDown={(event) => {
        // A row being dragged from the keyboard moves with the arrows instead.
        if (event.defaultPrevented) return
        // The context menu key opens the More menu, the row's menu for the keyboard.
        if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
          event.preventDefault()
          setMoreOpen(true)
        } else if (event.key === 'ArrowRight' && !open) toggle()
        else if (event.key === 'ArrowLeft' && open) toggle()
      }}
      className={cn(
        'ui-as-side__item ui-as-chat-folder',
        (project?.missing || away) && 'text-(--faint)!',
      )}
    >
      {!project ? (
        <Glyph icon={NO_PROJECT_ICON} />
      ) : (
        <ProjectMark
          icon={project.icon}
          open={open}
          repo={isProjectRepository(project)}
          folderSize={18}
        />
      )}
      <span className="ui-as-side__text">
        {name}
        {hint && <span className="ml-1.5 text-(--faint)">{hint}</span>}
      </span>
      {project?.missing && (
        <span className="shrink-0 text-[12px] text-(--faint)">{t('project.missing')}</span>
      )}
      {/* On hover a small arrow after the name: right when closed, down when open. */}
      <span className="ui-as-chat-folder__arrow" aria-hidden>
        <Glyph icon={ArrowRight01Icon} size={13} />
      </span>
      <RowEnd empty={!hasEndContent}>
        {remoteHostPill && <RemoteHostPill host={remoteHostPill} />}
        {multiRepo && project && <ProjectRepoSummaryBadge project={project} />}
        {folderSummary && (
          <SessionIndicator
            status={folderSummary.row}
            expiring={null}
            label={folderLabel}
            collapseEmpty={Boolean(remoteHostPill) || (multiRepo && Boolean(project))}
          />
        )}
      </RowEnd>
    </button>
  )
  const tooltip = project ? (
    <TooltipContent side="right" className="max-w-sm">
      <span className="flex flex-col gap-1">
        <span className="font-mono break-all">
          {folders.length > 1 ? (
            <span className="flex flex-col gap-0.5">
              {folders.map((folder) => (
                <span key={folder}>{hostPath(folder)}</span>
              ))}
            </span>
          ) : (
            hostPath(project.path)
          )}
        </span>
        {folderLabel && <span>{folderLabel}</span>}
      </span>
    </TooltipContent>
  ) : (
    <TooltipContent side="right">
      {folderLabel ? (
        <span className="flex flex-col gap-1">
          <span>{t('project.noProjectTooltip')}</span>
          <span>{folderLabel}</span>
        </span>
      ) : (
        t('project.noProjectTooltip')
      )}
    </TooltipContent>
  )
  const pin = async (pinned: boolean) => {
    try {
      await hostAt(hostId, 'projects.pin', { path: projectPath, pinned })
      if (hostId !== null) {
        const currentOrder = pinnedProjectOrder(useProjectsStore.getState().noProjects)
        if (currentOrder) {
          const nextOrder = pinned
            ? [...currentOrder.filter((entry) => entry !== key), key]
            : currentOrder.filter((entry) => entry !== key)
          if (
            nextOrder.length !== currentOrder.length ||
            nextOrder.some((entry, index) => entry !== currentOrder[index])
          ) {
            void useProjectsStore
              .getState()
              .setPinnedProjectOrder(nextOrder)
              .catch(() => {})
          }
        }
      }
      const group = pinned ? PINNED_GROUP : hostGroup(hostId)
      if (useViewStore.getState().collapsedProjects[group]) toggleGroup(group)
      // The row moved between groups, so it is a new element; focus follows it there.
      requestAnimationFrame(() => {
        if (document.activeElement !== document.body) return
        document.querySelector<HTMLElement>(`[data-sidebar-group="${CSS.escape(key)}"]`)?.focus()
      })
    } catch (error) {
      toast(errorMessage(error), undefined, { tone: 'warning' })
    }
  }
  // Huli: how its sessions go, after the pin (group-order-menu.tsx); the menus mount once opened.
  const menuItems =
    menuMounted || moreMounted ? (
      project ? (
        <ProjectMenuItems
          project={project}
          away={away}
          onEdit={() => onEdit(project)}
          onPin={pin}
          onSortChange={handleSortChange}
          onImport={() => onImport(project)}
          onArchive={() => onArchive(project)}
          onRemove={() => onRemove(project)}
        />
      ) : (
        <NoProjectMenuItems
          hostId={hostId}
          pinned={noProject ? noProject.pinnedAt !== null : undefined}
          sortMode={sortMode}
          canSort={canSortNoProjectSessions(noProject)}
          away={away}
          onPin={pin}
          onSortChange={handleSortChange}
        />
      )
    ) : null

  return (
    <>
      <div
        className="ui-as-chat-folder-row"
        data-has-tools=""
        data-menu={moreOpen || menuOpen || undefined}
        data-row-group-head={key}
      >
        <ContextMenu
          onOpenChange={setMenuOpen}
          onOpenChangeComplete={(next) => {
            if (!next) setMenuMounted(false)
          }}
        >
          {/* Multi-repo projects replace the path tooltip with an interactive repositories card. */}
          {multiRepo && project ? (
            <HoverCard
              open={reposCardOpen && !menuOpen && !moreOpen}
              onOpenChange={setReposCardOpen}
              onOpenChangeComplete={(next) => {
                if (!next) setReposCardMounted(false)
              }}
            >
              <HoverCardTrigger
                delay={400}
                closeDelay={150}
                onPointerEnter={() => void loadProjectRepositories(project.path).catch(() => {})}
                render={<ContextMenuTrigger render={row} />}
              />
              {reposCardMounted && (
                <HoverCardContent
                  side="right"
                  align="start"
                  sideOffset={10}
                  alignOffset={-4}
                  className="w-[320px] p-1.25"
                >
                  <ProjectReposCard
                    project={project}
                    open={open}
                    folderLabel={folderLabel}
                    onClose={() => setReposCardOpen(false)}
                  />
                </HoverCardContent>
              )}
            </HoverCard>
          ) : (
            <Tooltip>
              <TooltipTrigger render={<ContextMenuTrigger render={row} />} delay={700} />
              {tooltip}
            </Tooltip>
          )}
          {menuMounted && <ContextMenuContent>{menuItems}</ContextMenuContent>}
        </ContextMenu>
        <span className="ui-as-chat-row__tools">
          <DropdownMenu
            open={moreOpen}
            onOpenChange={setMoreOpen}
            onOpenChangeComplete={(next) => {
              if (!next) setMoreMounted(false)
            }}
          >
            <DropdownMenuTrigger
              render={
                <button
                  type="button"
                  tabIndex={-1}
                  aria-label={t('row.moreFor', { title: name })}
                  title={t('row.more')}
                  className="ui-as-chat-row__tool"
                />
              }
            >
              <Glyph icon={MoreHorizontalIcon} size={15} />
            </DropdownMenuTrigger>
            {moreMounted && <DropdownMenuContent align="start">{menuItems}</DropdownMenuContent>}
          </DropdownMenu>
          {canStart && (
            <button
              type="button"
              tabIndex={-1}
              aria-label={newLabel}
              title={newLabel}
              onClick={() => newSession(projectPath, !project, hostId)}
              className="ui-as-chat-row__tool"
            >
              <Glyph icon={Add01Icon} size={14} />
            </button>
          )}
        </span>
      </div>
      {open && rows.length > 0 && (
        <ul
          ref={attach}
          className="ui-as-chat-folder__chats"
          data-row-group={key}
          onFocus={onFocus}
          onBlur={onBlur}
        >
          <RenameScope value={key}>
            <AnimatePresence initial={false}>
              {parts
                ? parts.map((part) =>
                    part.kind === 'row' ? (
                      <GroupRow key={part.row.id} row={part.row} tabStopId={tabStopId} indent />
                    ) : (
                      <li
                        key={part.key}
                        aria-hidden
                        data-hidden-rows={part.ids.join(' ')}
                        style={{ height: part.height }}
                      />
                    ),
                  )
                : limited.rows.map((row) => (
                    <GroupRow key={row.id} row={row} tabStopId={tabStopId} indent />
                  ))}
            </AnimatePresence>
          </RenameScope>
          {(limited.hidden > 0 || allShown) && rows.length > ROWS_SHOWN && (
            <li className="flex">
              <button
                type="button"
                data-sidebar-row=""
                tabIndex={-1}
                onClick={() => showAllRows(key, !allShown)}
                className="ui-as-side__item kettu-side-more"
              >
                <span className="ui-as-side__text">
                  {allShown ? t('list.showLess') : t('list.showMore', { count: limited.hidden })}
                </span>
              </button>
            </li>
          )}
          <GroupRenameHints scope={key} />
        </ul>
      )}
    </>
  )
}

/** A session's row or a task's, as a group lists it. */
function GroupRow({
  row,
  tabStopId,
  indent,
  showHost,
}: {
  row: SidebarRow
  tabStopId: string | null
  indent?: boolean
  showHost?: boolean
}) {
  return row.kind === 'session' ? (
    <SessionRow node={row.node} tabStopId={tabStopId} indent={indent} showHost={showHost} />
  ) : (
    <TaskRow
      task={row.task}
      origin={row.origin}
      tabStopId={tabStopId}
      indent={indent}
      showHost={showHost}
    />
  )
}

/** The Tab stop as a string, which a selector can compare. */
function tabStopKey(stop: SidebarTabStop | null): string {
  return stop ? `${stop.kind}:${stop.kind === 'session' ? stop.id : stop.key}` : ''
}

function tabStopOf(key: string): SidebarTabStop | null {
  const at = key.indexOf(':')
  if (at < 0) return null
  const value = key.slice(at + 1)
  return key.slice(0, at) === 'session'
    ? { kind: 'session', id: value }
    : { kind: 'group', key: value }
}

/** `next`, with the nodes of rows that did not change kept from before, so those rows skip a render. */
function useKeptNodes(next: SessionNode[]): SessionNode[] {
  const [kept, setKept] = useState({ from: next, nodes: next })
  if (kept.from === next) return kept.nodes
  const nodes = keepSameNodes(kept.nodes, next)
  setKept({ from: next, nodes })
  return nodes
}

function toggleGroup(key: string): void {
  useViewStore.setState((s) => {
    const collapsedProjects = { ...s.collapsedProjects }
    if (collapsedProjects[key]) delete collapsedProjects[key]
    else collapsedProjects[key] = true
    return { collapsedProjects }
  })
}

/**
 * The pinned projects and No project groups, then the pinned sessions and tasks, of the hosts
 * shown. Its title folds them.
 */
function PinnedGroup({
  projects,
  allProjects,
  stop,
  hosts,
  away,
  onEdit,
  onImport,
  onArchive,
  onRemove,
}: {
  projects: readonly Project[]
  allProjects: readonly Project[]
  stop: SidebarTabStop | null
  hosts?: readonly (string | null)[]
  away?: readonly string[]
  onEdit: (project: Project) => void
  onImport: (project: Project) => void
  onArchive: (project: Project) => void
  onRemove: (project: Project) => void
}) {
  const { t } = useTranslation('sidebar')
  const open = useViewStore((s) => !s.collapsedProjects[PINNED_GROUP])
  const noProjects = useProjectsStore((s) => s.noProjects)
  const localNoProject = noProjects[noProjectKey(null)]
  const summaries = useSessionsStore(useShallow((s) => pinnedSummaries(s.byId)))
  const tree = useKeptNodes(
    useMemo(
      () =>
        pinnedTree(Object.fromEntries(summaries.map((x) => [x.id, x]))).filter(
          (node) =>
            (!hosts || hosts.includes(hostOfSession(node.summary))) &&
            !isSessionInArchivedProject(node.summary, allProjects),
        ),
      [summaries, hosts, allProjects],
    ),
  )
  const tasks = useTasksStore(
    useShallow((s) =>
      pinnedTasks(s.summaries).filter((task) => {
        if (hosts && !hosts.includes(hostOfPath(task.projectPath))) return false
        const owner = findProjectForPath(allProjects, task.projectPath)
        return !(owner && isProjectArchived(owner))
      }),
    ),
  )
  const rows = useMemo(() => sidebarRows(tree, tasks, byPin), [tree, tasks])
  // A No project group shows only while it has sessions, pinned or not.
  const scratchHosts = useSessionsStore(
    useShallow((s) => hostsWithNoProjectSessions(s.byId, hosts ?? [null])),
  )
  const folders = useMemo(
    () =>
      pinnedFolders(projects, noProjects, hosts).filter(
        (folder) => folder.project || scratchHosts.includes(folder.hostId),
      ),
    [projects, noProjects, hosts, scratchHosts],
  )
  const canReorderFolders = canReorderPinnedProjects(localNoProject) && folders.length > 1
  const handlePinnedFolderMove = useCallback(
    (from: number, to: number) => {
      const nextOrder = reorderPinnedProjectOrder(
        localNoProject?.pinnedProjectOrder,
        folders.map(pinnedFolderKey),
        from,
        to,
      )
      if (!nextOrder) return
      useProjectsStore
        .getState()
        .setPinnedProjectOrder(nextOrder)
        .catch((error: unknown) => toast(errorMessage(error), undefined, { tone: 'warning' }))
    },
    [folders, localNoProject?.pinnedProjectOrder],
  )
  if (rows.length === 0 && folders.length === 0) return null
  const showHost = showsHostAcrossHosts(hosts)
  const toggle = () => toggleGroup(PINNED_GROUP)
  const tabStopId = stop?.kind === 'session' ? stop.id : null
  const headerButton = (
    <button
      type="button"
      data-sidebar-row=""
      tabIndex={stop?.kind === 'group' && stop.key === PINNED_GROUP ? 0 : -1}
      aria-expanded={open}
      onClick={toggle}
      onKeyDown={(event) => {
        if (event.key === 'ArrowRight' && !open) toggle()
        else if (event.key === 'ArrowLeft' && open) toggle()
      }}
      className="ui-as-side__label kettu-side-label"
    >
      {t('pinned.label')}
      <span className="kettu-side-label__arrow" aria-hidden>
        <Glyph icon={ArrowRight01Icon} size={12} />
      </span>
    </button>
  )
  return (
    <div
      className="ui-as-side__group ui-as-chat-pinned"
      role="group"
      aria-label={t('pinned.label')}
    >
      {headerButton}
      {open && (
        <>
          {folders.length > 0 && (
            <SortableList onMove={handlePinnedFolderMove} onPress={toggleGroup}>
              {folders.map(({ project, hostId }, index) => {
                const folderKey = project?.path ?? noProjectGroup(hostId)
                return (
                  <SortableGroup
                    key={folderKey}
                    id={folderKey}
                    index={index}
                    disabled={!canReorderFolders}
                    chip={project?.name ?? t('project.noProject')}
                  >
                    {(handleRef) => (
                      <ProjectGroup
                        project={project}
                        stop={stop}
                        onEdit={onEdit}
                        onImport={onImport}
                        onArchive={onArchive}
                        onRemove={onRemove}
                        hostId={hostId}
                        away={hostId !== null && away?.includes(hostId)}
                        showHost={showHost}
                        handleRef={handleRef}
                      />
                    )}
                  </SortableGroup>
                )
              })}
            </SortableList>
          )}
          <ul className="flex flex-col">
            <RenameScope value={PINNED_GROUP}>
              <AnimatePresence initial={false}>
                {rows.map((row) => (
                  <GroupRow key={row.id} row={row} tabStopId={tabStopId} showHost={showHost} />
                ))}
              </AnimatePresence>
            </RenameScope>
            <GroupRenameHints scope={PINNED_GROUP} />
          </ul>
        </>
      )}
    </div>
  )
}

/** The list is one Tab stop; the arrow keys move between rows. */
function moveRowFocus(event: KeyboardEvent<HTMLDivElement>): void {
  // A row being renamed is a text field, which keeps its own Home and End; a row being dragged
  // from the keyboard takes the arrows.
  if (event.target instanceof HTMLInputElement || event.defaultPrevented) return
  if (
    event.key !== 'ArrowDown' &&
    event.key !== 'ArrowUp' &&
    event.key !== 'Home' &&
    event.key !== 'End'
  )
    return
  const rows = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[data-sidebar-row]'))
  if (!rows.length) return
  const at = rows.indexOf(document.activeElement as HTMLElement)
  let next = at
  if (event.key === 'ArrowDown') next = at < 0 ? 0 : Math.min(rows.length - 1, at + 1)
  if (event.key === 'ArrowUp') next = at < 0 ? rows.length - 1 : Math.max(0, at - 1)
  if (event.key === 'Home') next = 0
  if (event.key === 'End') next = rows.length - 1
  event.preventDefault()
  const list = event.currentTarget
  const nav = list.closest('.ui-as-side__nav')
  // A long group draws only the rows near the view (row-window.ts): the list's first or last row
  // is drawn once the list has scrolled to its end.
  if (nav && (event.key === 'Home' || event.key === 'End')) {
    const end = event.key === 'Home' ? 0 : nav.scrollHeight
    if (nav.scrollTop !== end) {
      nav.scrollTop = end
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          const now = list.querySelectorAll<HTMLElement>('[data-sidebar-row]')
          now[event.key === 'Home' ? 0 : now.length - 1]?.focus()
        }),
      )
      return
    }
  }
  rows[next]?.focus()
}

/**
 * The cards over the account row: the web client's insecure page, agents that need sign-in, a
 * sign-in that ends soon, the offer to turn remote access on and one update card for Kettu and the
 * harnesses, never stacked.
 */
export function SidebarNotices() {
  const { signIn, signInEnd } = useNotices()
  const { card, items, batch } = useUpdates()
  const fleet = useFleetSidebarSummary()
  const insecure = useInsecureState() === 'shown'
  const offer = useRemoteOffer()
  const idleBots = useIdleBots()
  const hasUpdateCard = Boolean(fleet || card)
  return (
    <>
      {insecure && <InsecureCard />}
      {signIn.length > 0 && <SignInCard agents={signIn} />}
      {signInEnd && <SignInEndCard card={signInEnd} />}
      {offer && <RemoteOfferCard offer={offer} />}
      {idleBots.length > 0 && <IdleBotsCard bots={idleBots} />}
      {fleet ? (
        <FleetSidebarCard summary={fleet} items={items} batch={batch} />
      ) : (
        card && <UpdateCardView card={card} items={items} batch={batch} />
      )}
      <StarCard
        blocked={
          insecure ||
          signIn.length > 0 ||
          !!signInEnd ||
          !!offer ||
          idleBots.length > 0 ||
          hasUpdateCard
        }
      />
    </>
  )
}

/** One or more agents need sign-in; dismissed agents stay hidden until they sign in again. */
function SignInCard({ agents }: { agents: readonly AgentStatus[] }) {
  const { t } = useTranslation('sidebar')
  const label = signInLabel(agents)
  const single = agents.length === 1 ? agents[0]! : null
  const onOpen = () => (single ? openAgentSettings(single.id) : openSettings('agents'))
  return (
    <NoticeCard
      icon={
        single ? (
          <SignInAgentMark agentId={single.id} />
        ) : (
          <SignInMarkStack agents={agents} onOpen={onOpen} />
        )
      }
      text={label}
      label={label}
      detail={t(
        single && usesModelProviders(single)
          ? 'footer.signInProviderDetail'
          : 'footer.signInDetail',
      )}
      fades={agents.length > 3}
      onOpen={onOpen}
      onDismiss={() => dismissSignIn(agents.map((agent) => agent.id))}
    />
  )
}
