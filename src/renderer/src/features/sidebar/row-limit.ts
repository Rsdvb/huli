import {
  keepInSight as keepNodeInSight,
  limitSidebarRows,
  rowInSight as sidebarRowInSight,
} from '@shared/sidebar-drafts'
import { SIDEBAR_ROWS_SHOWN } from '@shared/sidebar-reveal'
import { allTaskStepSessionIds } from '@shared/workflow-step-rows'
import type { SessionNode, SidebarRow } from '@renderer/stores/sessions'

/** How many of a project's sessions show before "Show N more". */
export const ROWS_SHOWN = SIDEBAR_ROWS_SHOWN

/**
 * A group's rows: the first few, and past them any that must stay in sight, such as one waiting
 * for an answer, holding an unsent draft, or the one in front; every row once the group shows them
 * all.
 */
export function limitRows<T>(
  tree: readonly T[],
  all: boolean,
  keep: (row: T) => boolean,
): { rows: T[]; hidden: number } {
  return limitSidebarRows(tree, all, keep, ROWS_SHOWN)
}

/**
 * Whether a row stays in sight past the first few: pinned in project, waiting, running, in front,
 * or holding an unsent composer draft (itself or in a sub-session).
 */
export function keepInSight(
  node: SessionNode,
  shownId: string | null,
  draftedIds?: ReadonlySet<string>,
): boolean {
  return keepNodeInSight(node, shownId, draftedIds)
}

/** Whether a session's or a task's row stays in sight: it waits, runs, has a draft, or is in front. */
export function rowInSight(
  row: SidebarRow,
  shownId: string | null,
  draftedIds?: ReadonlySet<string>,
): boolean {
  return sidebarRowInSight(row, shownId, draftedIds)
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
    for (const id of allTaskStepSessionIds(row.task)) ids.add(id)
  }
  return ids
}
