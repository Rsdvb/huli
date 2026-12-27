import type { Project, SessionSummary } from './agent-host'
import { normalizeProjectPathKey as key, projectFoldersList } from './project-ownership'

type Activity = Pick<
  SessionSummary,
  'projectPath' | 'projectOwner' | 'guest' | 'scratch' | 'parentId' | 'archivedAt' | 'updatedAt'
>
export interface SessionFolder {
  path: string
  name?: string
  count: number
  at: number
  guestOnly: boolean
}

// Registered folders remain available for intentional selection. Only personal
// conversations may add an unlisted folder or promote a shared one to default.
export function sessionFolders(
  projects: readonly Project[],
  sessions: Iterable<Activity>,
  includeUnlisted = false,
): SessionFolder[] {
  const rows = new Map<string, SessionFolder>()
  const excluded = new Set<string>()
  const guest = new Set<string>()
  const owned = new Set<string>()
  const keys = new Map<string, string>()
  function normalized(path: string) {
    let value = keys.get(path)
    if (value === undefined) {
      value = key(path)
      keys.set(path, value)
    }
    return value
  }
  for (const p of projects) {
    const id = normalized(p.path)
    if (p.missing || p.archivedAt != null) excluded.add(id)
    else
      rows.set(id, { path: p.path, name: p.name, count: 0, at: p.lastOpenedAt, guestOnly: false })
    for (const folder of projectFoldersList(p)) {
      const source = normalized(folder)
      if (
        source !== id &&
        (p.archivedAt != null ||
          p.missing ||
          p.missingFolders?.some((f) => normalized(f) === source))
      )
        excluded.add(source)
    }
  }
  for (const s of sessions) {
    if (!s.projectPath || s.scratch) continue
    const id = normalized(s.projectPath)
    const owner = s.projectOwner ? normalized(s.projectOwner) : id
    if (s.guest) {
      guest.add(owner)
      guest.add(id)
      continue
    }
    if (s.parentId != null || s.archivedAt != null) continue
    owned.add(owner)
    let row = rows.get(id)
    if (!row) {
      if (excluded.has(id) || !includeUnlisted) continue
      row = { path: s.projectPath, count: 0, at: 0, guestOnly: false }
      rows.set(id, row)
    }
    row.at = row.count ? Math.max(s.updatedAt, row.at) : s.updatedAt
    row.count++
  }
  for (const id of guest) {
    const row = rows.get(id)
    if (row && !row.count && !owned.has(id)) row.guestOnly = true
  }
  return [...rows.values()].sort(
    (a, b) =>
      Number(a.guestOnly) - Number(b.guestOnly) ||
      Number(!!b.count) - Number(!!a.count) ||
      b.at - a.at,
  )
}

export function defaultSessionFolder(
  rows: SessionFolder[],
  preferred: readonly (string | null | undefined)[],
) {
  for (const path of preferred) {
    if (!path) continue
    const id = key(path)
    const match = rows.find((r) => !r.guestOnly && key(r.path) === id)
    if (match) return match.path
  }
  return rows.find((row) => !row.guestOnly)?.path ?? null
}
