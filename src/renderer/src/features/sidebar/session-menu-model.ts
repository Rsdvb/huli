import type { KeyboardEvent } from 'react'
import type { BaseUIEvent } from '@base-ui/react/types'
import type { SessionPinScope, SessionSummary } from '@shared/agent-host'
import type { BotWorkVisibility } from '@shared/bots'
import { canCreateChildSession } from '@shared/delegation'
import {
  archiveWavesForAlone,
  canArchiveSession,
  isBotWorkSessionActive,
  rootSessionIds,
} from '@shared/session-archive'
import { sessionPinScope, supportsProjectPin } from '@shared/session-pin'
import { entryShown } from '@renderer/lib/features'
import type { WorkAtStake } from './running-work'

export {
  archiveWavesForAlone,
  canArchiveSession,
  canCreateChildSession,
  isBotWorkSessionActive,
  rootSessionIds,
}

export type SessionMenuItem =
  | 'stop'
  | 'retry'
  | 'restart'
  | 'open'
  | 'pin'
  | 'pinProject'
  | 'pinGlobal'
  | 'unpin'
  | 'unread'
  | 'mute'
  | 'remindMenu'
  | 'rename'
  | 'regenerateTitle'
  | 'snooze'
  | 'settle'
  | 'neverSettle'
  | 'toolCalls'
  | 'menuOptions'
  | 'autoResume'
  | 'board'
  | 'fork'
  | 'forkSame'
  | 'handoff'
  | 'newInWorktree'
  | 'newSubSession'
  | 'subagents'
  | 'pinMenu'
  | 'worktreeMenu'
  | 'copyMenu'
  | 'referenceInConversation'
  | 'openInSplit'
  | 'openInWindow'
  | 'showWindow'
  | 'putBack'
  | 'pinWindow'
  | 'closeWindow'
  | 'pullRequest'
  | 'openInEditor'
  | 'showInFolder'
  | 'openTerminal'
  | 'projectScripts'
  | 'closeTerminals'
  | 'mini'
  | 'resumeInTerminal'
  | 'copyResume'
  | 'copySessionId'
  | 'export'
  | 'mcp'
  | 'move'
  | 'share'
  | 'showInParent'
  | 'detach'
  | 'showInProject'
  | 'moveToBotPrivate'
  | 'removeWorktree'
  | 'leave'
  | 'archive'
  | 'delete'

/**
 * Where the menu opens: the row's context menu, or the top bar's More menu, which leaves out what
 * the sidebar row is for and adds what the session in front needs.
 */
export type SessionMenuPlace = 'row' | 'more'

/**
 * The keys that run an item while the menu is open, in `formatShortcut`'s notation: a letter
 * alone, or a key with modifiers.
 */
export const ACCELERATORS: Partial<Record<SessionMenuItem, string>> = {
  stop: 'Mod+.',
  retry: 'T',
  pin: 'P',
  pinProject: 'P',
  pinGlobal: 'Shift+P',
  unpin: 'P',
  unread: 'U',
  rename: 'R',
  fork: 'F',
  showInFolder: 'Alt+Mod+R',
  openTerminal: 'Ctrl+`',
  archive: 'A',
  delete: 'Backspace',
  openInWindow: 'W',
  putBack: 'W',
}

/** Archive's second item, beside it for a session with sub-sessions: archive it alone. */
export const ARCHIVE_ALONE = 'Shift+A'

/** Secondary pin accelerator used when a second pin option appears beside the primary pin/unpin item. */
export const PIN_SECONDARY = 'Shift+P'

/** Open in split view's sides, which take their keys while its submenu is open. */
export const SPLIT_ACCELERATORS = { right: 'Mod+\\', below: 'Shift+Mod+\\' } as const

/** The Delete item's second key, which deletes at once when there is nothing to lose. */
export const QUICK_DELETE = 'Mod+Backspace'

/** Brief pointer guard after a session menu opens so stray taps cannot immediately activate Stop. */
export const MENU_STOP_GUARD_MS = 250

/**
 * Whether a Stop click in a session menu looks like an accidental pointer tap right as the menu
 * opened. Keyboard activation and menu accelerators (`detail === 0`) are never delayed.
 */
