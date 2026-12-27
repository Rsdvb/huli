import type { Project } from '@shared/agent-host'
import { defaultSessionFolder, sessionFolders } from '@shared/new-session-folders'
import { hostOfPath } from '@renderer/lib/host-paths'
import { activeProjects, findProjectForPath, isFolderMissing } from './projects'
import { useSessionsStore } from './sessions'

// Resolve at navigation time. A guest opening a directory does not make
// it the local user's next project, even when its lastOpenedAt is newer.
export function personalFolder(
  registered: readonly Project[],
  host: string | null,
  ...preferred: (string | null | undefined)[]
) {
  const projects = activeProjects(registered).filter(
    (p) => hostOfPath(p.path) === host && !p.missing,
  )
  const rows = sessionFolders(
    projects,
    Object.values(useSessionsStore.getState().byId),
    true,
  ).filter((r) => {
    const p = findProjectForPath(projects, r.path)
    return p && !isFolderMissing(p, r.path)
  })
  return defaultSessionFolder(rows, preferred)
}
