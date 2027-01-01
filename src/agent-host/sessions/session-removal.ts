// Deleting sessions, a project's sessions and empty ones.

import type { SessionSummary } from '@shared/agent-host'
import type { ReleasedQueues } from './released-queue'
import { mayBeEmpty, holdsNothing } from '../empty-sessions'
import { pathKey } from '../paths'
import type { SessionRecord, JsonFileSaveOptions } from '../storage'
import type { StoredThread } from '../threads/model'
import type { IdleCompacts } from './idle-compact'
import type { Live } from './live'
import type { SessionManagerDeps } from './deps'
import type { AtLimitController } from './at-limit'
import type { Drawings } from './drawings'
import type { PluginRouting } from './plugin-routing'
import type { Sends } from '../sends'
import type { SideQuestions } from './side-questions'
import type { DecisionCards } from './decision-cards'
import type { FolderQuestions } from './folder-questions'
import type { PluginSessions } from './plugin-sessions'
import type { WorkViews } from './work-views'
import type { Unqueue } from './unqueue'
import type { AutoFixTurns } from './autofix-turns'
import type { PreparedSessions } from './prepared-sessions'
import type { StallWatch as TurnStalls } from '../stall-watch'
import type { UserContent } from '@shared/thread'
import type { ProjectFolder } from '@shared/agent-host'

/** What it needs of the session manager. */
export interface SessionRemovalHost {
  // Huli: what the fork adds to it.
  readonly epochs: Map<string, string>
  readonly limitTimers: Map<string, ReturnType<typeof setTimeout>>
  readonly limitChecks: Map<string, number>
  readonly stallRetries: Map<string, { entryId: string | null; content: UserContent[] }>
  readonly stalls: TurnStalls
  binTogether(records: readonly SessionRecord[], keepsAgent: boolean): void
  readonly binned: Map<string, SessionRecord>
  toBin(
    record: SessionRecord,
    at: number,
    deletedWith: string | undefined,
    keepsAgent: boolean,
  ): void
  readonly deps: SessionManagerDeps
  readonly drawings: Drawings
  readonly live: Map<string, Live>
  readonly folderQuestions: FolderQuestions
  readonly sideQuestions: SideQuestions
  readonly unqueued: Unqueue
  readonly records: Map<string, SessionRecord>
  readonly lastSummaries: Map<string, SessionSummary>
  readonly serializedRecords: Map<string, string>
  readonly dirtySerializedIds: Set<string>
  readonly pluginSessions: PluginSessions
  readonly missing: Set<string>
  readonly watchers: Map<string, Set<string>>
  readonly workViews: WorkViews
  readonly seqs: Map<string, number>
  readonly idleReleased: Set<string>
  readonly cleanIdleReleased: Set<string>
  readonly releasedQueues: ReleasedQueues
  readonly idleCompacts: IdleCompacts
  readonly configQueues: Map<string, Promise<void>>
  readonly pullRequestsTold: Map<string, Map<string, string>>
  readonly regeneratingTitles: Map<
    string,
    Promise<{ title: string; agent?: string; fallbackFrom?: string }>
  >
  readonly titleMutationSeq: Map<string, number>
  readonly upstreamTitleSyncs: Map<string, { pending: string | null; running: Promise<void> }>
  readonly lastSyncedUpstreamTitles: Map<string, string>
  readonly sends: Sends
  readonly autoFixTurns: AutoFixTurns
  readonly summaryRevs: Map<string, number>
  readonly reviving: Map<string, Promise<Live>>
  readonly releasing: Map<string, Promise<void>>
  readonly preparedSessions: PreparedSessions
  readonly atLimit: AtLimitController
  readonly decisions: DecisionCards
  readonly pluginRouting: PluginRouting
  readonly nonLimitFailedTurns: Set<string>
  readonly atLaunch: Set<string>
  readonly now: () => number
  dropLive(live: Live, options?: { unload?: boolean }): void
  schedulePromptPrefixSweep(): void
  unindexRecordLinks(sessionId: string): void
  isListed(record: SessionRecord | SessionSummary | undefined): boolean
  recordRemovalRevision(sessionId: string, projectKey: string | null): number
  closeAll(
    records: readonly SessionRecord[],
    kept: boolean,
    options?: { preserveOutsideTail?: boolean; keepQueueState?: boolean },
  ): Promise<void>
  saveIndex(dirtyIds?: string | readonly string[], options?: JsonFileSaveOptions): void
  isScratchRecord(
    record: Pick<SessionRecord, 'projectPath' | 'scratch'> &
      Partial<Pick<SessionRecord, 'origin' | 'parentId' | 'projectOwner'>>,
  ): boolean
  owningProjectOf(
    record: Pick<SessionRecord, 'projectPath' | 'projectOwner' | 'scratch'> &
      Partial<Pick<SessionRecord, 'origin' | 'parentId'>>,
  ):
    | {
        path: string
        name: string
        folders?: readonly (string | ProjectFolder)[]
        archivedAt?: number | null
      }
    | undefined
  list(projectPath?: string, options?: { excludeArchived?: boolean }): SessionSummary[]
  settled(sessionId: string): Promise<void>
  emptySessionsRemovedAt(): number | null
  listIncomplete(): boolean
  isCurrent(record: SessionRecord, head: StoredThread['head']): boolean
  children(parentId: string): SessionRecord[]
  indexRecordLinks(record: SessionRecord): void
  touch(sessionId: string): void
  inFront(sessionId: string): boolean
  setEmptySessionsRemovedAt(value: number | null): void
}

