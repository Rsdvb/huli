import type { TFunction } from 'i18next'
import {
  isActivelyRunning,
  isWaitingBackground,
  showsFailure,
  type SessionSummary,
  type StillRunning,
} from '@shared/agent-host'
import type { BotOpenWork } from '@shared/bot-open-work'
import type { KnownExpiry } from '@shared/prompt-cache'
import type { SessionNode } from '@renderer/stores/sessions'

/**
 * What runs on after a turn: background commands, monitors, schedules, workflows and sub-agents at
 * work, or unnamed tasks.
 */
export type Background = Pick<
  StillRunning,
  | 'commands'
  | 'subagents'
  | 'workflows'
  | 'workflowAgents'
  | 'monitors'
  | 'scheduled'
  | 'nextScheduledAt'
  | 'unnamed'
>

/** Whether `background` has named commands, monitors, schedules, workflows or sub-agents to list. */
export function hasNamedBackground(background: Background): boolean {
  return (
    background.commands +
      background.subagents +
      (background.workflows ?? 0) +
      (background.monitors ?? 0) +
      (background.scheduled ?? 0) >
    0
  )
}

/** What a row's status slot can show. */
export interface RowStatus {
  /** Permission requests waiting for an answer, and a folder's question as one. */
  waiting: number
  failed: boolean
  running: boolean
  /** True when the session (or a rolled-up child) was interrupted while running by a restart/crash. */
  interrupted: boolean
  /** What runs on after the turn ended, null when nothing does. */
  background: Background | null
  starting: boolean
  unread: boolean
  /** Whether the row's own session is unread (false when `unread` comes only from collapsed children). */
  ownUnread?: boolean
  /** Number of unread child sub-sessions rolled up into this collapsed parent row. */
  childUnread?: number
  /** Huli: stopped at its plan limit, to go on by itself once the plan resets. */
  paused?: boolean
  /** Huli: its running turn has said nothing for a while and may be stuck. */
  stalled?: boolean
}

const failed = (node: SessionNode): boolean => showsFailure(node.summary)

const interrupted = (node: SessionNode): boolean => Boolean(node.summary.interrupted)

/** What these run on together, null when nothing. */
export function joinBackground(
  items: readonly (Background | null | undefined)[],
): Background | null {
  let commands = 0
  let subagents = 0
  let workflows = 0
  let workflowAgents = 0
  let monitors = 0
  let scheduled = 0
  let nextScheduledAt: number | undefined
  let unnamed = false
  for (const item of items) {
    commands += item?.commands ?? 0
    subagents += item?.subagents ?? 0
    workflows += item?.workflows ?? 0
    workflowAgents += item?.workflowAgents ?? 0
    monitors += item?.monitors ?? 0
    scheduled += item?.scheduled ?? 0
    if (
      typeof item?.nextScheduledAt === 'number' &&
      Number.isFinite(item.nextScheduledAt) &&
      (nextScheduledAt === undefined || item.nextScheduledAt < nextScheduledAt)
    ) {
      nextScheduledAt = item.nextScheduledAt
    }
    if (item?.unnamed) unnamed = true
  }
  if (commands + subagents + workflows + monitors + scheduled > 0) {
    return {
      commands,
      subagents,
      ...(workflows > 0 ? { workflows, workflowAgents } : {}),
      ...(monitors > 0 ? { monitors } : {}),
      ...(scheduled > 0 ? { scheduled } : {}),
      ...(scheduled > 0 && nextScheduledAt !== undefined ? { nextScheduledAt } : {}),
    }
  }
  return unnamed ? { commands: 0, subagents: 0, unnamed: true } : null
}

const sumBackground = (nodes: readonly SessionNode[]): Background | null =>
  joinBackground(nodes.map((node) => node.summary.stillRunning))

/**
 * A row's status: its own, with its sub-agents' waits and runs; with `rolledUp`, as a collapsed
 * parent shows it, the loudest of it and its sub-sessions.
 */
export function rowStatus(node: SessionNode, rolledUp: boolean): RowStatus {
  const ownUnread = node.summary.attention === 'unread'
  const own: RowStatus = {
    waiting: node.own.permissionCount || (node.summary.folderAsk ? 1 : 0),
    failed: failed(node),
    running: node.own.running,
    interrupted: interrupted(node),
    background: sumBackground([node]),
    starting: node.summary.status === 'starting',
    unread: ownUnread,
    ownUnread,
    childUnread: 0,
    paused: Boolean(node.summary.limitPause),
    stalled: Boolean(node.summary.stall),
  }
  if (!rolledUp || node.children.length === 0) return own
  const childUnread = node.children.reduce(
    (count, child) => count + (child.summary.attention === 'unread' ? 1 : 0),
    0,
  )
  return {
    waiting:
      node.permissionCount ||
      own.waiting ||
      (node.children.some((c) => c.summary.folderAsk) ? 1 : 0),
    failed: own.failed || node.children.some(failed),
    running: node.running,
    interrupted: own.interrupted || node.children.some(interrupted),
    background: sumBackground([node, ...node.children]),
    starting: own.starting,
    unread: ownUnread || childUnread > 0,
    ownUnread,
    childUnread,
    paused: own.paused,
    stalled: own.stalled || node.children.some((child) => Boolean(child.summary.stall)),
  }
}

