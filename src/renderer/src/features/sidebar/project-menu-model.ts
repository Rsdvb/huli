import type { Project } from '@shared/agent-host'
import { hostSupportsWorktreeSettings } from '@shared/project-menu'
import { newSession } from '@renderer/app/actions'
import { focusedPane } from '@renderer/features/split/layout'
import { hostOfPath } from '@renderer/lib/host-paths'
import { isWeb } from '@renderer/lib/platform'
import { useGitStore } from '@renderer/stores/git'
import { useHostsStore } from '@renderer/stores/hosts'
import { useProjectsStore } from '@renderer/stores/projects'
import {
  createTerminal,
  isTerminalCreating,
  loadTerminals,
  terminalsOf,
  useTerminalsStore,
} from '@renderer/stores/terminals'
import {
  newSessionPanel,
  paneProjectPath,
  panelOf,
  sessionsShown,
  toggleTerminal,
  useViewStore,
} from '@renderer/stores/view'
import { useWebHostStore } from '@renderer/stores/web-host'

export {
  WORKTREE_SETTINGS_SINCE,
  hostChangesProjectFolder,
  hostImportsToNoProject,
  hostSupportsWorktreeSettings,
  projectCopyPathText,
} from '@shared/project-menu'
import type {
  NoProjectMenuContext as BaseNoProjectMenuContext,
  NoProjectMenuItem as BaseNoProjectMenuItem,
  ProjectMenuContext as BaseProjectMenuContext,
  ProjectMenuItem as BaseProjectMenuItem,
  ProjectOpenWithItem as BaseProjectOpenWithItem,
} from '@shared/project-menu'

export type ProjectMenuItem = BaseProjectMenuItem | 'approvals' | 'sandbox' | 'issues' | 'showBin'

export type ProjectOpenWithItem = BaseProjectOpenWithItem | 'startAgent'

export interface ProjectMenuContext extends BaseProjectMenuContext {
  /** Whether the project is not known to be outside a Git repository. */
  git?: boolean
  /** Huli: this computer's agents with a CLI of their own can start in a terminal there. */
  startAgent?: boolean
  /** Huli: its own choice of what the host allows by itself, and its sandbox. */
  approvals?: boolean
  sandbox?: boolean
  /** Huli: its GitHub issues, for a repository on GitHub. */
  issues?: boolean
  /** Huli: this computer's recycle bin, which Settings shows. */
  bin?: boolean
}

export function projectMenuGroups(ctx: ProjectMenuContext): ProjectMenuItem[][] {
  const groups: ProjectMenuItem[][] = [
    ['newSession', 'newRoutine'],
    [...(ctx.canPin ? (['pin'] as const) : []), ...(ctx.canGroup ? (['group'] as const) : [])],
    ['openWith', 'importSessions'],
    [
      ...(ctx.approvals ? (['approvals'] as const) : []),
      ...(ctx.sandbox ? (['sandbox'] as const) : []),
      ...((ctx.git ?? true) && ctx.issues ? (['issues'] as const) : []),
    ],
    [
      ...((ctx.finishedCount ?? 0) > 0 ? (['archiveFinished'] as const) : []),
      'showArchived',
      ...(ctx.bin ? (['showBin'] as const) : []),
    ],
    ['settings', 'changeFolder', ...(ctx.canArchive ? (['archive'] as const) : []), 'remove'],
  ]
  return groups.filter((group) => group.length > 0)
}

export function projectOpenWithItems(
  ctx: Pick<ProjectMenuContext, 'revealable' | 'terminal' | 'startAgent'>,
): ProjectOpenWithItem[] {
  return [
    ...(ctx.terminal ? (['openInTerminal'] as const) : []),
    ...(ctx.terminal && ctx.startAgent ? (['startAgent'] as const) : []),
    ...(ctx.revealable ? (['showInFileManager'] as const) : []),
    'copyPath',
    ...(ctx.revealable ? (['openInEditor'] as const) : []),
  ]
}

