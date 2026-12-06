import { isWaitingBackground, type SessionSummary, type StillRunning } from '@shared/agent-host'
import { hostErrorText } from './hostErrors'
import { durationText } from './ui/session/format'

// The app's times, said one way (ui/session/format.ts).
export { ago, clockOf, listTime, momentText } from './ui/session/format'

export function needsYou(s: SessionSummary): boolean {
  // Huli: open requests only, as the desktop counts them. Claude Code's status can stay
  // `awaiting_permission` after a sub-agent's request is withdrawn, with nothing left to answer.
  return s.permissionCount > 0 || s.attention === 'permission'
}

/**
 * Huli: whether a turn starts or runs. A turn its agent holds open only while background work runs
 * (`waiting_background`) is between turns, as the desktop shows it; a computer too old to say
 * leaves it running.
 */
export function turnRuns(s: Pick<SessionSummary, 'status' | 'phase'>): boolean {
  return s.status === 'starting' || (s.status === 'running' && !isWaitingBackground(s))
}

/**
 * Huli: what runs on while the session waits only on background work: after its turn ended, or
 * while its agent holds the turn open for it. Null while a turn works or waits for the user, and
 * when nothing runs.
 */
export function backgroundOnly(
  s: Pick<SessionSummary, 'status' | 'phase' | 'stillRunning'>,
): StillRunning | null {
  if (turnRuns(s) || s.status === 'awaiting_permission') return null
  if (s.stillRunning) return s.stillRunning
  return isWaitingBackground(s)
    ? { commands: 0, subagents: 0, reportsBack: true, unnamed: true }
    : null
}

/** What runs on, as the desktop's row says it: 「工作流 · 2 个子 Agent、1 条命令」; null unnamed. */
export function stillRunningText(work: StillRunning): string | null {
  const parts: string[] = []
  const flows = work.workflows ?? 0
  if (flows > 0) {
    const flow = flows === 1 ? '工作流' : `${flows} 个工作流`
    parts.push(work.workflowAgents ? `${flow} · ${work.workflowAgents} 个子 Agent` : flow)
  }
  if (work.subagents > 0) parts.push(`${work.subagents} 个子 Agent`)
  if (work.commands > 0) parts.push(`${work.commands} 条命令`)
  if (work.monitors) parts.push(`${work.monitors} 个监控`)
  if (work.scheduled) parts.push(`${work.scheduled} 个定时任务`)
  return parts.length > 0 ? parts.join('、') : null
}

/** 「后台运行中 · 2 条命令」, or 「后台运行中」 for work without a name. */
export function backgroundLine(work: StillRunning): string {
  const what = stillRunningText(work)
  return what ? `后台运行中 · ${what}` : '后台运行中'
}

/**
 * The sessions with what their sub-sessions and sub-agents wait for, at any depth, counted on them,
 * as the desktop's sidebar counts them on the row that shows them: a list of top-level sessions
 * then says "等你处理" for a parent whose child waits.
 */
export function withChildWaits(
  sessions: ReadonlyMap<string, SessionSummary>,
): Map<string, SessionSummary> {
  const children = new Map<string, SessionSummary[]>()
  for (const s of sessions.values()) {
    if (s.parentId === null || s.archivedAt !== null) continue
    const list = children.get(s.parentId) ?? []
    list.push(s)
    children.set(s.parentId, list)
  }
  const waitsBelow = (id: string, depth: number): number =>
    depth > 8
      ? 0
      : (children.get(id) ?? []).reduce(
          (n, child) =>
            n +
            Math.max(child.permissionCount, needsYou(child) ? 1 : 0) +
            waitsBelow(child.id, depth + 1),
          0,
        )
  const out = new Map<string, SessionSummary>()
  for (const [id, s] of sessions) {
    const below = s.parentId === null ? waitsBelow(id, 0) : 0
    out.set(id, below > 0 ? { ...s, permissionCount: s.permissionCount + below } : s)
  }
  return out
}

/** Pinned first; then what waits for the user, what failed, what runs, the rest; newest first. */
export function listOrder(a: SessionSummary, b: SessionSummary): number {
  const rankOf = (s: SessionSummary) =>
    needsYou(s) ? 0 : s.status === 'failed' || s.attention === 'error' ? 1 : turnRuns(s) ? 2 : 3
  const pinned = Number(b.pinnedAt !== null) - Number(a.pinnedAt !== null)
  return pinned || rankOf(a) - rankOf(b) || b.updatedAt - a.updatedAt
}

export function sessionTitle(s: { title: string | null } | undefined): string {
  return s?.title?.trim() || '新会话'
}

/** A failed request in the user's words: what the computer's code means, never its English. */
export function errorText(error: unknown): string {
  return hostErrorText(error)
}

export function folder(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] ?? path
}

export function sessionBadge(
  s: SessionSummary,
  // The theme's colors this needs, typed here so Node tests can load this file without React Native.
  theme: { warn: string; danger: string; ok: string; accent: string },
): { text: string; color: string } | null {
  if (needsYou(s)) {
    return {
      text: s.permissionCount > 1 ? `等你处理 ${s.permissionCount}` : '等你处理',
      color: theme.warn,
    }
  }
  if (s.status === 'failed' || s.attention === 'error') return { text: '出错', color: theme.danger }
  if (turnRuns(s)) return { text: '运行中', color: theme.ok }
  if (s.status === 'auth_required') return { text: '需要登录', color: theme.warn }
  if (s.attention === 'unread') return { text: '有新回复', color: theme.accent }
  return null
}

export type SessionState = 'waiting' | 'error' | 'live' | 'background' | 'auth' | 'unread'

/** What a session's row shows about it, by importance, with its words; null for a quiet one. */
export function sessionState(s: SessionSummary): { kind: SessionState; text: string } | null {
  if (needsYou(s)) {
    return {
      kind: 'waiting',
      text: s.permissionCount > 1 ? `等你处理 ${s.permissionCount}` : '等你处理',
    }
  }
  if (s.status === 'failed' || s.attention === 'error') return { kind: 'error', text: '出错' }
  // The supervisor's: a running turn that may be stuck, and one its plan limit paused.
  if (s.stall && (s.status === 'running' || s.status === 'awaiting_permission')) {
    return { kind: 'waiting', text: '可能卡住了' }
  }
  if (turnRuns(s)) return { kind: 'live', text: '运行中' }
  if (s.limitPause) return { kind: 'auth', text: '额度恢复后自动继续' }
  const background = backgroundOnly(s)
  if (background) return { kind: 'background', text: backgroundLine(background) }
  if (s.status === 'auth_required') return { kind: 'auth', text: '需要登录' }
  if (s.attention === 'unread') return { kind: 'unread', text: '有新回复' }
  return null
}

/** The greeting for the hour. */
export function greeting(now = new Date()): string {
  const h = now.getHours()
  if (h < 5) return '夜深了'
  if (h >= 5 && h < 12) return '早上好'
  if (h >= 12 && h < 18) return '下午好'
  return '晚上好'
}

/** How long a run worked, the one way the app says a duration. */
export const duration = durationText
