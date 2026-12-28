// The rows of the home list, from the sessions of one computer or of all of them: 需要你处理, 正在
// 运行 and 置顶 first, then the user's folders and the projects as groups that fold and show their
// latest few (按项目分组), or one list by time (按时间). A session shows once, in the first part that
// takes it; snoozed and settled ones show last, in 已推迟 and 已收起. Pure, so the screen only
// renders what this returns.

import type { SessionSummary } from '@shared/agent-host'
import { shownFolders, type SessionFolder } from '@shared/session-folders'
import { rankBy } from '@shared/session-order'
import type { TaskSummary } from '@shared/workflow'
import { folder as folderName, listOrder, needsYou, turnRuns } from './sessions'
import { parked } from './tidy'

// Here rather than in prefs, so the Node tests that load this file never reach React Native.
export type HomeGrouping = 'project' | 'time'

/** A session with the computer it is on. */
export interface Placed {
  session: SessionSummary
  computer: string
}

export type GroupKind = 'folder' | 'project' | 'scratch'

export interface Group {
  key: string
  kind: GroupKind
  computer: string
  title: string
  count: number
  collapsed: boolean
  /** The folder a folder group stands for. */
  folder?: SessionFolder
  projectPath?: string
}

export type HomeItem =
  | { kind: 'section'; key: string; title: string; count: number; waiting?: boolean }
  | { kind: 'group'; key: string; group: Group }
  | { kind: 'session'; key: string; placed: Placed }
  | { kind: 'task'; key: string; task: TaskSummary }
  | { kind: 'more'; key: string; group: string; hidden: number; total: number }
  // Huli: the sessions that wait for the user as one card that answers them in place.
  | { kind: 'needs'; key: string; items: Placed[] }

/** How many of a group's sessions show until it is opened all the way. */
export const GROUP_PREVIEW = 3

export interface HomeInput {
  /** Top-level sessions to list, of every computer shown, archived ones only when asked. */
  sessions: readonly Placed[]
  /** Each computer's folders, by computer id. */
  folders: ReadonlyMap<string, readonly SessionFolder[]>
  /** Project names, by `computer\0path`. */
  projectNames: ReadonlyMap<string, string>
  tasks: readonly TaskSummary[]
  /** Task ids whose waits count on the task rather than its sessions. */
  taskIds: ReadonlySet<string>
  grouping: HomeGrouping
  /** Project groups the user closed, by key. */
  collapsed: ReadonlySet<string>
  /** Groups opened past their first few, by key. */
  expanded: ReadonlySet<string>
  /** Empty folders show too, as places to drop into, unless a project filter is on. */
  showEmptyFolders: boolean
  /**
   * Huli: each project's own order of its sessions, as its host keeps it for every window and phone
   * (shared/session-order.ts), by `projectKey`; a project without one goes by latest activity.
   */
  projectOrders?: ReadonlyMap<string, readonly string[] | null | undefined>
  /** Huli: the sessions that wait show as one card (需要你) rather than as rows, as when not selecting. */
  needsCard?: boolean
}

export const placedKey = (p: Placed) => `${p.computer}\0${p.session.id}`
export const projectKey = (computer: string, path: string) => `${computer}\0${path}`

const byOrder = (a: Placed, b: Placed) => listOrder(a.session, b.session)
const byTime = (a: Placed, b: Placed) => b.session.updatedAt - a.session.updatedAt
// A running session's `updatedAt` moves with every streamed step, which reordered the 正在运行
// rows several times a second, under the finger: they go by when their turn started instead.
const started = (p: Placed) => p.session.turnStartedAt ?? p.session.createdAt
const byStart = (a: Placed, b: Placed) =>
  started(b) - started(a) || (placedKey(a) < placedKey(b) ? -1 : 1)

