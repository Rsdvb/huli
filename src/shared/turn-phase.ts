// What the agent is doing now in its running turn, read from the thread's latest entries. The
// desktop's working row and the thread's nine dots show it, and the agent host puts it in a
// session's summary, so a device, its Live Activity and the notch island can say it too.

import type { Patch, ThreadState, ToolEntry, ToolKind, TurnWaitState } from './thread'

export type TurnPhaseName =
  | 'thinking'
  | 'execute'
  | 'read'
  | 'search'
  | 'fetch'
  | 'edit'
  | 'writing'
  | 'compacting'
  | 'approval'
  | 'waiting_model'
  | 'working'

/**
 * What the agent is doing now in its running turn. For a tool call's work, `count` is how many
 * such calls run at once; it is 1 otherwise. A wait on questions alone reads as `question`, one for
 * the user's answer rather than approval.
 */
export interface TurnPhase {
  /** Huli: `waiting_background` only here, never in a summary's `working`, which phones read. */
  phase: TurnPhaseName | 'question' | 'waiting_background'
  count: number
}

/**
 * Huli: the phase and, for a tool call's work, the title of the latest such call, as the command.
 * It keeps `approval` for a wait on questions too, as the devices that read the summary's
 * `working` know no other.
 */
export interface TurnWork {
  phase: TurnPhaseName
  count: number
  step: string | null
}

const TOOL_PHASES: Partial<Record<ToolKind, TurnPhaseName>> = {
  execute: 'execute',
  read: 'read',
  search: 'search',
  fetch: 'fetch',
  edit: 'edit',
  delete: 'edit',
  move: 'edit',
}

const WORKING: TurnWork = { phase: 'working', count: 1, step: null }

// Entries that carry no output of their own, so the phase comes from what is before them.
const QUIET = new Set([
  'plan',
  'notice',
  'git',
  'artifact',
  'subagent',
  'session_started',
  'memory',
  'recall',
  'control_ask',
  'control_note',
  'task_delivery',
  'plugin_denial',
  'plugin_approval',
  'remote_delegation',
  'ssh_alert',
])

// The phase is read on every streamed chunk, so a long run of tool calls is read no further back.
const LOOKBACK = 64

interface TurnRead {
  work: TurnWork
  /** The latest running tool call the phase comes from. */
  tool: ToolEntry | null
  /** The thought that streams, while the agent thinks. */
  thought: string | null
}

const quiet = (work: TurnWork): TurnRead => ({ work, tool: null, thought: null })

function readTurn(state: ThreadState | null | undefined): TurnRead {
  if (!state) return quiet(WORKING)
  if (state.session.status === 'awaiting_permission') {
    return quiet({ phase: 'approval', count: 1, step: null })
  }
  const modelWait = state.session.status === 'running' ? (state.session.modelWait ?? null) : null
  const silent: TurnWork | null = modelWait
    ? { phase: 'waiting_model', count: modelWait.attempt ?? 1, step: null }
    : null
  const waitingModel: TurnWork | null =
    silent ?? (estimatesThought(state) ? { phase: 'thinking', count: 1, step: null } : null)
  // Waiting only on background work, the turn does nothing of its own: work for the summary.
  if (state.session.waitingBackground) return quiet(WORKING)
  const { order, byId } = state
  const running: ToolEntry[] = []
  let tools = false
  for (let i = order.length - 1; i >= Math.max(0, order.length - LOOKBACK); i--) {
    const entry = byId[order[i]!]
    if (!entry) continue
    if (entry.kind === 'user' && entry.steered) continue
    if (entry.kind === 'tool') {
      tools = true
      if (entry.status === 'pending' || entry.status === 'in_progress') running.push(entry)
      continue
    }
    // A subagent's card after the message: the agent waits on it rather than writes.
    if (entry.kind === 'subagent' && !tools)
      return quiet(waitingModel ? { ...waitingModel, step: null } : WORKING)
    // A pending control request waits for the user instead of continuing an earlier writing phase.
    if (entry.kind === 'control_ask' && entry.outcome === null && !tools) return quiet(WORKING)
    // A blocking GenUI card waits for the user instead of continuing an earlier writing phase.
    if (entry.kind === 'genui' && entry.status === 'waiting' && !tools) return quiet(WORKING)
    if (entry.kind === 'decision' && entry.blocking && entry.status === 'waiting' && !tools) {
      return quiet(WORKING)
    }
    if (
      entry.kind === 'file_access' &&
      entry.source === 'tool' &&
      entry.outcome === null &&
      !tools
    ) {
      return quiet(WORKING)
    }
    if (
      QUIET.has(entry.kind) ||
      entry.kind === 'genui' ||
      entry.kind === 'decision' ||
      entry.kind === 'file_access'
    ) {
      continue
    }
    if (tools) break
    if (waitingModel && entry.kind !== 'compaction') return quiet({ ...waitingModel, step: null })
    if (entry.kind === 'thought') {
      return entry.streaming
        ? { work: { phase: 'thinking', count: 1, step: null }, tool: null, thought: entry.markdown }
        : quiet(WORKING)
    }
    if (entry.kind === 'agent') {
      return quiet(entry.streaming ? { phase: 'writing', count: 1, step: null } : WORKING)
    }
    if (entry.kind === 'compaction' && entry.status === 'in_progress') {
      return quiet({ phase: 'compacting', count: 1, step: null })
    }
    // The turn's own message, or anything that ends a step.
    return quiet(WORKING)
  }
  const latest = running[0]
  const phase = latest && TOOL_PHASES[latest.toolKind]
  if (!phase) return quiet(latest ? WORKING : (waitingModel ?? WORKING))
  const work = {
    phase,
    count: running.filter((tool) => TOOL_PHASES[tool.toolKind] === phase).length,
    step: latest.title || null,
  }
  return { work, tool: latest, thought: null }
}