export function isAccidentalMenuStop(
  openedAt: number | null,
  now: number,
  detail: number | undefined,
): boolean {
  if (!detail || detail <= 0) return false
  return openedAt === null || now - openedAt < MENU_STOP_GUARD_MS
}

export function isRunning(summary: Pick<SessionSummary, 'status'>): boolean {
  return summary.status === 'running' || summary.status === 'awaiting_permission'
}

/** What the session can do where its menu opens. */
export interface SessionMenuContext {
  canFork: boolean
  /** A pane shows the session already. */
  shown?: boolean
  /** This session is the currently active session in front (hides Mention in conversation). */
  current?: boolean
  place?: SessionMenuPlace
  /** Its folder is on this computer, which its file manager and editors open. */
  local: boolean
  /** The terminal may open in its folder. */
  terminal: boolean
  /** The session currently has at least one open terminal. */
  hasTerminals?: boolean
  /** Its agent's own CLI resumes it, by a command its host writes. */
  resume: boolean
  /** Huli: and a terminal of its host may do it now, the session not at work here. */
  terminalResume?: boolean
  /** The menu's place has a title field to rename it in; true when left out. */
  rename?: boolean
  /** It works in a worktree Kettu made that a fork can share. */
  worktree?: boolean
  /** Its host supports opening a new top-level session in this live worktree. */
  newInWorktree?: boolean
  /** Its worktree can be removed now. */
  removeWorktree?: boolean
  /** Huli: this window can export it, as the desktop app's can. */
  exportable?: boolean
  /** Huli: this window can move it to another computer, as the desktop app's can. */
  movable?: boolean
  /** Huli: it can be shared with the computer's guests. */
  share?: boolean
  /** Huli: this window can follow it in the mini window, as the desktop app's can. */
  mini?: boolean
  /** Its row's badge lists sub-agents, which the menu lists too. */
  subagents?: boolean
  /** Huli: its agent offers options of the menu's, such as Claude Code's output style. */
  menuOptions?: boolean
  /** 单窗格会话顶栏菜单支持离开当前会话回到新建会话。 */
  leave?: boolean
  /** True when a Bot work session's linked BotRequest is still active (running/waiting_user). */
  botWorkActive?: boolean
  /** Effective visibility of a Bot work session (`bot_private` or `project`). */
  botWorkVisibility?: BotWorkVisibility | null
  /** True when this Bot work session belongs to a registered project and can toggle visibility. */
  canToggleBotWorkVisibility?: boolean
  /** Its agent can be restarted, or the menu says why not. */
  restart?: boolean
  /** The More menu lists the project's scripts. */
  scripts?: boolean
  /** Its computer keeps reminders. */
  remind?: boolean
  /** A window of its own: it can move to one, has one, or this is it. Left out where none is. */
  ownWindow?: 'none' | 'open' | 'this'
}

/**
 * The groups a session's menu shows, by its state and where it opens, with no empty group. A
 * session a pane already shows has no **Open in split view**, which only opens one the split does
 * not hold.
 */