export function homeItems(input: HomeInput): HomeItem[] {
  const out: HomeItem[] = []
  const taken = new Set<string>()
  const ownWait = (p: Placed) =>
    needsYou(p.session) && !(p.session.task && input.taskIds.has(p.session.task.taskId))
  const sessions = input.sessions
  const sessionItems = (p: Placed): HomeItem[] => [
    { kind: 'session', key: placedKey(p), placed: p },
  ]
  const take = (list: Placed[]) => {
    for (const p of list) taken.add(placedKey(p))
    return list
  }
  // Huli: snoozed and settled sessions leave every part above for their own at the end (会话整理).
  const snoozed = take(
    sessions
      .filter((p) => parked(p.session) === 'snoozed')
      .sort((a, b) => (a.session.snooze?.until ?? 0) - (b.session.snooze?.until ?? 0)),
  )
  const settled = take(
    sessions
      .filter((p) => parked(p.session) === 'settled')
      .sort((a, b) => (b.session.settled?.at ?? 0) - (a.session.settled?.at ?? 0)),
  )
  const pushParked = () => {
    if (snoozed.length > 0) {
      out.push({ kind: 'section', key: '__snoozed', title: '已推迟', count: snoozed.length })
      for (const p of snoozed) out.push(...sessionItems(p))
    }
    if (settled.length > 0) {
      out.push({ kind: 'section', key: '__settled', title: '已收起', count: settled.length })
      const shown = input.expanded.has('__settled') ? settled : settled.slice(0, GROUP_PREVIEW)
      for (const p of shown) out.push(...sessionItems(p))
      if (settled.length > shown.length) {
        out.push({
          kind: 'more',
          key: 'more:__settled',
          group: '__settled',
          hidden: settled.length - shown.length,
          total: settled.length,
        })
      }
    }
  }
  const live = sessions.filter((p) => p.session.archivedAt === null && !parked(p.session))

  const needing = take(live.filter(ownWait).sort(byOrder))
  if (needing.length + input.tasks.length > 0) {
    out.push({
      kind: 'section',
      key: '__waiting',
      title: '需要你处理',
      count: needing.length + input.tasks.length,
      waiting: true,
    })
    for (const t of input.tasks) out.push({ kind: 'task', key: `task:${t.id}`, task: t })
    if (input.needsCard && needing.length > 0) {
      out.push({ kind: 'needs', key: '__needs', items: needing })
    } else {
      for (const p of needing) out.push(...sessionItems(p))
    }
  }

  const running = take(
    live.filter((p) => !taken.has(placedKey(p)) && turnRuns(p.session)).sort(byStart),
  )
  if (running.length > 0) {
    out.push({ kind: 'section', key: '__running', title: '正在运行', count: running.length })
    for (const p of running) out.push(...sessionItems(p))
  }

  const pinned = take(
    live
      .filter((p) => !taken.has(placedKey(p)) && p.session.pinnedAt !== null)
      // In the order they were pinned, as the desktop's sidebar and the 需求 list keep them.
      .sort((a, b) => (a.session.pinnedAt ?? 0) - (b.session.pinnedAt ?? 0)),
  )
  if (pinned.length > 0) {
    out.push({ kind: 'section', key: '__pinned', title: '置顶', count: pinned.length })
    for (const p of pinned) out.push(...sessionItems(p))
  }

  const rest = sessions.filter((p) => !taken.has(placedKey(p)))

  if (input.grouping === 'time') {
    const list = [...rest].sort(byTime)
    if (list.length > 0) {
      out.push({ kind: 'section', key: '__recent', title: '最近', count: list.length })
      for (const p of list) out.push(...sessionItems(p))
    }
    pushParked()
    return out
  }

  // Huli: a folder's or a project's own order once the user dragged one (会话排序), new ones first.
  const ownOrder = (group: Omit<Group, 'count'>) =>
    group.folder
      ? group.folder.manual
        ? group.folder.sessionIds
        : null
      : group.projectPath
        ? input.projectOrders?.get(projectKey(group.computer, group.projectPath))
        : null
  const pushGroup = (group: Omit<Group, 'count'>, members: Placed[]) => {
    const rank = rankBy(
      ownOrder(group),
      (p: Placed) => [p.session.id],
      (p) => -p.session.updatedAt,
    )
    const list = [...members].sort((a, b) => rank(a) - rank(b))
    out.push({ kind: 'group', key: group.key, group: { ...group, count: list.length } })
    if (group.collapsed) return
    const all = input.expanded.has(group.key)
    const shown = all ? list : list.slice(0, GROUP_PREVIEW)
    for (const p of shown) out.push(...sessionItems(p))
    if (list.length > shown.length) {
      out.push({
        kind: 'more',
        key: `more:${group.key}`,
        group: group.key,
        hidden: list.length - shown.length,
        total: list.length,
      })
    }
  }

  // Folders: each computer's, pinned first, in the user's order.
  const inFolder = new Map<string, Placed[]>()
  const folderOf = new Map<string, string>()
  for (const [computer, folders] of input.folders) {
    for (const f of folders) {
      for (const id of f.sessionIds) {
        const key = `${computer}\0${id}`
        if (!folderOf.has(key)) folderOf.set(key, `${computer}\0${f.id}`)
      }
    }
  }
  for (const p of rest) {
    const f = folderOf.get(placedKey(p))
    if (!f) continue
    const members = inFolder.get(f)
    if (members) members.push(p)
    else inFolder.set(f, [p])
  }
  const folderGroups: { group: Omit<Group, 'count'>; members: Placed[] }[] = []
  for (const [computer, folders] of input.folders) {
    for (const f of shownFolders(folders)) {
      const members = inFolder.get(`${computer}\0${f.id}`) ?? []
      if (members.length === 0 && !input.showEmptyFolders) continue
      const key = `folder:${computer}\0${f.id}`
      folderGroups.push({
        group: {
          key,
          kind: 'folder',
          computer,
          title: f.name,
          // Huli: a guest's own fold of it, on the phone, turns the owner's around.
          collapsed: f.collapsed !== input.collapsed.has(key),
          folder: f,
        },
        members,
      })
    }
  }
  // Pinned folders of every computer before the rest.
  folderGroups.sort((a, b) => Number(!!b.group.folder?.pinned) - Number(!!a.group.folder?.pinned))
  if (folderGroups.length > 0) {
    out.push({ kind: 'section', key: '__folders', title: '文件夹', count: folderGroups.length })
    for (const { group, members } of folderGroups) pushGroup(group, members)
  }

  // Projects: the latest active first, 无项目 among them by its own latest.
  const byProject = new Map<
    string,
    { computer: string; path: string | null; list: Placed[]; latest: number }
  >()
  for (const p of rest) {
    if (folderOf.has(placedKey(p))) continue
    const path = p.session.scratch ? null : p.session.projectPath
    const key = path === null ? `scratch:${p.computer}` : `project:${projectKey(p.computer, path)}`
    const entry = byProject.get(key) ?? { computer: p.computer, path, list: [], latest: -Infinity }
    entry.latest = Math.max(entry.latest, p.session.updatedAt)
    entry.list.push(p)
    byProject.set(key, entry)
  }
  const projects = [...byProject.entries()].sort((a, b) => b[1].latest - a[1].latest)
  if (projects.length > 0) {
    out.push({
      kind: 'section',
      key: '__projects',
      title: folderGroups.length > 0 ? '未分组' : '项目',
      count: projects.length,
    })
    for (const [key, { computer, path, list }] of projects) {
      const title =
        path === null
          ? '无项目'
          : (input.projectNames.get(projectKey(computer, path)) ?? folderName(path))
      pushGroup(
        {
          key,
          kind: path === null ? 'scratch' : 'project',
          computer,
          title,
          collapsed: input.collapsed.has(key),
          ...(path !== null ? { projectPath: path } : {}),
        },
        list,
      )
    }
  }
  pushParked()
  return out
}