/**
 * The phase, from the turn's latest entries: a thought or a message of the agent that streams, or
 * the latest of the tool calls at the end that still runs. Finished tool calls at the end are
 * work between steps.
 */
export function turnWork(state: ThreadState | null | undefined): TurnWork {
  return readTurn(state).work
}

/**
 * The phase with what it works on, as a person would say it: the file a call reads or edits, the
 * command it runs, what it searches for, or the heading of the thought being written.
 */
export interface TurnDoing {
  phase: TurnPhaseName
  count: number
  /** One line; null when there is nothing to name. */
  detail: string | null
  /** Whether `detail` is a search's query, which reads in quotes. */
  quoted: boolean
}

const firstLine = (text: string): string => text.trim().split('\n', 1)[0]!.trim()

const baseName = (path: string): string =>
  path
    .replace(/[\\/]+$/, '')
    .split(/[\\/]/)
    .pop() || path

// "x", `x`, “x” or 'x'; the last one in a title is what a search looks for (Grep's pattern comes
// after its --include="...", Glob's pattern after its path).
const QUOTED = /"([^"\n]+)"|`([^`\n]+)`|“([^”\n]+)”|'([^'\n]+)'/g

function lastQuoted(title: string): string | null {
  let found: string | null = null
  for (const match of title.matchAll(QUOTED)) {
    found = match[1] ?? match[2] ?? match[3] ?? match[4] ?? null
  }
  return found
}

// A heading alone on its line, closed: "**Checking the quota**".
const HEADING = /^[ \t]*(?:\*\*|__)([^\n*_]+?)(?:\*\*|__)[ \t]*$/gm

let headingKept: { markdown: string; heading: string | null } | null = null

/** The latest heading in a thought that streams, as the agent's reasoning summaries mark them. */
export function thoughtHeading(markdown: string): string | null {
  if (headingKept?.markdown === markdown) return headingKept.heading
  let heading: string | null = null
  for (const match of markdown.matchAll(HEADING)) heading = match[1]!.trim() || heading
  headingKept = { markdown, heading }
  return heading
}

function toolDetail(tool: ToolEntry): { detail: string | null; quoted: boolean } {
  const plain = (detail: string | null) => ({ detail: detail || null, quoted: false })
  switch (tool.toolKind) {
    case 'read':
    case 'edit':
    case 'delete':
    case 'move': {
      const diff = tool.content.find((c) => c.type === 'diff')
      const path = tool.locations[0]?.path ?? (diff?.type === 'diff' ? diff.path : undefined)
      if (path) return plain(baseName(path))
      return plain(
        firstLine(
          tool.title.replace(
            /^(read|edit|write|delete|move|读取|编辑|写入|读取笔记本|编辑笔记本)\s+/i,
            '',
          ),
        ),
      )
    }
    case 'execute':
      // Without the input, the title is the agent's own label and may already say "Run".
      return plain(firstLine(tool.rawInput ?? tool.title.replace(/^run\s+/i, '')))
    case 'search':
    case 'fetch': {
      const query = lastQuoted(tool.title)
      if (query) return { detail: query.trim(), quoted: true }
      return plain(
        firstLine(tool.title.replace(/^(?:fetch|搜索网页|搜索内容|查找文件|访问网页)\s+/i, '')),
      )
    }
    default:
      return plain(null)
  }
}

