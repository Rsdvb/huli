import type { Project } from '@shared/agent-host'
import {
  BOT_COLLAPSED_LIMIT,
  BOT_ITEM,
  botItemValue,
  buildProjectGroups,
  collectNewSessionBotTargets,
  isBotHostAway,
  isMoreBotsValue,
  matchesProjectMenuItem,
  MORE_BOTS,
  NO_PROJECT,
  OPEN_ON,
  OPEN_PROJECT,
  parseBotItemValue,
  resolveBotHomeHost,
  sortPinnedProjects,
  type NewSessionBotTarget,
  type ProjectGroup,
  type ProjectGroupsOptions,
} from '@shared/new-session-targets'
import { hostOfPath } from '@renderer/lib/host-paths'
import type { OtherHost } from '@renderer/stores/hosts'

export {
  BOT_COLLAPSED_LIMIT,
  BOT_ITEM,
  botItemValue,
  collectNewSessionBotTargets,
  isBotHostAway,
  isMoreBotsValue,
  matchesProjectMenuItem,
  MORE_BOTS,
  NO_PROJECT,
  OPEN_ON,
  OPEN_PROJECT,
  parseBotItemValue,
  resolveBotHomeHost,
  sortPinnedProjects,
  type NewSessionBotTarget,
  type ProjectGroup,
  type ProjectGroupsOptions,
}

// Huli: Clone from Git... and New empty project..., beside Open project... on this computer.
export const CLONE_PROJECT = '\0clone-project'
export const EMPTY_PROJECT = '\0empty-project'
export const LOCAL_NEW = [OPEN_PROJECT, CLONE_PROJECT, EMPTY_PROJECT]

/**
 * The groups of the menu: No project, pinned then recent projects (or grouped by host with pinned
 * projects first once there are other hosts), optional Bots after projects and before Open
 * project…, and Open last. With `scope`, one host's projects alone (null being this computer),
 * including No project on that host.
 */
export function projectGroups(
  projects: readonly Project[],
  hosts: readonly OtherHost[],
  scope?: string | null,
  options?: ProjectGroupsOptions,
): ProjectGroup[] {
  return buildProjectGroups(projects, hosts, hostOfPath, scope, options).map((group) =>
    group.value === 'open'
      ? {
          ...group,
          items: group.items.flatMap((item) => (item === OPEN_PROJECT ? LOCAL_NEW : [item])),
        }
      : group,
  )
}
