// Huli: what the owner's list of guests asks of the agent host when it changes: a folder a guest was
// given is held from git and opened as a project, and a guest held to less than before has its
// turns stopped that now lie outside it (tools/huli/README.md, Guests on the owner's computer).

import type { Project, SessionSummary } from '@shared/agent-host'
import type { DeviceGuest } from '@shared/remote/device'
import type { SessionShare } from '@shared/remote/guest'
import { sameFolder, sameLimit } from '@shared/remote/guest-limit'
import type { GuestSessions } from './guests'
import type { LogFn } from './storage'

export interface GuestHoldsDeps {
  guestSessions: GuestSessions
  projects: { list(): Project[]; add(folder: string, options: { own: true }): Promise<unknown> }
  sessions: {
    list(): Pick<SessionSummary, 'id' | 'status'>[]
    cancel(id: string): Promise<unknown>
  }
  log: LogFn
}

/** The owner's list went from `before` to `now`. */
export function holdGuests(
  deps: GuestHoldsDeps,
  before: readonly DeviceGuest[],
  now: readonly DeviceGuest[],
): void {
  for (const guest of now) {
    const { limit } = guest
    if (limit?.kind === 'folder') void openFolder(deps, limit.path)
    const known = before.find((each) => each.id === guest.id)
    if (known && !sameLimit(known.limit, limit)) stopOutside(deps, guest)
  }
}

/** A guest's folder is a project here, as New session on its device starts in one. */
async function openFolder(deps: GuestHoldsDeps, folder: string): Promise<void> {
  // First of all, since opening it as a project reads its git.
  deps.guestSessions.holdFolder(folder)
  try {
    const open = deps.projects
      .list()
      .some((project) => sameFolder(project.path, folder) && !project.archivedAt)
    if (!open) await deps.projects.add(folder, { own: true })
  } catch (error) {
    deps.log('warn', `Could not open a guest's folder: ${(error as Error).message}`)
  }
}

/** The guest's devices, which connect again, get its sessions as it may use them now. */
function stopOutside(deps: GuestHoldsDeps, guest: DeviceGuest): void {
  for (const { id, status } of deps.sessions.list()) {
    if (deps.guestSessions.guestOf(id)?.id !== guest.id) continue
    const busy = status === 'running' || status === 'awaiting_permission'
    if (!busy || deps.guestSessions.accessOf(guest, id) === 'own') continue
    void deps.sessions.cancel(id).catch(() => undefined)
  }
}

/** Whether a guest is still held to the folder, which then stays held from git. */
export function hasFolder(guests: readonly DeviceGuest[], folder: string): boolean {
  return guests.some(({ limit }) => limit?.kind === 'folder' && sameFolder(folder, limit.path))
}

/** The VMs guests are held to, which no other session may run in. */
export function guestVms(guests: readonly DeviceGuest[]): string[] {
  return guests.flatMap(({ limit }) => (limit?.kind === 'folder' ? [limit.environment] : []))
}

/** Each guest of the computer, and what the owner lets it do in a session with these shares. */
export function sharesWith(
  guests: readonly DeviceGuest[],
  shares: readonly SessionShare[],
): SessionShare[] {
  const known = new Set(guests.map((guest) => guest.id))
  return [
    ...guests.map(({ id, name, limit }): SessionShare => {
      const access = shares.find((share) => share.id === id)?.access ?? null
      return limit?.kind === 'watch'
        ? { id, name, access: access && 'view', watch: true }
        : { id, name, access }
    }),
    ...shares.filter((share) => !known.has(share.id)),
  ]
}