/** What the agent is doing now, with what it works on; see `TurnDoing`. */
export function turnDoing(state: ThreadState | null | undefined): TurnDoing {
  const { work, tool, thought } = readTurn(state)
  const base = { phase: work.phase, count: work.count }
  if (tool) return { ...base, ...toolDetail(tool) }
  if (thought !== null) return { ...base, detail: thoughtHeading(thought), quoted: false }
  return { ...base, detail: null, quoted: false }
}

/** The phase alone, as the desktop, the summary's `phase` and the notch island read it. */
export function turnPhase(state: ThreadState | null | undefined): TurnPhase {
  if (state && state.session.status !== 'awaiting_permission' && state.session.waitingBackground) {
    return { phase: 'waiting_background', count: 1 }
  }
  const { phase, count } = turnWork(state)
  return phase === 'approval' && awaitsAnswer(state)
    ? { phase: 'question', count }
    : { phase, count }
}

function estimatesThought({ session }: ThreadState): boolean {
  return session.status === 'running' && (session.thinkingTokens ?? null) !== null
}

/** What a `waiting_model` phase says, on every surface that names it. */
export type ModelWaitKind = 'waiting' | 'preparing' | 'retrying'

/**
 * Whether the quiet turn retries, prepares its next step after a thought or reply, or still waits
 * for the first output of a response.
 */
export function modelWaitKind(wait: TurnWaitState | null | undefined): ModelWaitKind {
  if (wait?.attempt !== undefined) return 'retrying'
  return wait?.responded ? 'preparing' : 'waiting'
}

/** A step of the model's response: a thought or text it wrote, or work that a new response follows. */
export type ResponseStep = 'output' | 'work'

// Entries whose changes say nothing of where the response stands.
const ASIDE = new Set(['notice', 'git', 'turn_end'])

/**
 * The latest step `patches` carry, given the thread after them: `output` for a thought, which some
 * agents keep empty, or reply text, `work` for a tool call or anything else in the turn, null when
 * neither moved.
 */
export function latestResponseStep(
  thread: Pick<ThreadState, 'byId'>,
  patches: readonly Patch[],
): ResponseStep | null {
  for (let i = patches.length - 1; i >= 0; i--) {
    const patch = patches[i]!
    if (patch.op === 'entry.appendOutput') return 'work'
    let text: string | undefined
    let id: string
    if (patch.op === 'entry.add') {
      id = patch.entry.id
      if (patch.entry.kind === 'thought') return 'output'
      text = patch.entry.kind === 'agent' ? patch.entry.markdown : undefined
    } else if (patch.op === 'entry.appendText') {
      id = patch.id
      text = patch.text
    } else if (patch.op === 'entry.update') {
      id = patch.id
      text =
        'markdown' in patch.changes && typeof patch.changes.markdown === 'string'
          ? patch.changes.markdown
          : undefined
    } else {
      continue
    }
    const kind = patch.op === 'entry.add' ? patch.entry.kind : thread.byId[id]?.kind
    if (kind === undefined || ASIDE.has(kind)) continue
    if (kind !== 'agent' && kind !== 'thought') return 'work'
    if (text) return 'output'
  }
  return null
}

/**
 * The streaming agent message that currently owns the turn's `writing` phase, or null when another
 * phase owns the turn. Shares `turnPhase`'s quiet-entry and boundary rules so an active running
 * turn reports `phase === 'writing'` if and only if a streaming agent entry carries it.
 */
export function writingEntryId(state: ThreadState | null | undefined): string | null {
  if (!state) return null
  if (
    state.session.status !== 'running' ||
    state.session.waitingBackground ||
    state.session.modelWait != null ||
    estimatesThought(state)
  ) {
    return null
  }
  const { order, byId } = state
  for (let i = order.length - 1; i >= Math.max(0, order.length - LOOKBACK); i--) {
    const entry = byId[order[i]!]
    if (!entry) continue
    // A subagent's card after the message: the agent waits on it rather than writes.
    if (entry.kind === 'subagent') return null
    // A pending control request waits for the user, so TurnStatus owns the indicator.
    if (entry.kind === 'control_ask' && entry.outcome === null) return null
    // A blocking GenUI card waits for the user, so TurnStatus owns the indicator.
    if (entry.kind === 'genui' && entry.status === 'waiting') return null
    if (entry.kind === 'decision' && entry.blocking && entry.status === 'waiting') return null
    if (entry.kind === 'file_access' && entry.source === 'tool' && entry.outcome === null) {
      return null
    }
    if (
      QUIET.has(entry.kind) ||
      entry.kind === 'genui' ||
      entry.kind === 'decision' ||
      entry.kind === 'file_access'
    ) {
      continue
    }
    return entry.kind === 'agent' && entry.streaming ? entry.id : null
  }
  return null
}

