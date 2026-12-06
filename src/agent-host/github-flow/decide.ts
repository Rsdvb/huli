// Huli: what the GitHub flow decides from what gh read: which GitHub events start a routine's run.
// No I/O here.

import type { GithubEvent, RunCause } from '@shared/github-flow'
import { t } from '../i18n'
import type { StoredTriggerCursor } from '../storage'
import type { OpenedPullRequest, PullRequestChecks } from './gh-api'

/** The most keys a routine remembers of the events it ran for. */
export const SEEN_KEPT = 200

const ISSUE_BODY_CHARS = 4000

/** Keeps the newest keys, the order they were met in. */
export function remember(seen: readonly string[], keys: readonly string[]): string[] {
  const next = [...seen.filter((key) => !keys.includes(key)), ...keys]
  return next.slice(-SEEN_KEPT)
}

function cut(value: string, chars: number): string {
  const trimmed = value.trim()
  const list = Array.from(trimmed)
  return list.length > chars ? `${list.slice(0, chars).join('').trimEnd()}…` : trimmed
}

// Routine triggers

/** What a routine's trigger remembers between reads; kept in the host's file. */
export type TriggerCursor = StoredTriggerCursor

/** What one read of the repository found, for the trigger's kind. */
export type TriggerSnapshot =
  | {
      kind: 'issue_opened'
      issues: {
        url: string
        number: number
        title: string
        body: string
        createdAt: number
        labels: string[]
      }[]
    }
  | { kind: 'pr_opened'; pulls: OpenedPullRequest[] }
  | { kind: 'checks_failed'; prs: PullRequestChecks[] }
  | { kind: 'pushed'; branch: string; oid: string | null }
  | { kind: 'behind'; branch: string; base: string; oid: string | null; behind: number | null }

/** An event that starts a run: what it is, and what the run's prompt gets about it. */
export interface TriggerFire {
  key: string
  cause: RunCause
  context: string
}

/**
 * The events a read found that the routine has not run for, oldest first, and the keys that the
 * first read takes as the state things are in. Only issues and pull requests opened after the
 * trigger was armed count; checks, pushes and a branch behind count from the first read on.
 */
export function triggerFires(
  event: GithubEvent,
  snapshot: TriggerSnapshot,
  cursor: TriggerCursor,
): { fires: TriggerFire[]; quiet: string[] } {
  const seen = new Set(cursor.seen)
  const fires: TriggerFire[] = []
  const quiet: string[] = []
  const found = (fire: TriggerFire, baseline: boolean): void => {
    if (seen.has(fire.key)) return
    if (baseline && !cursor.baselined) quiet.push(fire.key)
    else fires.push(fire)
  }
  if (event.kind === 'issue_opened' && snapshot.kind === 'issue_opened') {
    const label = event.label?.toLowerCase() ?? null
    for (const issue of [...snapshot.issues].sort((a, b) => a.number - b.number)) {
      if (issue.createdAt <= cursor.armedAt) continue
      if (label !== null && !issue.labels.some((name) => name.toLowerCase() === label)) continue
      const title = `#${issue.number} ${issue.title}`
      found(
        {
          key: `issue:${issue.number}`,
          cause: { kind: 'issue_opened', title, url: issue.url },
          context: [
            t('githubFlow.event.issue', { title }),
            issue.url,
            ...(issue.body.trim() ? ['', cut(issue.body, ISSUE_BODY_CHARS)] : []),
          ].join('\n'),
        },
        false,
      )
    }
  } else if (event.kind === 'pr_opened' && snapshot.kind === 'pr_opened') {
    for (const pull of [...snapshot.pulls].sort((a, b) => a.number - b.number)) {
      if (pull.createdAt <= cursor.armedAt) continue
      const title = `#${pull.number} ${pull.title}`
      found(
        {
          key: `pr:${pull.number}`,
          cause: { kind: 'pr_opened', title, url: pull.url },
          context: `${t('githubFlow.event.pr', { title })}\n${pull.url}`,
        },
        false,
      )
    }
  } else if (event.kind === 'checks_failed' && snapshot.kind === 'checks_failed') {
    for (const pr of [...snapshot.prs].sort((a, b) => a.number - b.number)) {
      if (pr.checks.state !== 'failing' || !pr.headOid) continue
      const title = `#${pr.number} ${pr.title}`
      const failed = pr.checks.runs
        .filter((run) => run.outcome === 'failed')
        .map((run) => `- ${run.name}${run.url ? ` (${run.url})` : ''}`)
      found(
        {
          key: `checks:${pr.number}:${pr.headOid}`,
          cause: { kind: 'checks_failed', title, url: pr.url },
          context: [t('githubFlow.event.checks', { title }), pr.url, ...failed].join('\n'),
        },
        true,
      )
    }
  } else if (event.kind === 'pushed' && snapshot.kind === 'pushed' && snapshot.oid) {
    if (!seen.has(`push:${snapshot.oid}`)) {
      const fire: TriggerFire = {
        key: `push:${snapshot.oid}`,
        cause: {
          kind: 'pushed',
          title: `${snapshot.branch} @ ${snapshot.oid.slice(0, 7)}`,
          url: null,
        },
        context: t('githubFlow.event.pushed', {
          branch: snapshot.branch,
          oid: snapshot.oid.slice(0, 12),
        }),
      }
      // Only the latest push is remembered, so a branch put back to an older tip runs again.
      if (!cursor.baselined) quiet.push(fire.key)
      else fires.push(fire)
    }
  } else if (event.kind === 'behind' && snapshot.kind === 'behind' && snapshot.oid) {
    if (snapshot.behind !== null && snapshot.behind > 0) {
      found(
        {
          key: `behind:${snapshot.oid}`,
          cause: {
            kind: 'behind',
            title: t('githubFlow.event.behindTitle', {
              branch: snapshot.branch,
              base: snapshot.base,
              count: snapshot.behind,
            }),
            url: null,
          },
          context: t('githubFlow.event.behind', {
            branch: snapshot.branch,
            base: snapshot.base,
            count: snapshot.behind,
          }),
        },
        true,
      )
    }
  }
  return { fires, quiet }
}

/** The cursor after a read: its quiet keys and the fires that ran remembered, pushes by the last. */
export function advanceCursor(
  cursor: TriggerCursor,
  event: GithubEvent,
  quiet: readonly string[],
  ran: readonly string[],
): TriggerCursor {
  const keys = [...quiet, ...ran]
  const seen =
    event.kind === 'pushed' && keys.length > 0
      ? [keys[keys.length - 1]!]
      : remember(cursor.seen, keys)
  return { ...cursor, baselined: true, seen }
}

/** The prompt a run on an event gets: the routine's own, then what happened. */
export function eventPrompt(prompt: string, context: string): string {
  return `${prompt}\n\n---\n${t('githubFlow.event.header')}\n\n${context}`
}