export function sessionMenuGroups(
  summary: Pick<
    SessionSummary,
    'status' | 'parentId' | 'origin' | 'pr' | 'prs' | 'archivedAt' | 'muted' | 'derived' | 'shared'
  > & {
    pinnedAt?: number | null
    pinScope?: SessionPinScope
    scratch?: boolean
    workPending?: boolean
    stillRunning?: SessionSummary['stillRunning']
  },
  {
    canFork,
    shown = false,
    current = false,
    place = 'row',
    local,
    terminal,
    hasTerminals = false,
    resume,
    terminalResume = false,
    rename = true,
    worktree = false,
    newInWorktree = false,
    removeWorktree = false,
    exportable = false,
    movable = false,
    share = false,
    mini = false,
    subagents = false,
    menuOptions = false,
    leave = false,
    botWorkActive = false,
    botWorkVisibility = null,
    canToggleBotWorkVisibility = false,
    restart = false,
    scripts = false,
    remind = false,
    ownWindow,
  }: SessionMenuContext,
): SessionMenuItem[][] {
  const running = isRunning(summary)
  const restartItem: SessionMenuItem[] = restart ? ['restart'] : []
  const remindItem: SessionMenuItem[] = remind ? ['remindMenu'] : []
  const windowItems: SessionMenuItem[] =
    ownWindow === 'none'
      ? ['openInWindow']
      : ownWindow === 'open'
        ? ['showWindow', 'putBack']
        : ownWindow === 'this'
          ? ['putBack', 'pinWindow', 'closeWindow']
          : []
  // Its parent archives and deletes a subagent, so its menu opens it, finds it, or stops it.
  // Keep destructive Stop out of the leading slot so touch long-press / More taps cannot hit it.
  if (summary.origin === 'subagent') {
    return [
      ['open'],
      summary.parentId ? ['showInParent'] : [],
      terminal && hasTerminals ? ['closeTerminals'] : [],
      place === 'more' && leave ? ['leave'] : [],
      running ? ['stop'] : [],
    ].filter((group) => group.length > 0) as SessionMenuItem[][]
  }
  // Huli: one the computer's owner shared with this guest is the owner's to arrange.
  if (summary.shared) {
    return [
      ['copyMenu'],
      place === 'more' && leave ? ['leave'] : [],
      running && summary.shared === 'send' ? ['stop'] : [],
    ].filter((group) => group.length > 0) as SessionMenuItem[][]
  }
  // Bot work sessions: `bot_private` stays watch-only; `project` allows collaborative editing
  // (rename/title regeneration) and moving back to Bot-private.
  if (summary.origin === 'bot_work') {
    const canStop = running || summary.status === 'starting'
    const topLevelUnarchived = summary.parentId === null && summary.archivedAt == null
    const archiveCandidate = botWorkActive ? { ...summary, activeBotRequest: true } : summary
    const canArchive = canArchiveSession(archiveCandidate)
    const showArchive =
      topLevelUnarchived && (canArchive || isBotWorkSessionActive(archiveCandidate))
    const projectVisible = botWorkVisibility === 'project'
    const visibilityItem: SessionMenuItem[] = !canToggleBotWorkVisibility
      ? []
      : projectVisible
        ? ['moveToBotPrivate']
        : ['showInProject']
    const unreadItem: SessionMenuItem[] =
      projectVisible && summary.archivedAt == null ? ['unread'] : []
    const editItems: SessionMenuItem[] =
      projectVisible && rename ? ['rename', 'regenerateTitle'] : []
    const ending: SessionMenuItem[] = [
      ...(place === 'more' && leave ? (['leave'] as const) : []),
      ...(canStop ? (['stop'] as const) : []),
      ...(showArchive ? (['archive'] as const) : []),
    ]
    const groups: SessionMenuItem[][] =
      place === 'more'
        ? [
            [...remindItem, ...editItems, ...visibilityItem, ...restartItem],
            ['openInEditor', 'showInFolder'],
            ['copyMenu'],
            windowItems,
            ending,
          ]
        : [
            [...unreadItem, ...remindItem, ...editItems, ...visibilityItem, ...restartItem],
            [
              ...(projectVisible && !current ? (['referenceInConversation'] as const) : []),
              ...(shown ? [] : (['openInSplit'] as const)),
              ...windowItems,
              ...((summary.prs?.length ?? (summary.pr ? 1 : 0)) > 0
                ? (['pullRequest'] as const)
                : []),
              'showInFolder',
              'copyMenu',
            ],
            ending,
          ]
    // Huli: Kite's export submenu stands for Kettu's single Markdown item.
    const missing = new Set<SessionMenuItem>([
      ...(local ? [] : (['openInEditor', 'showInFolder'] as const)),
      ...(exportable ? [] : (['export'] as const)),
    ])
    return groups
      .map((group) => group.filter((item) => !missing.has(item)))
      .filter((group) => group.length > 0)
  }
  // The Bot's page and its chat menu manage a Bot's chat, so its row only recovers it, marks it
  // unread, regenerates its title, copies or exports it, and stops it.
  if (summary.origin === 'bot_main') {
    const recovery: SessionMenuItem[] =
      !running && (summary.status === 'failed' || summary.status === 'auth_required')
        ? ['retry']
        : []
    const groups: SessionMenuItem[][] = [
      recovery,
      ['unread', ...(place === 'row' && rename ? (['regenerateTitle'] as const) : [])],
      ['copyMenu', ...restartItem],
      running ? ['stop'] : [],
    ]
    return groups.filter((group) => group.length > 0)
  }
  const topLevel = summary.parentId === null && summary.origin !== 'task'
  const pinEntry: SessionMenuItem[] = topLevel ? ['pinMenu'] : []
  const canArchive = canArchiveSession(summary)
  const { status } = summary
  // Huli: 单独拉出来, for the user's own session that sits under another or was started by one;
  // `derived` is absent from hosts that cannot do it.
  const detach: SessionMenuItem[] =
    summary.origin === 'user' &&
    summary.derived !== undefined &&
    summary.archivedAt === null &&
    (summary.parentId !== null || summary.derived)
      ? ['detach']
      : []
  const forks: SessionMenuItem[] =
    topLevel && canFork ? (worktree ? ['fork', 'forkSame'] : ['fork']) : []
  // Huli: 接力到新会话, between turns, for a session its agent can still go on in.
  const handoffItem: SessionMenuItem[] =
    topLevel &&
    canFork &&
    !running &&
    status !== 'failed' &&
    status !== 'auth_required' &&
    !summary.archivedAt
      ? ['handoff']
      : []
  const newInWorktreeItems: SessionMenuItem[] = topLevel && newInWorktree ? ['newInWorktree'] : []
  const newSubSession: SessionMenuItem[] = canCreateChildSession(summary) ? ['newSubSession'] : []
  const ending: SessionMenuItem[] = [
    ...(place === 'row' ? (['closeTerminals'] as const) : []),
    ...(place === 'more' && leave ? (['leave'] as const) : []),
    ...(removeWorktree ? (['removeWorktree'] as const) : []),
    ...(running ? (['stop'] as const) : []),
    ...(canArchive ? (['archive'] as const) : []),
    'delete',
  ]
  // Huli: a session of the user's own goes on by itself after a plan limit, or not, and a
  // top-level one sits in a column of the task board.
  const onBoard =
    topLevel &&
    summary.origin === 'user' &&
    summary.archivedAt === null &&
    entryShown('sessionMenu.board')
  const own: SessionMenuItem[] =
    summary.origin === 'user' ? [...(onBoard ? (['board'] as const) : []), 'autoResume'] : []
  // Huli: 稍后提醒, 收起 and 永不收起, for a session of the user's own in the list (会话整理).
  const tidy: SessionMenuItem[] =
    topLevel &&
    summary.origin === 'user' &&
    summary.archivedAt === null &&
    entryShown('sessionMenu.snooze')
      ? ['snooze', 'settle', 'neverSettle']
      : []
  const recovery: SessionMenuItem[] =
    !running && (status === 'failed' || status === 'auth_required') ? ['retry'] : []
  // Huli: 静音通知, where its host keeps a session's mute.
  const mute: SessionMenuItem[] = summary.muted === undefined ? [] : ['mute']
  if (place === 'row') {
    // The row menu keeps one level within 14 rows: the pin, worktree and copy choices sit in
    // submenus, and the rare items show only when they apply.
    const worktreeItems = rowWorktreeItems({
      topLevel,
      canFork,
      worktree,
      newInWorktree,
      removeWorktree,
    })
    const groups: SessionMenuItem[][] = [
      running ? ['stop'] : recovery,
      [...pinEntry, 'unread', ...mute, ...remindItem, 'rename', 'regenerateTitle'],
      tidy,
      own,
      [
        ...(summary.origin === 'user' && !current ? (['referenceInConversation'] as const) : []),
        ...(shown ? [] : (['openInSplit'] as const)),
        ...windowItems,
        ...((summary.prs?.length ?? (summary.pr ? 1 : 0)) > 0 ? (['pullRequest'] as const) : []),
        'showInFolder',
      ],
      [
        ...(topLevel && canFork ? (['fork'] as const) : []),
        ...handoffItem,
        ...detach,
        ...newSubSession,
        ...(subagents ? (['subagents'] as const) : []),
        ...(worktreeItems.length > 0 ? (['worktreeMenu'] as const) : []),
        'copyMenu',
        ...(share ? (['share'] as const) : []),
        ...(topLevel ? (['move'] as const) : []),
        ...restartItem,
      ],
      ['closeTerminals', ...(canArchive ? (['archive'] as const) : []), 'delete'],
    ]
    const hidden = new Set<SessionMenuItem>([
      ...(local ? [] : (['showInFolder'] as const)),
      ...(terminal && hasTerminals ? [] : (['closeTerminals'] as const)),
      ...(rename ? [] : (['rename', 'regenerateTitle'] as const)),
      ...(movable ? [] : (['move'] as const)),
    ])
    return groups
      .map((group) => group.filter((item) => !hidden.has(item)))
      .filter((group) => group.length > 0)
  }
  const groups: SessionMenuItem[][] =
    place === 'more'
      ? [
          recovery,
          [
            ...remindItem,
            'rename',
            'regenerateTitle',
            ...pinEntry,
            ...mute,
            ...forks,
            ...newInWorktreeItems,
            ...handoffItem,
            ...detach,
          ],
          // Huli: how much of the agent's work the thread shows (简洁视图), the agent's own
          // options of the menu (such as Claude Code's output style), and its MCP servers.
          [
            ...(entryShown('session.zenView') ? (['toolCalls'] as const) : []),
            'menuOptions',
            ...(entryShown('sessionMenu.mcp') ? (['mcp'] as const) : []),
          ],
          tidy,
          own,
          [
            'openInEditor',
            'showInFolder',
            'openTerminal',
            ...(scripts ? (['projectScripts'] as const) : []),
            'closeTerminals',
            'mini',
            'resumeInTerminal',
          ],
          [
            'copyMenu',
            ...(share ? (['share'] as const) : []),
            ...(topLevel ? (['move'] as const) : []),
            ...restartItem,
          ],
          windowItems,
          ending,
        ]
      : [
          recovery,
          [...pinEntry, 'unread', ...mute, 'rename', 'regenerateTitle'],
          tidy,
          own,
          [
            ...forks,
            ...newInWorktreeItems,
            ...handoffItem,
            ...detach,
            ...newSubSession,
            ...(subagents ? (['subagents'] as const) : []),
          ],
          [
            ...(summary.origin === 'user' && !current
              ? (['referenceInConversation'] as const)
              : []),
            ...(shown ? [] : (['openInSplit'] as const)),
            'mini',
            ...((summary.prs?.length ?? (summary.pr ? 1 : 0)) > 0
              ? (['pullRequest'] as const)
              : []),
            'resumeInTerminal',
            'copyResume',
            'copySessionId',
            'showInFolder',
            'export',
            ...(topLevel ? (['move'] as const) : []),
            ...restartItem,
          ],
          ending,
        ]
  const missing = new Set<SessionMenuItem>([
    ...(local ? [] : (['openInEditor', 'showInFolder'] as const)),
    ...(terminal ? [] : (['openTerminal'] as const)),
    ...(terminal && hasTerminals ? [] : (['closeTerminals'] as const)),
    ...(resume ? [] : (['copyResume'] as const)),
    ...(resume && terminalResume ? [] : (['resumeInTerminal'] as const)),
    ...(rename ? [] : (['rename', 'regenerateTitle'] as const)),
    ...(exportable ? [] : (['export'] as const)),
    ...(movable ? [] : (['move'] as const)),
    ...(mini ? [] : (['mini'] as const)),
    ...(menuOptions ? [] : (['menuOptions'] as const)),
  ])
  return groups
    .map((group) => group.filter((item) => !missing.has(item)))
    .filter((group) => group.length > 0)
}