/**
 * Whether what the session waits on is a question to answer, not a permission, a plan or an MCP
 * server's request to decide: every pending request is one, as the thread's cards tell them apart.
 */
export function awaitsAnswer(state: ThreadState | null | undefined): boolean {
  if (!state) return false
  const { order, byId } = state
  let asked = false
  for (let i = order.length - 1; i >= Math.max(0, order.length - LOOKBACK); i--) {
    const entry = byId[order[i]!]
    if (entry?.kind === 'genui' && entry.status === 'waiting') {
      asked = true
      continue
    }
    if (entry?.kind === 'decision' && entry.blocking && entry.status === 'waiting') {
      asked = true
      continue
    }
    if (entry?.kind !== 'tool' || !entry.permission) continue
    const { plan, elicitation, questions } = entry.permission
    if (plan || elicitation || (!questions && entry.question === undefined)) return false
    asked = true
  }
  return asked
}

/**
 * The message the agent is still writing, when it is the turn's latest entry; once anything else
 * follows it, it reads as written even before the agent says so. An agent that streams messages
 * without ending each, as ACP's do, leaves every message of the turn streaming until it ends.
 */
export function writingId(state: ThreadState | null | undefined): string | null {
  if (!state) return null
  for (let i = state.order.length - 1; i >= 0; i--) {
    const entry = state.byId[state.order[i]!]
    // A plan or a notice may land while the message still streams; a subagent's card follows it.
    if (!entry || entry.kind === 'plan' || entry.kind === 'notice') continue
    return entry.kind === 'agent' && entry.streaming ? entry.id : null
  }
  return null
}

/**
 * Silence window (ms) before a streaming agent reply with no incoming prose yields its `writing`
 * mark back to `TurnStatus` (`working`), avoiding a frozen-looking UI while the model generates
 * large tool-call arguments.
 */
export const WRITING_STALL_MS = 6_000

/**
 * Per-session prose activity for the currently streaming agent reply. Held ephemerally by the
 * renderer without mutating persisted thread data or wire protocol.
 */
export interface WritingActivity {
  /** Agent entry id currently owning the raw `writing` phase (`writingEntryId(state)`). */
  readonly entryId: string
  /** Monotonic timestamp (ms) when `entryId` started streaming or last received non-empty prose. */
  readonly lastTextAt: number
  /** Observed markdown length at the latest state, used to detect growth across snapshot resyncs. */
  readonly markdownLength: number
  /** True when a `plan` entry was added or updated after the latest prose text on `entryId`. */
  readonly planUpdatedAfterText: boolean
}

function hasPlanAfter(state: ThreadState, entryId: string): boolean {
  const { order, byId } = state
  for (let i = order.length - 1; i >= Math.max(0, order.length - LOOKBACK); i--) {
    const id = order[i]!
    if (id === entryId) return false
    if (byId[id]?.kind === 'plan') return true
  }
  return false
}

function isPlanEntryId(
  id: string,
  prevState: ThreadState | null | undefined,
  nextState: ThreadState | null | undefined,
): boolean {
  return nextState?.byId[id]?.kind === 'plan' || prevState?.byId[id]?.kind === 'plan'
}

/**
 * Whether the tracked streaming reply should yield the turn indicator to `TurnStatus` (`working`):
 * either a `plan` update arrived after its last prose chunk, or no new prose arrived for at least
 * `thresholdMs`.
 */
export function isWritingStalled(
  activity: WritingActivity | null | undefined,
  now: number,
  thresholdMs = WRITING_STALL_MS,
): boolean {
  if (!activity) return false
  if (activity.planUpdatedAfterText) return true
  return now - activity.lastTextAt >= thresholdMs
}

/**
 * Milliseconds remaining until `activity` reaches the silence stall threshold, `0` when already
 * past the threshold, or `null` when no silence timer is needed (not writing or already stalled by
 * a `plan` update).
 */
export function writingStallDelayMs(
  activity: WritingActivity | null | undefined,
  now: number,
  thresholdMs = WRITING_STALL_MS,
): number | null {
  if (!activity || activity.planUpdatedAfterText) return null
  const elapsed = Math.max(0, now - activity.lastTextAt)
  const remaining = thresholdMs - elapsed
  return remaining > 0 ? remaining : 0
}

/**
 * Reconciles writing activity against a full thread snapshot (initial open, reconnect, or
 * `thread.reset`). Preserves the prior timer/plan state when the same streaming entry resyncs with
 * unchanged markdown so resyncs never cause a 6-second flicker.
 */
