import { personalFolder } from '@renderer/stores/personal-folder'
import type { AgentId } from '@shared/thread'
import { readHostDefaultAgent } from '@renderer/features/session/new-session/default-agent'
import { hostOfPath } from '@renderer/lib/host-paths'
import { useAgentsStore } from '@renderer/stores/agents'
import { activeWorkspaceNewSessionScope } from '@renderer/stores/hosts'
import { projectOwnsPath, useProjectsStore } from '@renderer/stores/projects'
import { isScratchFolder, useSessionsStore } from '@renderer/stores/sessions'
import { useViewStore } from '@renderer/stores/view'

export function newSessionStart(
  projectPath: string | null,
  noProject: boolean,
  hostId?: string | null,
): [string | null, AgentId | null, boolean, string | null | undefined] {
  const { projectPath: selected, newSessionDraft, main } = useViewStore.getState()
  const { projects } = useProjectsStore.getState()
  const inScratch =
    !newSessionDraft &&
    projectPath === null &&
    selected !== null &&
    !projects.some((project) => projectOwnsPath(project, selected)) &&
    isScratchFolder(useSessionsStore.getState().byId, selected)
  const resolvedHost =
    hostId !== undefined
      ? hostId
      : inScratch && selected !== null
        ? hostOfPath(selected)
        : undefined
  const draft = main.kind === 'new' ? { ...main, projectPath: selected } : newSessionDraft
  const nextNoProject = noProject || inScratch || (projectPath === null && !!draft?.noProject)
  const automatic = projectPath === null && !nextNoProject && !draft?.botId && !draft?.parentId
  const current = main.kind === 'session' ? useSessionsStore.getState().byId[main.sessionId] : null
  const personal = automatic && current && !current.guest ? selected : null
  const effectiveProject =
    projectPath ?? (current ? selected : null) ?? draft?.projectPath ?? selected
  const targetHost = nextNoProject
    ? (resolvedHost ?? draft?.hostId ?? null)
    : automatic && hostId !== undefined
      ? hostId
      : effectiveProject !== null
        ? hostOfPath(effectiveProject)
        : (resolvedHost ?? draft?.hostId ?? null)
  if (projectPath === null && hostId === undefined) {
    const wsScope = activeWorkspaceNewSessionScope()
    if (wsScope) {
      const targetOffline =
        targetHost !== null &&
        wsScope.remoteHosts.some((host) => host.id === targetHost && !host.online)
      if (!wsScope.memberHostIds.includes(targetHost) || (draft === null && targetOffline)) {
        const defaultHost = wsScope.defaultHostId
        if (nextNoProject) {
          return [
            null,
            readHostDefaultAgent(defaultHost, useAgentsStore.getState()),
            true,
            defaultHost,
          ]
        }
        const firstProject = personalFolder(projects, defaultHost)
        return [
          firstProject,
          readHostDefaultAgent(defaultHost, useAgentsStore.getState()),
          firstProject === null,
          firstProject === null ? defaultHost : undefined,
        ]
      }
    }
  }
  if (automatic && (projects.length || current?.guest)) {
    const path = personalFolder(
      projects,
      targetHost,
      personal,
      draft?.projectPath,
      current?.guest ? null : selected,
    )
    if (!path || path !== (draft?.projectPath ?? selected))
      return [
        path,
        readHostDefaultAgent(targetHost, useAgentsStore.getState()),
        path === null,
        path ? undefined : targetHost,
      ]
  }
  return [
    projectPath,
    readHostDefaultAgent(targetHost, useAgentsStore.getState()),
    noProject || inScratch,
    resolvedHost,
  ]
}