export function isProjectMenuItemDisabled(
  item: ProjectMenuItem | ProjectOpenWithItem,
  ctx: Pick<ProjectMenuContext, 'gone' | 'away' | 'canChangeFolder'>,
): boolean {
  switch (item) {
    case 'copyPath':
    case 'openWith':
      return false
    case 'newSession':
    case 'newRoutine':
    case 'importSessions':
    case 'openInTerminal':
    case 'startAgent':
    case 'showInFileManager':
    case 'openInEditor':
    case 'approvals':
    case 'sandbox':
    case 'issues':
      return ctx.gone || ctx.away
    case 'changeFolder':
      return ctx.away || ctx.canChangeFolder === false
    case 'settings':
    case 'pin':
    case 'group':
    case 'archiveFinished':
    case 'showArchived':
    case 'showBin':
    case 'archive':
    case 'remove':
      return ctx.away
  }
}

export type NoProjectMenuItem = BaseNoProjectMenuItem | 'showBin'

export interface NoProjectMenuContext extends BaseNoProjectMenuContext {
  /** Huli: this computer's recycle bin, which Settings shows. */
  bin?: boolean
}

export function noProjectMenuGroups(ctx: NoProjectMenuContext): NoProjectMenuItem[][] {
  const groups: NoProjectMenuItem[][] = [
    ['newSession', ...(ctx.canPin ? (['pin'] as const) : [])],
    ctx.canImport ? ['importSessions'] : [],
    [
      ...((ctx.finishedCount ?? 0) > 0 ? (['archiveFinished'] as const) : []),
      'showArchived',
      ...(ctx.bin ? (['showBin'] as const) : []),
    ],
  ]
  return groups.filter((group) => group.length > 0)
}

export function isNoProjectMenuItemDisabled(
  item: NoProjectMenuItem,
  ctx: Pick<NoProjectMenuContext, 'away'>,
): boolean {
  switch (item) {
    case 'newSession':
    case 'pin':
    case 'importSessions':
    case 'archiveFinished':
    case 'showArchived':
    case 'showBin':
      return ctx.away
  }
}

/**
 * Opens the terminal pane in the project's folder: in the side panel in view when its session or
 * New session works in the project, else in the project's New session, which opens first.
 */
export async function openProjectTerminal(projectPath: string): Promise<void> {
  const s = useViewStore.getState()
  const projects = useProjectsStore.getState().projects
  const focused = focusedPane(s.layout).view
  const panel = panelOf(focused, s.projectPath, projects)
  const focusedPath = paneProjectPath(focused, s.projectPath, projects)
  if (!s.settings.open && sessionsShown(s.main) && focusedPath === projectPath && panel) {
    // The pane starts a terminal itself when it opens in a panel that has none.
    toggleTerminal(panel, true)
    return
  }
  newSession(projectPath)
  const draft = newSessionPanel(projectPath)
  toggleTerminal(draft, true)
  // Shown together with its New session, the pane leaves starting one to whoever switched.
  await loadTerminals(projectPath, draft)
  if (
    terminalsOf(useTerminalsStore.getState().byId, draft).length === 0 &&
    !isTerminalCreating(draft)
  ) {
    await createTerminal(projectPath, draft)
  }
}

/** The version reported by a remote host (or the web client's host); null on the local desktop host. */
export function useProjectHostVersion(hostId: string | null): string | null {
  const other = useHostsStore((s) =>
    hostId === null ? null : (s.status?.hosts?.find((h) => h.id === hostId)?.version ?? null),
  )
  const web = useWebHostStore((s) => s.host?.version ?? null)
  if (hostId !== null) return other
  return isWeb ? web : null
}

/**
 * Whether a project offers worktree settings: it holds a Git repository and its host implements
 * them.
 */
export function useProjectWorktreeSettings(project: Project): boolean {
  // Left out once the project is known not to contain any Git repository.
  const git = useGitStore((s) => {
    if (project.repositories) {
      return project.repositories.some((repo) => repo.git && !repo.missing)
    }
    return s.status[project.path]?.repo !== null
  })
  const hostVersion = useProjectHostVersion(hostOfPath(project.path))
  return git && hostSupportsWorktreeSettings(hostVersion)
}
