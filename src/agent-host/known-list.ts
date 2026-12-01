// Huli: `agents.list` with `known`, the hashes of the statuses a paired device holds by id
// (AGENT_LIST_KNOWN_FEATURE): it gets every id in order and only the statuses not as it holds them.

import type { KnownItems } from '@shared/agent-host'
import { itemHash } from '@shared/remote/host-lists'

export function knownItems<T extends { id: string }>(
  list: T[],
  known: Readonly<Record<string, string>>,
): KnownItems<T> {
  return {
    order: list.map((item) => item.id),
    changed: list.filter(
      (item) => !Object.hasOwn(known, item.id) || known[item.id] !== itemHash(item),
    ),
  }
}
