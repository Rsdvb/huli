// Huli: 共享给访客, as the owner asks for it (tools/huli/README.md, Sessions the owner shares with a
// guest): who may do what in a top-level session, the owner's own or one a guest started, and each
// change of that, told at once to the devices it concerns. Who holds what is `guests.ts`'s to keep.
//
// A session a guest started has its creator: the owner may hold that guest to less in it, and share
// it with the others. Once the creator is no guest of the computer any more, as after it was
// removed and added again with a new code, the owner may give the session to one who is.

import type { HostEvent, SessionSummary } from '@shared/agent-host'
import type { DeviceGuest } from '@shared/remote/device'
import type { GuestAccess, SessionShare, SessionShares } from '@shared/remote/guest'
import { HostError } from './errors'
import type { GuestSessions } from './guests'
import { t } from './i18n'

export interface GuestSharesDeps {
  /** The guests of the computer now. */
  guests(): readonly DeviceGuest[]
  guestSessions: GuestSessions
  /** The host's sessions, which are made after this. */
  sessions(): {
    has(id: string): boolean
    list(): Pick<SessionSummary, 'id' | 'origin' | 'parentId' | 'archivedAt'>[]
    summary(id: string): Pick<SessionSummary, 'id' | 'origin' | 'parentId'>
    sideOf(id: string): string | null
    /** Sends the session's summary out again, to each port as it sees the session now. */
    resendSummary(id: string): void
    unwatch(id: string, port: string): void
  }
  /** The ports of a guest's devices, and an event for some ports alone. */
  ports(guestId: string): string[]
  send(ports: string[], event: HostEvent): void
}

export class GuestShares {
  constructor(private readonly deps: GuestSharesDeps) {}

  /**
   * Each guest and what it may do in the session; with `all` in every session of the same creator,
   * `mixed` where they differ.
   */
  view(sessionId: string, all = false): SessionShares {
    const creator = this.deps.guestSessions.guestOf(sessionId)
    const siblings = creator ? this.startedBy(creator.id, sessionId) : [sessionId]
    const lists = (all ? siblings : [sessionId]).map((id) => this.rows(id))
    const [first, ...rest] = lists
    const guests = first!.map((row): SessionShare => {
      const others = rest.map((list) => list.find((each) => each.id === row.id))
      const merged = { ...row }
      if (others.some((other) => other?.whole)) merged.whole = true
      if (others.every((other) => (other?.access ?? null) === row.access)) return merged
      return { ...merged, access: null, mixed: true }
    })
    if (!creator) return { guests, creator: null }
    return {
      guests,
      creator: {
        id: creator.id,
        name: this.known(creator.id)?.name ?? creator.name,
        here: this.known(creator.id) !== undefined,
        sessions: siblings.length,
      },
    }
  }

  /** Lets a guest do that much in the session, or nothing with null; with `all` as in `view`. */
  share(sessionId: string, guestId: string, access: GuestAccess | null, all = false): void {
    const creator = this.deps.guestSessions.guestOf(sessionId)
    let ids = all && creator ? this.startedBy(creator.id, sessionId) : [sessionId]
    if (access === 'own' && ids.length > 1) {
      // One it may not have whole, as one from another folder, stays as it is.
      const guest = this.known(guestId)
      const fit = ids.filter((id) => guest && this.mayHaveWhole(guest, id))
      if (fit.length > 0) ids = fit
    }
    for (const id of ids) this.shareOne(id, guestId, access)
  }

  /** A guest was removed: what others' sessions were shared with it is taken back. */
  removed(guestId: string): void {
    const { guestSessions } = this.deps
    for (const id of guestSessions.sharedWith(guestId)) this.shareOne(id, guestId, null)
  }

