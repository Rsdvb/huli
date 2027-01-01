// Suggesting the next message after a turn.

import { isExternalAgent } from '@shared/agents'
import { limitsHoldingModel, limitLevel } from '@shared/plan-limits'
import { type SessionView, type ConfigOption, harnessOf, type StopReason } from '@shared/thread'
import type { AgentRuntime } from '../agent-manager/deps'
import type { SessionRecord } from '../storage'
import {
  planModeOn,
  suggestionRoute,
  type SuggestionRoute,
  type SuggestMode,
} from '../next-message'
import type { MarkerSuggestStatus } from '../next-message-marker'
import type { Live, Turn } from './live'
import type { SessionManagerDeps } from './deps'

/** What it needs of the session manager. */
export interface SuggestionsHost {
  // Huli: what the fork adds to it.
  resolvedSuggestMode(record: SessionRecord, freshPrefix?: boolean): SuggestMode
  offerSuggestion(live: Live, text: string): void
  readonly deps: SessionManagerDeps
  readonly shown: Map<string, Set<string>>
  readonly live: Map<string, Live>
  readonly now: () => number
  isPersonalBotMain(record: SessionRecord): boolean
  inFront(sessionId: string): boolean
  stopped(): boolean
  update(live: Live, changes: Partial<SessionView>): void
  isBotWakeupTurn(
    live: Live,
    turn: Pick<Turn, 'entryId' | 'interSession' | 'byAgent' | 'autoCompact'>,
  ): boolean
  modelOptionOf(
    config: readonly ConfigOption[],
    fallbackModel: string | null | undefined,
  ): ConfigOption | undefined
}

/** Asks for the next message to suggest, and counts how that went. */
export class Suggestions {
  /** Content-free counters for hidden-marker next-message suggestions. */
  private readonly markerSuggestCounts: Record<MarkerSuggestStatus, number> = {
    hit: 0,
    miss: 0,
    malformed: 0,
  }

  constructor(private readonly host: SuggestionsHost) {}

  /**
   * Whether `record` should run post-turn next-message suggestions:
   * - foreground interactive user sessions (`origin === 'user'`) and personal Bot chats
   *   (`origin === 'bot_main'` excluding external channels, webhooks, and routines), never
   *   delegated subsessions, workflow steps, routines, or `bot_work` sessions;
   * - skipped on third-party custom providers for Claude Code where full-context suggestion forks
   *   can re-bill uncached main-model tokens on every turn.
   */
  wantsPromptSuggestions(record: SessionRecord): boolean {
    if (!this.host.deps.settings().promptSuggestions || isExternalAgent(record.agentId))
      return false
    if (record.startedBy != null || record.remoteStartedBy != null) {
      return false
    }
    if (record.origin !== 'user' && !this.host.isPersonalBotMain(record)) {
      return false
    }
    if (record.provider && harnessOf(record.agentId) === 'claude-code') return false
    return true
  }

  /** Pauses agent-side post-turn prompt suggestions while a session is not shown in front. */
  syncPromptSuggestionsPaused(live: Live): void {
    const connection = live.connection
    if (!connection?.setPromptSuggestionsPaused || !live.record.acpSessionId) return
    if (!this.wantsPromptSuggestions(live.record)) return
    const paused = this.host.shown.size > 0 && !this.host.inFront(live.id)
    void connection.setPromptSuggestionsPaused(live.record.acpSessionId, paused)
  }

  /** How the session's agent suggests the next message; null when it gives none. */
  suggestionRouteOf(
    record: SessionRecord,
    runtime: AgentRuntime | null | undefined,
    freshPrefix = false,
  ): SuggestionRoute | null {
    if (!runtime || record.origin === 'subagent') return null
    return suggestionRoute(record.agentId, this.host.resolvedSuggestMode(record, freshPrefix))
  }

  /** Whether the session's guide asks for a next-message suggestion at the end of each reply. */
  suggestModeFor(
    record: SessionRecord,
    runtime: AgentRuntime | null | undefined,
    freshPrefix = false,
  ): 'none' | 'marker' {
    if (
      !freshPrefix &&
      harnessOf(record.agentId) === 'codex' &&
      record.acpSessionId !== '' &&
      record.suggestRoute === 'marker'
    ) {
      return 'marker'
    }
    if (!this.wantsPromptSuggestions(record)) return 'none'
    return this.suggestionRouteOf(record, runtime, freshPrefix) === 'marker' ? 'marker' : 'none'
  }

  // Next-message suggestions.

  /** Content-free counters for hidden-marker suggestion outcomes. */
  get markerSuggestionCounts(): Readonly<Record<MarkerSuggestStatus, number>> {
    return { ...this.markerSuggestCounts }
  }

  /** Records a content-free marker suggestion diagnostic outcome (`hit` / `miss` / `malformed`). */
  private recordMarkerSuggestMetric(live: Live, status: MarkerSuggestStatus): void {
    this.markerSuggestCounts[status]++
    const { hit, miss, malformed } = this.markerSuggestCounts
    this.host.deps.diagnostics.log(
      'info',
      `Next-message marker ${status} for ${live.id} (hit=${hit} miss=${miss} malformed=${malformed})`,
    )
  }

  /** Gives the next-message suggestion a normally ended turn's reply carried in its hidden line. */
  suggestNext(live: Live, turn: Turn, stopReason: StopReason): void {
    // A queued message that went on is the next one already.
    if (this.host.stopped() || stopReason !== 'end_turn' || live.turn || live.closing) return
    if (!this.wantsPromptSuggestions(live.record) || planModeOn(live.thread.session.config)) return
    const runtime = this.host.deps.agents.runtime(live.record.agentId)
    const outcome = turn.markerSuggestion
    if (!outcome || this.suggestionRouteOf(live.record, runtime) !== 'marker') return
    this.recordMarkerSuggestMetric(live, outcome.status)
    if (outcome.text !== null) this.host.offerSuggestion(live, outcome.text)
  }

  /** Whether a window that holds back the session's model is 90% used or more. */
  nearPlanLimit(live: Live): boolean {
    const { agentId } = live.record
    if (!this.host.deps.agents.has(agentId)) return false
    const now = this.host.now()
    const model = this.host.modelOptionOf(live.thread.session.config, live.record.model)
    return limitsHoldingModel(this.host.deps.agents.status(agentId)?.limits ?? [], model).some(
      (limit) =>
        !limit.extraUsage &&
        limitLevel(limit) === 'bad' &&
        (limit.resetsAt === null || limit.resetsAt > now),
    )
  }
}