/**
 * A top-level session's pin choices: both scopes for a session in a project, the one it lacks
 * beside Unpin once pinned, and a plain Pin or Unpin where only the global scope exists.
 */
export function sessionPinItems(
  summary: Pick<SessionSummary, 'parentId' | 'origin'> & {
    pinnedAt?: number | null
    pinScope?: SessionPinScope
    scratch?: boolean
  },
): SessionMenuItem[] {
  if (summary.parentId !== null || summary.origin === 'task') return []
  const scratch = summary.scratch ?? false
  if (!supportsProjectPin({ parentId: summary.parentId, origin: summary.origin, scratch })) {
    return ['pin']
  }
  const scope = sessionPinScope({
    pinnedAt: summary.pinnedAt ?? null,
    pinScope: summary.pinScope,
    scratch,
  })
  return scope === 'project'
    ? ['unpin', 'pinGlobal']
    : scope === 'global'
      ? ['unpin', 'pinProject']
      : ['pinProject', 'pinGlobal']
}

/** What the row menu's Worktree submenu holds: the forks and new sessions that share it, and removing it. */
export function rowWorktreeItems({
  topLevel,
  canFork,
  worktree,
  newInWorktree,
  removeWorktree,
}: {
  topLevel: boolean
  canFork: boolean
  worktree: boolean
  newInWorktree: boolean
  removeWorktree: boolean
}): SessionMenuItem[] {
  return [
    ...(topLevel && canFork && worktree ? (['forkSame'] as const) : []),
    ...(topLevel && newInWorktree ? (['newInWorktree'] as const) : []),
    ...(removeWorktree ? (['removeWorktree'] as const) : []),
  ]
}