  /**
   * The summaries of the session and of what was started from it go out again, so the guest's
   * devices list them, or are told they went.
   */
  private shareOne(sessionId: string, guestId: string, access: GuestAccess | null): void {
    const { guestSessions } = this.deps
    const sessions = this.deps.sessions()
    const guest =
      this.known(guestId) ??
      guestSessions.sharesOf(sessionId).find((each) => each.id === guestId) ??
      null
    if (!guest) {
      if (access === null) return
      throw new HostError('not_found', t('hostError.noGuest'))
    }
    if (access !== null) this.assertShareable(sessionId)
    if (access === 'approve' && !this.mayApprove(this.known(guestId))) {
      throw new HostError('restricted', t('hostError.notApprove', { name: guest.name }))
    }
    if (access === 'own') {
      if (!this.mayHaveWhole(guest, sessionId)) {
        throw new HostError('restricted', t('hostError.notWhole', { name: guest.name }))
      }
      if (!guestSessions.give(sessionId, guest)) return
    } else if (!guestSessions.share(sessionId, guest, access)) return
    const reached = guestSessions
      .reach(
        sessionId,
        sessions.list().map((s) => s.id),
      )
      .filter((id) => sessions.has(id))
    for (const id of reached) sessions.resendSummary(id)
    if (access !== null) return
    const ports = this.deps.ports(guestId)
    for (const id of reached) {
      if (guestSessions.accessOf(guest, id) !== null) continue
      for (const port of ports) sessions.unwatch(id, port)
      this.deps.send(ports, { type: 'session.removed', sessionId: id })
    }
  }

  private assertShareable(sessionId: string): void {
    const sessions = this.deps.sessions()
    const { origin, parentId } = sessions.summary(sessionId)
    if (origin !== 'user' || parentId !== null || sessions.sideOf(sessionId)) {
      throw new HostError('restricted', t('hostError.notShareable'))
    }
  }

  private known(guestId: string): DeviceGuest | undefined {
    return this.deps.guests().find((guest) => guest.id === guestId)
  }

  /**
   * Whether the guest may have the session whole, as one it started: its creator, or when that one
   * is no guest here any more any other, where what the guest is held to lets it.
   */
  private mayHaveWhole(guest: DeviceGuest, sessionId: string): boolean {
    const { guestSessions } = this.deps
    const creator = guestSessions.guestOf(sessionId)
    if (!creator || (creator.id !== guest.id && this.known(creator.id))) return false
    return guestSessions.fits(guest, sessionId)
  }

  /**
   * Whether the owner may let the guest answer what an agent asks to do: one of the computer held
   * to nothing, as the answer may lead out of the folder another is held to.
   */
  private mayApprove(guest: DeviceGuest | undefined): boolean {
    return guest !== undefined && !guest.limit
  }

  /** The guests of the computer, the session's creator first, and what each may do in it. */
  private rows(sessionId: string): SessionShare[] {
    const { guestSessions } = this.deps
    const creatorId = guestSessions.guestOf(sessionId)?.id
    const now = this.deps.guests()
    const rows = now.map((guest): SessionShare => ({
      id: guest.id,
      name: guest.name,
      access: guestSessions.accessOf(guest, sessionId),
      ...(guest.limit?.kind === 'watch' ? { watch: true } : {}),
      ...(guest.id === creatorId ? { creator: true } : {}),
      ...(this.mayHaveWhole(guest, sessionId) ? { whole: true } : {}),
      ...(this.mayApprove(guest) ? { approves: true } : {}),
    }))
    const known = new Set(now.map((guest) => guest.id))
    return [
      ...rows.filter((row) => row.creator),
      ...rows.filter((row) => !row.creator),
      ...guestSessions.sharesOf(sessionId).filter((share) => !known.has(share.id)),
    ]
  }

  /** The top-level sessions in the lists that a guest started, `sessionId` first. */
  private startedBy(guestId: string, sessionId: string): string[] {
    const { guestSessions } = this.deps
    const sessions = this.deps.sessions()
    const others = sessions
      .list()
      .filter(
        ({ id, origin, parentId, archivedAt }) =>
          id !== sessionId &&
          origin === 'user' &&
          parentId === null &&
          archivedAt === null &&
          !sessions.sideOf(id) &&
          guestSessions.guestOf(id)?.id === guestId,
      )
    return [sessionId, ...others.map(({ id }) => id)]
  }
}