// A running row is sorted by turn start, not its constantly moving updatedAt.
// Keep section/group rows and sort order on heartbeats, but always deliver the
// new summary to the row, menus and the needs card.
function samePosition(a: SessionSummary, b: SessionSummary): boolean {
  if (
    a.id !== b.id ||
    a.scratch !== b.scratch ||
    a.projectPath !== b.projectPath ||
    a.archivedAt !== b.archivedAt ||
    a.pinnedAt !== b.pinnedAt ||
    a.snooze?.until !== b.snooze?.until ||
    a.settled?.at !== b.settled?.at ||
    a.task?.taskId !== b.task?.taskId ||
    needsYou(a) !== needsYou(b) ||
    turnRuns(a) !== turnRuns(b) ||
    a.status !== b.status ||
    a.attention !== b.attention ||
    a.turnStartedAt !== b.turnStartedAt ||
    a.createdAt !== b.createdAt
  )
    return false
  return (
    a.updatedAt === b.updatedAt ||
    (a.archivedAt === null && !parked(a) && !needsYou(a) && turnRuns(a))
  )
}

export function homeRows() {
  let previous: HomeInput | undefined
  let rows: HomeItem[] = []
  return (input: HomeInput): HomeItem[] => {
    const old = previous
    previous = input
    if (
      !old ||
      old.sessions.length !== input.sessions.length ||
      old.folders !== input.folders ||
      old.projectNames !== input.projectNames ||
      old.tasks !== input.tasks ||
      old.taskIds !== input.taskIds ||
      old.grouping !== input.grouping ||
      old.collapsed !== input.collapsed ||
      old.expanded !== input.expanded ||
      old.showEmptyFolders !== input.showEmptyFolders ||
      old.projectOrders !== input.projectOrders ||
      old.needsCard !== input.needsCard
    ) {
      return (rows = homeItems(input))
    }
    const changed = new Map<string, Placed>()
    for (let i = 0; i < input.sessions.length; i++) {
      const a = old.sessions[i]!,
        b = input.sessions[i]!
      if (a.computer !== b.computer) return (rows = homeItems(input))
      if (a.session === b.session) continue
      if (!samePosition(a.session, b.session)) return (rows = homeItems(input))
      changed.set(placedKey(b), b)
    }
    if (!changed.size) return rows
    rows = rows.map((row) => {
      if (row.kind === 'session' && changed.has(row.key))
        return { ...row, placed: changed.get(row.key)! }
      if (row.kind === 'needs')
        return { ...row, items: row.items.map((p) => changed.get(placedKey(p)) ?? p) }
      return row
    })
    return rows
  }
}
