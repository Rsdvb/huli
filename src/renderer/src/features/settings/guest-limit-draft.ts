// Huli: what the owner has picked so far of what a guest may use (./guest-limit.tsx).

import { ISOLATION_AGENT_ID } from '@shared/isolation'
import { draftEnvironment } from '@shared/isolation-connect'
import type { GuestLimit } from '@shared/remote/guest-limit'
import { optionsOn, useAgentOptionsStore } from '@renderer/stores/agent-options'
import { useHostScope } from '@renderer/stores/host-scope'

/** What is picked so far: a folder's two fields keep what they hold while another kind is chosen. */
export interface LimitDraft {
  kind: GuestLimit['kind'] | 'full'
  path: string
  environment: string
}

/** A new guest gets a folder unless the owner says otherwise. */
export const NEW_LIMIT: LimitDraft = { kind: 'folder', path: '', environment: '' }

export function limitDraft(limit: GuestLimit | undefined): LimitDraft {
  if (limit?.kind === 'folder') return { ...limit }
  return { ...NEW_LIMIT, kind: limit ? 'watch' : 'full' }
}

/** The limit picked, null for a full guest, or undefined while a folder or its VM is missing. */
export function pickedLimit(draft: LimitDraft): GuestLimit | null | undefined {
  const { kind, path, environment } = draft
  if (kind === 'full') return null
  if (kind === 'watch') return { kind }
  return path && environment ? { kind, path, environment } : undefined
}

/** The VMs there are to choose from, by the values the agent names them with. */
export function useGuestVms(): { value: string; name: string }[] {
  const { hostId } = useHostScope()
  const config = useAgentOptionsStore((s) => optionsOn(s, hostId)[ISOLATION_AGENT_ID]?.config)
  return draftEnvironment(ISOLATION_AGENT_ID, config ?? null)?.choices ?? []
}