export function syncWritingActivitySnapshot(
  prev: WritingActivity | null | undefined,
  state: ThreadState | null | undefined,
  now: number,
): WritingActivity | null {
  const activeId = writingEntryId(state)
  if (!activeId || !state) return null
  const entry = state.byId[activeId]
  const markdownLength = entry?.kind === 'agent' ? entry.markdown.length : 0
  if (prev && prev.entryId === activeId) {
    if (markdownLength !== prev.markdownLength && markdownLength > 0) {
      return {
        entryId: activeId,
        lastTextAt: now,
        markdownLength,
        planUpdatedAfterText: false,
      }
    }
    return prev
  }
  return {
    entryId: activeId,
    lastTextAt: now,
    markdownLength,
    planUpdatedAfterText: hasPlanAfter(state, activeId),
  }
}

/**
 * Advances writing activity across one applied patch batch in patch order:
 * - non-empty prose on the active writing entry refreshes `lastTextAt` and clears any stall;
 * - a `plan` add/update marks `planUpdatedAfterText` so the UI yields immediately to `TurnStatus`;
 * - non-prose patches (such as token usage updates or other entries) leave the silence clock intact.
 */
export function advanceWritingActivity(
  prev: WritingActivity | null | undefined,
  prevState: ThreadState | null | undefined,
  nextState: ThreadState | null | undefined,
  patches: readonly Patch[],
  now: number,
): WritingActivity | null {
  let lastReset = -1
  for (let i = patches.length - 1; i >= 0; i--) {
    if (patches[i]!.op === 'thread.reset') {
      lastReset = i
      break
    }
  }
  if (lastReset >= 0 && lastReset === patches.length - 1) {
    return syncWritingActivitySnapshot(prev, nextState, now)
  }

  const activeId = writingEntryId(nextState)
  if (!activeId || !nextState) return null
  const nextEntry = nextState.byId[activeId]
  const markdownLength = nextEntry?.kind === 'agent' ? nextEntry.markdown.length : 0

  const start = lastReset >= 0 ? lastReset + 1 : 0
  const sameEntry = lastReset < 0 && prev?.entryId === activeId
  let lastTextAt = sameEntry ? prev.lastTextAt : now
  let planUpdatedAfterText = sameEntry ? prev.planUpdatedAfterText : false
  const prevEntry = lastReset < 0 ? prevState?.byId[activeId] : undefined
  let seenMarkdown = prevEntry?.kind === 'agent' ? prevEntry.markdown : ''

  for (let i = start; i < patches.length; i++) {
    const patch = patches[i]!
    switch (patch.op) {
      case 'entry.add':
        if (patch.entry.id === activeId && patch.entry.kind === 'agent') {
          lastTextAt = now
          planUpdatedAfterText = false
          seenMarkdown = patch.entry.markdown
        } else if (patch.entry.kind === 'plan') {
          planUpdatedAfterText = true
        }
        break
      case 'entry.appendText':
        if (patch.id === activeId && patch.text.length > 0) {
          lastTextAt = now
          planUpdatedAfterText = false
          seenMarkdown += patch.text
        }
        break
      case 'entry.update':
        if (
          patch.id === activeId &&
          'markdown' in patch.changes &&
          typeof patch.changes.markdown === 'string'
        ) {
          if (patch.changes.markdown.length > 0 && patch.changes.markdown !== seenMarkdown) {
            lastTextAt = now
            planUpdatedAfterText = false
          }
          seenMarkdown = patch.changes.markdown
        } else if (isPlanEntryId(patch.id, prevState, nextState)) {
          planUpdatedAfterText = true
        }
        break
      default:
        break
    }
  }

  return {
    entryId: activeId,
    lastTextAt,
    markdownLength,
    planUpdatedAfterText,
  }
}

/**
 * Effective turn phase after applying writing-stall fallback: yields `writing` to `working` when
 * the streaming reply has gone silent or been interleaved by a `plan` update.
 */
export function effectiveTurnPhase(
  state: ThreadState | null | undefined,
  writingStalled: boolean,
): TurnPhase {
  const raw = turnPhase(state)
  if (writingStalled && raw.phase === 'writing') return WORKING
  return raw
}

/**
 * Effective agent entry id owning the inline `writing` indicator, or `null` when writing has
 * stalled and yielded the turn mark to `TurnStatus`.
 */
export function effectiveWritingEntryId(
  state: ThreadState | null | undefined,
  writingStalled: boolean,
): string | null {
  if (writingStalled) return null
  return writingEntryId(state)
}