/** Removes sessions and what they kept. */
export class SessionRemoval {
  private emptyRemoval: Promise<void> | null = null

  constructor(private readonly host: SessionRemovalHost) {}

  deleteFailed(item: SessionRecord, error: unknown): void {
    this.host.deps.diagnostics.log(
      'warn',
      `session/delete failed for ${item.id}: ${(error as Error).message}`,
    )
  }

  removeThreads(sessionIds: string[]): void {
    if (sessionIds.length === 0) return
    this.host.drawings.removed(sessionIds)
    for (const sessionId of sessionIds) this.host.deps.onThreadHistoryChanged?.(sessionId)
    this.host.deps.threads
      ?.remove(sessionIds)
      .then((sent) => this.host.deps.attachments?.sent.sessionsRemoved(sessionIds, sent ?? []))
      .catch((error: unknown) => {
        this.host.deps.diagnostics.log(
          'warn',
          `Could not remove stored threads: ${(error as Error).message}`,
        )
      })
  }

  /** Forgets a deleted session, with the live one a read or a send brought back meanwhile. */
  forgetDeleted(sessionId: string, deferActivityRefresh = false): void {
    const live = this.host.live.get(sessionId)
    if (live) this.host.dropLive(live)
    this.forget(sessionId, false, { deferActivityRefresh })
  }

  forget(
    sessionId: string,
    prepared = false,
    options: { binned?: boolean; deferActivityRefresh?: boolean } = {},
  ): void {
    const { binned = false, deferActivityRefresh = false } = options
    this.host.folderQuestions.delete(sessionId)
    this.host.sideQuestions.endSide([sessionId], true)
    void this.host.unqueued.discardHeldUnqueued(sessionId)
    this.host.unqueued.discardHeldEdit(sessionId)
    const record = this.host.live.get(sessionId)?.record ?? this.host.records.get(sessionId)
    const hadPrefix =
      record?.promptPrefixRef !== undefined || record?.promptPrefixSnapshot !== undefined
    const known = this.host.records.delete(sessionId) || this.host.lastSummaries.has(sessionId)
    if (hadPrefix) this.host.schedulePromptPrefixSweep()
    this.host.unindexRecordLinks(sessionId)
    this.host.serializedRecords.delete(sessionId)
    this.host.dirtySerializedIds.delete(sessionId)
    this.host.lastSummaries.delete(sessionId)
    this.host.pluginSessions.removed(sessionId)
    this.host.missing.delete(sessionId)
    this.host.watchers.delete(sessionId)
    this.host.workViews.forget(sessionId)
    this.host.seqs.delete(sessionId)
    this.host.epochs.delete(sessionId)
    this.host.idleReleased.delete(sessionId)
    const limitTimer = this.host.limitTimers.get(sessionId)
    if (limitTimer) clearTimeout(limitTimer)
    this.host.limitTimers.delete(sessionId)
    this.host.limitChecks.delete(sessionId)
    this.host.stallRetries.delete(sessionId)
    this.host.stalls.turnEnded(sessionId)
    this.host.cleanIdleReleased.delete(sessionId)
    this.host.releasedQueues.forget(sessionId)
    this.host.idleCompacts.disarm(sessionId)
    this.host.configQueues.delete(sessionId)
    this.host.pullRequestsTold.delete(sessionId)
    this.host.regeneratingTitles.delete(sessionId)
    this.host.titleMutationSeq.delete(sessionId)
    const pendingTitleSync = this.host.upstreamTitleSyncs.get(sessionId)
    if (pendingTitleSync) pendingTitleSync.pending = null
    this.host.lastSyncedUpstreamTitles.delete(sessionId)
    this.host.sends.forget(sessionId)
    if (!binned && record?.origin === 'routine')
      this.host.deps.routine?.current?.sessionGone(sessionId)
    if (!binned && record?.origin === 'task') this.host.deps.task?.current?.sessionGone(sessionId)
    this.host.autoFixTurns.resolveAutoFixTurn(sessionId, { ok: false, error: 'Session closed' })
    let rev: number | undefined
    if (known && !prepared && this.host.isListed(record)) {
      const projectKey = record?.projectPath
        ? pathKey(record.projectPath, this.host.deps.platform)
        : null
      rev = this.host.recordRemovalRevision(sessionId, projectKey)
    } else {
      this.host.summaryRevs.delete(sessionId)
    }
    if (!deferActivityRefresh) this.host.deps.projects.refreshActivity?.()
    if (known || prepared) this.host.deps.events.removed(sessionId, rev, prepared)
  }

