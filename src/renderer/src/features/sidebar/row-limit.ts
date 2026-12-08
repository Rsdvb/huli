import type { SessionNode, SidebarRow } from '@renderer/stores/sessions'

/** How many of a project's sessions show before "Show N more". */
export const ROWS_SHOWN = 5

/**
 * A group's rows: the first few, and past them any that must stay in sight, such as one waiting
 * for an answer or the one in front; every row once the group shows them all.
 */
export function limitRows<T>(
  tree: readonly T[],
  all: boolean,
  keep: (row: T) => boolean,
): { rows: T[]; hidden: number } {
  if (all || tree.length <= ROWS_SHOWN) return { rows: [...tree], hidden: 0 }
  const rows = tree.filter((node, i) => i < ROWS_SHOWN || keep(node))
  return { rows, hidden: tree.length - rows.length }
}

/** Whether a row stays in sight past the first few: it or a sub-session waits, runs or is in front. */
export function keepInSight(node: SessionNode, shownId: string | null): boolean {
  return (
    node.permissionCount > 0 ||
    node.running ||
    node.summary.id === shownId ||
    node.children.some((child) => child.summary.id === shownId)
  )
}

/** Whether a session's or a task's row stays in sight: it waits, runs or is in front. */
export function rowInSight(row: SidebarRow, shownId: string | null): boolean {
  if (row.kind === 'session') return keepInSight(row.node, shownId)
  const { task, origin } = row
  return (
    task.id === shownId ||
    (origin !== undefined && keepInSight(origin, shownId)) ||
    (task.status === 'running' && (task.needsYou || task.running)) ||
    task.steps.some((step) => step.sessionId !== null && step.sessionId === shownId)
  )
}

/**
 * Every id `rowInSight` compares the shown one with, so a group can ask the view store for the
 * shown id only when it is one of its own: switching sessions then renders the two groups it
 * concerns instead of every project's.
 */
export function sightIds(rows: readonly SidebarRow[]): Set<string> {
  const ids = new Set<string>()
  const node = (n: SessionNode): void => {
    ids.add(n.summary.id)
    for (const child of n.children) ids.add(child.summary.id)
  }
  for (const row of rows) {
    if (row.kind === 'session') {
      node(row.node)
      continue
    }
    ids.add(row.task.id)
    if (row.origin) node(row.origin)
    for (const step of row.task.steps) if (step.sessionId !== null) ids.add(step.sessionId)
  }
  return ids
}