/** What a Bot's session runs on with between turns, the work and reports owed to it included. */
export function pendingBackground(summary: SessionSummary | undefined): Background | null {
  if (!summary) return null
  const owed =
    summary.workPending === true ||
    (summary.stillRunning === undefined && isWaitingBackground(summary))
  return joinBackground([
    summary.stillRunning,
    owed ? { commands: 0, subagents: 0, unnamed: true } : null,
  ])
}

/** The status of a Bot's chat, by the same marks as a session's; none while its computer is away. */
export function botChatStatus(
  summary: SessionSummary | undefined,
  chat: {
    waiting: boolean
    /** Requests of its sub-agents, which wait on this row too. */
    agentsWaiting: number
    working: boolean
    unread: boolean
    away: boolean
  },
): RowStatus {
  const live = chat.away ? undefined : summary
  const own = chat.waiting ? Math.max(1, live?.permissionCount ?? 0) : 0
  return {
    waiting: chat.away ? 0 : own + chat.agentsWaiting,
    failed: live !== undefined && showsFailure(live),
    running: !chat.away && (chat.working || (live !== undefined && isActivelyRunning(live))),
    interrupted: Boolean(live?.interrupted),
    background: pendingBackground(live),
    starting: live?.status === 'starting',
    unread: chat.unread,
  }
}

/** The status of a Bot's work session in the Bot's own list. */
export function botWorkStatus({ summary, state }: BotOpenWork): RowStatus {
  return {
    waiting: state === 'waiting' ? Math.max(1, summary.directPermissionCount ?? 0) : 0,
    failed: showsFailure(summary),
    running: state === 'running' && !summary.interrupted,
    interrupted: Boolean(summary.interrupted),
    background:
      state === 'background'
        ? (pendingBackground(summary) ?? { commands: 0, subagents: 0, unnamed: true })
        : null,
    starting: false,
    unread: false,
  }
}

/** Whether `SessionIndicator` renders a visible status mark for this row state. */
export function hasSessionIndicator(status: RowStatus, expiring: KnownExpiry | null): boolean {
  return (
    status.waiting > 0 ||
    // Huli: a turn that may be stuck and one paused at the plan limit have marks of their own.
    Boolean(status.stalled) ||
    Boolean(status.paused) ||
    status.failed ||
    status.running ||
    status.interrupted ||
    Boolean(status.background) ||
    status.starting ||
    Boolean(expiring) ||
    status.unread
  )
}

/** What runs on, in words: "a workflow - 12 sub-agents, 2 sub-agents, 1 command". */
export function backgroundText(
  t: TFunction<'sidebar'>,
  {
    commands,
    subagents,
    workflows = 0,
    workflowAgents = 0,
    monitors = 0,
    scheduled = 0,
  }: Background,
) {
  const parts: string[] = []
  if (workflows > 0) {
    const flow =
      workflows === 1
        ? t('stillRunning.workflow')
        : t('stillRunning.workflows', { count: workflows })
    parts.push(
      workflowAgents > 0
        ? t('stillRunning.withAgents', {
            workflow: flow,
            agents: t('stillRunning.subagents', { count: workflowAgents }),
          })
        : flow,
    )
  }
  if (subagents > 0 || workflows + commands + monitors + scheduled === 0) {
    parts.push(t('stillRunning.subagents', { count: subagents }))
  }
  if (commands > 0) parts.push(t('stillRunning.commands', { count: commands }))
  if (monitors > 0) parts.push(t('stillRunning.monitors', { count: monitors }))
  if (scheduled > 0) parts.push(t('stillRunning.scheduled', { count: scheduled }))
  if (monitors + scheduled > 0) return parts.join(t('stillRunning.listSeparator'))
  if (parts.length === 1) return parts[0]!
  if (parts.length === 2) return t('stillRunning.both', { subagents: parts[0], commands: parts[1] })
  return t('stillRunning.three', { first: parts[0], second: parts[1], third: parts[2] })
}