  /**
   * Huli: moves every session to the recycle bin, each top-level one an item with its
   * sub-sessions; deleted for good, they leave the agents' transcripts, as clearing the index did.
   */
  async removeAll(): Promise<void> {
    await Promise.allSettled([...this.host.reviving.values(), ...this.host.releasing.values()])
    await Promise.all(
      [...this.host.live.values()].map((l) => this.host.preparedSessions.dropPrepared(l)),
    )
    const live = [...this.host.live.values()]
    await this.host.closeAll(
      live.filter((l) => l.record.origin !== 'subagent').map((l) => l.record),
      true,
    )
    for (const item of live) if (this.host.live.has(item.id)) this.host.dropLive(item)
    const records = [...this.host.records.values()]
    this.host.binTogether(records, true)
    const ids = new Set([...this.host.lastSummaries.keys()])
    for (const id of ids) {
      if (!this.host.binned.has(id)) this.forget(id, false, { deferActivityRefresh: true })
    }
    if (ids.size > 0) this.host.deps.projects.refreshActivity?.()
    this.host.saveIndex()
    this.host.deps.binChanged?.()
  }

  /** Whether a session belongs to the project rooted at `projectPath` under primary-path precedence. */
  private sessionBelongsToProjectRoot(
    item: {
      projectPath: string
      projectOwner?: string | null
      scratch?: boolean
    },
    primaryKey: string,
    fallbackKeys: ReadonlySet<string>,
  ): boolean {
    if (item.scratch === true || this.host.isScratchRecord({ projectPath: item.projectPath })) {
      return false
    }
    const owner = this.host.owningProjectOf({
      projectPath: item.projectPath,
      ...(item.projectOwner ? { projectOwner: item.projectOwner } : {}),
    })
    if (owner) {
      return pathKey(owner.path, this.host.deps.platform) === primaryKey
    }
    return (
      fallbackKeys.has(pathKey(item.projectPath, this.host.deps.platform)) ||
      (item.projectOwner !== undefined &&
        item.projectOwner !== null &&
        pathKey(item.projectOwner, this.host.deps.platform) === primaryKey)
    )
  }

  /**
   * Stops live and prepared sessions belonging to a project while keeping its session index,
   * thread history, and per-session archive state intact.
   */
  async archiveProject(projectPath: string, extraFolders: readonly string[] = []): Promise<void> {
    const primaryKey = pathKey(projectPath, this.host.deps.platform)
    const keys = new Set([
      primaryKey,
      ...extraFolders.map((folder) => pathKey(folder, this.host.deps.platform)),
    ])
    const belongs = (item: {
      projectPath: string
      projectOwner?: string | null
      scratch?: boolean
    }): boolean => this.sessionBelongsToProjectRoot(item, primaryKey, keys)
    await Promise.all(
      [...this.host.live.values()]
        .filter((l) => l.prepared && belongs(l.record))
        .map((l) => this.host.preparedSessions.dropPrepared(l)),
    )
    const inProject = this.host.list().filter((s) => belongs(s))
    await Promise.all(inProject.map((summary) => this.host.settled(summary.id)))
    const records = inProject
      .map((summary) => this.host.live.get(summary.id)?.record ?? this.host.records.get(summary.id))
      .filter((record): record is SessionRecord => record !== undefined)
    if (records.length === 0) return
    await this.host.closeAll(records, true)
    for (const record of records) this.host.atLimit.dropContinue(record.id)
    this.host.deps.events.ended(records.map((record) => record.id))
  }