/** What the Copy and export submenu holds. */
export function rowCopyItems({
  resume,
  exportable = true,
}: {
  resume: boolean
  exportable?: boolean
}): SessionMenuItem[] {
  return [
    ...(resume ? (['copyResume'] as const) : []),
    'copySessionId',
    ...(exportable ? (['export'] as const) : []),
  ]
}

export type MultiSessionMenuItem =
  | 'referenceInConversation'
  | 'stop'
  | 'read'
  | 'unread'
  | 'pinMenu'
  | 'pin'
  | 'pinProject'
  | 'pinGlobal'
  | 'unpin'
  | 'snooze'
  | 'settle'
  | 'archive'
  | 'delete'

export const MULTI_ACCELERATORS: Partial<Record<MultiSessionMenuItem, string>> = {
  stop: 'Mod+.',
  read: 'U',
  unread: 'U',
  archive: 'A',
}

/**
 * The menu for several sessions at once: only what applies to every one of them, so an item never
 * does something to a part of the selection and skips the rest. `isProjectBotWork` tells which are
 * a Bot's work sessions shown in their project, which have an unread state of their own.
 */
export function multiSessionMenuGroups(
  summaries: readonly (Pick<
    SessionSummary,
    'status' | 'parentId' | 'origin' | 'attention' | 'pinnedAt'
  > & {
    archivedAt?: number | null
    manualUnread?: true
    pinScope?: SessionPinScope
    scratch?: boolean
    workPending?: boolean
    stillRunning?: SessionSummary['stillRunning']
  })[],
  isProjectBotWork: (index: number) => boolean = () => false,
  isActiveBotWork?: (index: number) => boolean,
): MultiSessionMenuItem[][] {
  const every = (test: (s: (typeof summaries)[number], index: number) => boolean) =>
    summaries.length > 0 && summaries.every(test)
  const own = every(
    (s) => s.origin !== 'subagent' && s.origin !== 'bot_work' && s.origin !== 'bot_main',
  )
  const topLevel = own && every((s) => s.parentId === null && s.origin !== 'task')
  // Allow ordinary sessions, ordinary sub-sessions, and finished top-level bot_work in bulk archive
  // while keeping subagent, bot_main, task, and running/active/nested bot_work boundaries intact.
  const canArchive = every((s, index) =>
    canArchiveSession(isActiveBotWork?.(index) === true ? { ...s, activeBotRequest: true } : s),
  )
  const running = every(isRunning)
  const unread = (s: (typeof summaries)[number]) =>
    s.attention === 'unread' || s.manualUnread === true
  const canMark = every(
    (s, index) => s.origin !== 'subagent' && (s.origin !== 'bot_work' || isProjectBotWork(index)),
  )
  const reading: MultiSessionMenuItem[] = !canMark ? [] : every(unread) ? ['read'] : ['unread']
  const pinning: MultiSessionMenuItem[] = topLevel ? ['pinMenu'] : []
  // Huli: the user's own top-level sessions snooze and settle together (会话整理).
  const tidy: MultiSessionMenuItem[] =
    topLevel && every((s) => s.origin === 'user') && entryShown('sessionMenu.snooze')
      ? ['snooze', 'settle']
      : []
  const canReference = every(
    (s) => s.origin === 'user' || (s.origin === 'bot_work' && s.parentId === null),
  )
  const groups: MultiSessionMenuItem[][] = [
    canReference ? ['referenceInConversation'] : [],
    own ? [...reading, ...pinning] : [],
    tidy,
    [
      ...(running ? (['stop'] as const) : []),
      ...(canArchive ? (['archive'] as const) : []),
      ...(own && every((s) => !isRunning(s)) ? (['delete'] as const) : []),
    ],
  ]
  return groups.filter((group) => group.length > 0)
}

