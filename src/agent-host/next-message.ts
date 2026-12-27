// The next-message suggestion for agents without one of their own: Codex and Antigravity end each
// reply with a hidden line that the host takes out. Huli: every other way asked the model again each
// turn, so an agent that gives no such line gives no suggestion. The host shows a turn's suggestion
// only once the turn ends normally.

import { harnessOf } from '@shared/agents'
import type { AgentId, ConfigOption, SessionView } from '@shared/thread'
import type { SessionRecord } from './storage'
import {
  HIDDEN_INSTRUCTIONS,
  NATIVE_SIDE_BOUNDARY,
  SIDE_INSTRUCTIONS,
  SIDE_TURN_REMINDER,
} from './side-chat'

/** The tool sessions of earlier versions called; their stored calls still show no row. */
export const SUGGEST_TOOL = 'suggest_next_message'
/** Environment variable overriding Antigravity's next-message suggestion route (`marker` | `off`). */
export const AGY_SUGGEST_ENV = 'KETTU_AGY_SUGGEST'
/** Environment variable overriding Codex's next-message suggestion route (`marker` | `off`). */
export const CODEX_SUGGEST_ENV = 'KETTU_CODEX_SUGGEST'
/** A suggestion's characters at most: the composer shows one line of it. */
export const SUGGESTION_CHARS = 300

/** Whether an agent that suggests in its reply is asked to. */
export type SuggestMode = 'marker' | 'off'

/** How an agent suggests: Claude Code's own prompt suggestions, or a hidden line ending its reply. */
export type SuggestionRoute = 'claude' | 'marker'

function suggestMode(raw: string | undefined): SuggestMode {
  return raw?.trim().toLowerCase() === 'off' ? 'off' : 'marker'
}

/** Resolves Antigravity's suggestion mode from `KETTU_AGY_SUGGEST` (`marker` by default). */
export function agySuggestMode(raw: string | undefined = process.env[AGY_SUGGEST_ENV]) {
  return suggestMode(raw)
}

/** Resolves Codex's suggestion mode from `KETTU_CODEX_SUGGEST` (`marker` by default). */
export function codexSuggestMode(raw: string | undefined = process.env[CODEX_SUGGEST_ENV]) {
  return suggestMode(raw)
}

/** The way the agent suggests; null for one that gives no suggestion. */
export function suggestionRoute(agentId: AgentId, mode: SuggestMode): SuggestionRoute | null {
  const harness = harnessOf(agentId)
  if (harness === 'claude-code') return 'claude'
  if (harness !== 'codex' && harness !== 'antigravity') return null
  return mode === 'marker' ? 'marker' : null
}

/**
 * Resolves the persisted `suggestRoute` after switching a session to `agentId`:
 * - when resuming an earlier native thread (`resumingEarlier`), pins the new agent's current
 *   default route (or `'off'` when suggestions are ineligible/disabled), since the session's own
 *   start no longer says what the thread was told;
 * - when starting a fresh native thread, clears any previous agent's route so `attachOptions`
 *   resolves and pins the new agent's current default on Turn 1.
 */
export function switchedSuggestRoute(
  agentId: AgentId,
  origin: SessionView['origin'] | undefined,
  wantsSuggestions: boolean,
  resumingEarlier: boolean,
  agyMode: SuggestMode = agySuggestMode(),
  codexMode: SuggestMode = codexSuggestMode(),
): SuggestMode | undefined {
  if (origin === 'subagent' || !resumingEarlier) return undefined
  const harness = harnessOf(agentId)
  if (harness === 'codex') return wantsSuggestions ? codexMode : 'off'
  if (harness === 'antigravity') return wantsSuggestions ? agyMode : 'off'
  return undefined
}

/** Applies `switchedSuggestRoute` to `record` in place after switching agents. */
export function applySwitchedSuggestRoute(
  record: {
    agentId: AgentId
    origin?: SessionView['origin']
    acpSessionId: string
    suggestRoute?: SessionRecord['suggestRoute']
  },
  wantsSuggestions: boolean,
): void {
  const next = switchedSuggestRoute(
    record.agentId,
    record.origin,
    wantsSuggestions,
    record.acpSessionId !== '',
  )
  if (next !== undefined) record.suggestRoute = next
  else delete record.suggestRoute
}

/** Whether the session is in plan mode, where no suggestion is given, as Claude Code gives none. */
export function planModeOn(config: readonly ConfigOption[]): boolean {
  return config.some(
    (option) =>
      (option.category === 'mode' || option.id === 'collaboration_mode') && option.value === 'plan',
  )
}

/**
 * The instruction given to agents that emit the next-message suggestion as a hidden trailing HTML
 * comment.
 */
export const SUGGEST_MARKER_PROMPT =
  'At the very end of your final reply in each turn, append a single trailing line ' +
  "`<!--kettu-next: MESSAGE-->` where MESSAGE is one short line in the user's language, written " +
  'as they would type their most likely next message, with no quotes, label, or explanation. ' +
  'Place it outside any code block. Close all code fences first (use a longer outer fence, ' +
  'such as four backticks, when quoting Markdown that contains code blocks). ' +
  'Omit it if nothing likely comes next. ' +
  'Subagents must not emit it.'

const PROMPT_ECHO_PREFIX_LEN = 40

function normalizePromptText(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim()
}

const INTERNAL_PROMPT_PREFIXES: readonly string[] = [
  ...SIDE_INSTRUCTIONS.split('\n'),
  ...HIDDEN_INSTRUCTIONS.split('\n'),
  SIDE_TURN_REMINDER,
  NATIVE_SIDE_BOUNDARY,
  SUGGEST_MARKER_PROMPT,
]
  .map((line) => normalizePromptText(line).slice(0, PROMPT_ECHO_PREFIX_LEN))
  .filter((line) => line.length >= PROMPT_ECHO_PREFIX_LEN)

/**
 * Whether a candidate suggestion echoes Kettu's own side-chat or next-message instructions instead
 * of a user follow-up (for example from a prompt-echoing adapter or a confused model).
 */
export function echoesInternalPrompt(text: string): boolean {
  const normalized = normalizePromptText(text)
  if (/^side question\s*[:：]?$/i.test(normalized)) return true
  return INTERNAL_PROMPT_PREFIXES.some((prefix) => normalized.includes(prefix))
}

/**
 * A suggestion as the composer shows it, from what an agent answered: the first line that says
 * something, without quotes or a label; null for none.
 */
export function suggestionText(answer: string): string | null {
  const line = answer
    .split('\n')
    .map((text) => text.trim())
    .find((text) => text !== '' && !/^```/.test(text))
  if (line === undefined) return null
  let text = line
    .replace(/^>\s*/, '')
    .replace(/^(?:user|next message|suggestion)\s*[:：]\s*/i, '')
    .trim()
  const quoted = /^(["'`“‘「『])(.*)(["'`”’」』])$/u.exec(text)
  if (quoted) text = quoted[2]!.trim()
  if (text === '' || /^none\.?$/i.test(text) || echoesInternalPrompt(text)) return null
  return [...text].slice(0, SUGGESTION_CHARS).join('')
}