  /**
   * Huli: moves a project's sessions to the recycle bin with its record, closing live ones first;
   * they come back and go for good with the project, leaving the agents' transcripts as before.
   */
  async removeProject(
    projectPath: string,
    group: string,
    extraFolders: readonly string[] = [],
  ): Promise<void> {
    const primaryKey = pathKey(projectPath, this.host.deps.platform)
    const keys = new Set([
      primaryKey,
      ...extraFolders.map((folder) => pathKey(folder, this.host.deps.platform)),
    ])
    const belongs = (item: {
      projectPath: string
      projectOwner?: string | null
      scratch?: boolean
    }): boolean => this.sessionBelongsToProjectRoot(item, primaryKey, keys)
    const resolveRoot = (record: SessionRecord): SessionRecord => {
      let current = record
      const visited = new Set<string>([current.id])
      while (current.origin === 'subagent' && current.parentId !== null) {
        if (visited.has(current.parentId)) break
        visited.add(current.parentId)
        const parent =
          this.host.live.get(current.parentId)?.record ?? this.host.records.get(current.parentId)
        if (!parent) break
        current = parent
      }
      return current
    }
    await Promise.all(
      [...this.host.live.values()]
        .filter((l) => l.prepared && belongs(l.record))
        .map((l) => this.host.preparedSessions.dropPrepared(l)),
    )
    const ids = new Set<string>([...this.host.records.keys(), ...this.host.live.keys()])
    const recycleRecords: SessionRecord[] = []
    const removedRecords: SessionRecord[] = []
    const retainedRecords: SessionRecord[] = []
    for (const id of ids) {
      const live = this.host.live.get(id)
      if (live?.prepared) continue
      const record = live?.record ?? this.host.records.get(id)
      if (!record) continue
      const root = record.origin === 'subagent' ? resolveRoot(record) : record
      if (!belongs(record) && !belongs(root)) continue
      if (root.origin === 'routine' || root.origin === 'task') {
        retainedRecords.push(record)
      } else if (root.origin !== 'bot_work') {
        recycleRecords.push(record)
      } else {
        removedRecords.push(record)
      }
    }
    const orderChildrenFirst = (list: readonly SessionRecord[]): SessionRecord[] => [
      ...list.filter((record) => record.origin === 'subagent'),
      ...list.filter((record) => record.origin !== 'subagent'),
    ]
    const orderedRecycled = orderChildrenFirst(recycleRecords)
    const orderedRemoved = orderChildrenFirst(removedRecords)
    const orderedRetained = orderChildrenFirst(retainedRecords)
    await Promise.all([
      ...orderedRecycled.map((record) => this.host.settled(record.id)),
      ...orderedRemoved.map((record) => this.host.settled(record.id)),
      ...orderedRetained.map((record) => this.host.settled(record.id)),
    ])
    // Stop and flush live routine/task sessions (and their subagents) without deleting their history.
    const liveRetained = orderedRetained.filter((record) => this.host.live.has(record.id))
    if (liveRetained.length > 0) {
      for (const record of liveRetained) {
        await this.host.decisions.withdrawSessionDecisions(record.id)
      }
      await this.host.closeAll(liveRetained, true)
      for (const record of liveRetained) this.host.atLimit.dropContinue(record.id)
      this.host.deps.events.ended(liveRetained.map((record) => record.id))
    }
    for (const record of [...orderedRecycled, ...orderedRemoved]) {
      await this.host.decisions.withdrawSessionDecisions(record.id)
      this.host.atLimit.clearSession(record.id)
      this.host.pluginRouting.turnStarted(record.id)
      this.host.nonLimitFailedTurns.delete(record.id)
    }
    if (orderedRecycled.length > 0) {
      await this.host.closeAll(orderedRecycled, true)
      this.host.deps.events.ended(orderedRecycled.map((record) => record.id))
      const at = this.host.now()
      for (const record of orderedRecycled) {
        const live = this.host.live.get(record.id)
        if (live) this.host.dropLive(live)
        this.host.toBin(record, at, group, true)
      }
      this.host.deps.projects.refreshActivity?.()
      this.host.saveIndex()
      this.host.deps.binChanged?.()
    }
    if (orderedRemoved.length > 0) {
      await this.host.closeAll(orderedRemoved, false)
      const removedIds = orderedRemoved.map((record) => record.id)
      this.host.deps.events.ended(removedIds)
      for (const record of orderedRemoved) {
        this.forgetDeleted(record.id, true)
      }
      this.host.deps.projects.refreshActivity?.()
      this.host.saveIndex([])
      this.host.deps.agentInbox?.removeForSessions(removedIds)
      this.removeThreads(removedIds)
    }
  }