/** Runs one call per id, all at once: the ids that went through, and the errors of the rest. */
export async function settle(
  ids: readonly string[],
  run: (id: string) => Promise<unknown>,
): Promise<{ done: string[]; errors: unknown[] }> {
  const results = await Promise.allSettled(ids.map(async (id) => run(id)))
  const done: string[] = []
  const errors: unknown[] = []
  results.forEach((result, index) => {
    if (result.status === 'fulfilled') done.push(ids[index]!)
    else errors.push(result.reason)
  })
  return { done, errors }
}

/**
 * Whether the Delete item's second key deletes at once: no sub-session goes with them, their
 * folders hold no uncommitted file, and every host confirmed no running work. A folder the host
 * could not read (`null`) or an unverified running-work check blocks quick delete.
 */
export function canDeleteAtOnce(
  files: readonly (number | null)[],
  withChildren: boolean,
  work: Pick<WorkAtStake, 'items' | 'unverified'> | null,
): boolean {
  if (!work || work.unverified || work.items.length > 0) return false
  return !withChildren && files.every((count) => count === 0)
}

/** Whether a key press is the shortcut, written in `formatShortcut`'s notation. */
export function matchesShortcut(
  event: Pick<
    globalThis.KeyboardEvent,
    'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'
  >,
  shortcut: string,
  mac: boolean,
): boolean {
  const parts = shortcut.split('+')
  // A lone "+" key would split into empty parts; no accelerator uses it.
  const key = parts.pop()!
  const want = new Set(parts)
  const mod = want.has('Mod')
  const ctrl = want.has('Ctrl') || (mod && !mac)
  const meta = mod && mac
  if (event.metaKey !== meta || event.ctrlKey !== ctrl) return false
  if (event.altKey !== want.has('Alt') || event.shiftKey !== want.has('Shift')) return false
  switch (key) {
    case '.':
      return event.code === 'Period' || event.key === '.'
    case '`':
      return event.code === 'Backquote'
    case '\\':
      return event.code === 'Backslash'
    case 'Backspace':
      return event.key === 'Backspace' || event.key === 'Delete'
    default:
      // A letter is the one the layout types. Where `key` is another character, as with Alt held
      // on macOS or on a layout without Latin letters, the physical key decides.
      if (/^[a-z]$/i.test(event.key)) return event.key.toUpperCase() === key
      return event.code === `Key${key.toUpperCase()}`
  }
}

/**
 * Runs the item whose accelerator was pressed, in place of the menu's first-letter typeahead. Keys
 * pressed in a submenu reach this through React's tree but belong to the submenu. The Delete item's
 * second key clicks it with the main modifier held, which its handler reads.
 */
export function runSessionMenuAccelerator(
  event: BaseUIEvent<KeyboardEvent<HTMLElement>>,
  mac: boolean,
): void {
  if (!event.currentTarget.contains(event.target as Node)) return
  const letter = /^[a-z]$/i.test(event.key) && !event.metaKey && !event.ctrlKey && !event.altKey
  if (letter) event.preventBaseUIHandler()
  const items = event.currentTarget.querySelectorAll<HTMLElement>(
    '[data-accelerator]:not([data-disabled])',
  )
  for (const item of items) {
    const quick = item.dataset.quickAccelerator
    if (quick && matchesShortcut(event.nativeEvent, quick, mac)) {
      event.preventDefault()
      event.preventBaseUIHandler()
      item.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, metaKey: mac, ctrlKey: !mac }),
      )
      return
    }
    if (matchesShortcut(event.nativeEvent, item.dataset.accelerator!, mac)) {
      event.preventDefault()
      event.preventBaseUIHandler()
      item.click()
      return
    }
  }
}