  /**
   * The one-time removal of the sessions New sub-session left with no message, before it opened
   * New session: `removeEmpty`, unless the index records that it ran. The renderer asks for it
   * once it has connected, with `keep`, the sessions that hold an unsent draft.
   */
  removeEmptyOnce(keep: readonly string[] = []): Promise<void> {
    // The run records itself before it removes the threads, so a caller meanwhile waits for it.
    if (
      !this.emptyRemoval &&
      this.host.emptySessionsRemovedAt() === null &&
      !this.host.listIncomplete()
    ) {
      this.emptyRemoval = this.removeEmpty(new Set(keep))
    }
    return this.emptyRemoval ?? Promise.resolve()
  }

  /**
   * Removes from the index, with their stored threads, the sessions that were in it at launch and
   * hold no message (`mayBeEmpty`, with a stored thread that `holdsNothing`), unless one is in
   * `keep`, in use, or has a sub-session that stays. One whose thread cannot be read stays. The
   * agents' own histories are left alone: the index does not say which sessions Kettu
   * created and which it imported.
   */
  private async removeEmpty(keep: ReadonlySet<string>): Promise<void> {
    const store = this.host.deps.threads
    if (!store) return
    const candidates = [...this.host.records.values()].filter(
      (record) =>
        record.origin !== 'routine' && this.host.atLaunch.has(record.id) && mayBeEmpty(record),
    )
    const empty = new Set<string>()
    await Promise.all(
      candidates.map(async (record) => {
        try {
          const page = await store.page(record.id)
          if (page && this.host.isCurrent(record, page.head) && holdsNothing(page))
            empty.add(record.id)
        } catch (error) {
          this.host.deps.diagnostics.log(
            'warn',
            `Could not read the thread of session ${record.id}, so it stays: ${(error as Error).message}`,
          )
        }
      }),
    )
    // Checked again after the reads, which a renderer may have used to show or use one.
    const decided = new Map<string, boolean>()
    const removable = (id: string): boolean => {
      const known = decided.get(id)
      if (known !== undefined) return known
      decided.set(id, false) // a loop of parents keeps them all
      const record = this.host.records.get(id)
      const yes =
        !!record &&
        empty.has(id) &&
        mayBeEmpty(record) &&
        !keep.has(id) &&
        !this.inUse(id) &&
        this.host.children(id).every((child) => removable(child.id))
      decided.set(id, yes)
      return yes
    }
    const removed = [...empty].filter(removable)
    // Huli: into the recycle bin, which keeps their threads; the agents' histories stay as before.
    this.host.binTogether(
      removed.map((id) => this.host.records.get(id)!),
      true,
    )
    this.host.setEmptySessionsRemovedAt(this.host.now())
    this.host.saveIndex()
    if (removed.length > 0) this.host.deps.binChanged?.()
    this.host.deps.diagnostics.log(
      'info',
      `Moved ${removed.length} session${removed.length === 1 ? '' : 's'} that held no message to the recycle bin; this runs once`,
    )
  }

  /** Live, shown or watched by a port, or being brought back or let go. */
  private inUse(sessionId: string): boolean {
    return (
      this.host.live.has(sessionId) ||
      this.host.inFront(sessionId) ||
      this.host.watchers.has(sessionId) ||
      this.host.reviving.has(sessionId) ||
      this.host.releasing.has(sessionId)
    )
  }
}
