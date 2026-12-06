import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isGithubEvent } from '@shared/github-flow'
import failingJson from './fixtures/pr-failing.json'
import { advanceCursor, remember, SEEN_KEPT, triggerFires, type TriggerCursor } from './decide'
import { mapPrChecks, mapRepoInfo, mapRestIssues, parseIncluded } from './gh-api'

const fixture = (name: string): string => readFileSync(join(__dirname, 'fixtures', name), 'utf8')
const repo = { owner: 'octo-org', repo: 'hello-world' }

describe('reading what gh records', () => {
  it('splits gh api --include output, a 304 included, and leaves pull requests out of issues', () => {
    const answer = parseIncluded(fixture('issues.http'))
    expect(answer?.status).toBe(200)
    expect(answer?.headers.get('etag')).toBe('W/"6c1f2a0b7d9e"')
    expect(answer?.headers.get('link')).toContain('rel="next"')
    const issues = mapRestIssues(JSON.parse(answer!.body), repo)
    expect(issues.map((issue) => issue.number)).toEqual([51, 50])
    expect(issues[0]).toMatchObject({
      url: 'https://github.com/octo-org/hello-world/issues/51',
      assignees: ['octocat'],
      labels: [
        { name: 'bug', color: 'd73a4a' },
        { name: 'kite', color: '0e8a16' },
      ],
      author: 'hubot',
    })
    expect(issues[1]?.body).toBe('')
    // gh ends the status line with LF and each header with CRLF, as recorded.
    const recorded = fixture('issues.http').replace(/\r?\n/g, (_, at: number) =>
      at === fixture('issues.http').indexOf('\n') ? '\n' : '\r\n',
    )
    const crlf = parseIncluded(recorded)
    expect(crlf?.headers.get('etag')).toBe('W/"6c1f2a0b7d9e"')
    expect(mapRestIssues(JSON.parse(crlf!.body), repo)).toHaveLength(2)
    expect(parseIncluded(fixture('not-modified.http'))?.status).toBe(304)
    expect(parseIncluded('gh: not json')).toBeNull()
  })

  it('maps the checks of the open pull requests', () => {
    const [failing] = mapPrChecks([failingJson, { number: 'x' }])
    expect(failing?.checks.state).toBe('failing')
    expect(failing?.checks.runs[0]).toMatchObject({
      name: 'Unit and Integration Tests / build (windows-latest)',
      outcome: 'failed',
    })
  })

  it('reads the default branch and merge methods of a repository', () => {
    expect(
      mapRepoInfo({
        default_branch: 'main',
        allow_squash_merge: false,
        allow_merge_commit: true,
        allow_rebase_merge: true,
      }),
    ).toEqual({ defaultBranch: 'main', methods: ['merge', 'rebase'] })
    expect(mapRepoInfo({ default_branch: 'trunk' })).toEqual({
      defaultBranch: 'trunk',
      methods: null,
    })
  })
})

describe('GitHub events that start a routine', () => {
  const armed: TriggerCursor = {
    signature: 's',
    armedAt: Date.parse('2026-11-19T12:00:00Z'),
    baselined: false,
    seen: [],
  }
  const issues = mapRestIssues(JSON.parse(parseIncluded(fixture('issues.http'))!.body), repo).map(
    (issue) => ({ ...issue, labels: issue.labels.map((label) => label.name) }),
  )

  it('runs for issues opened after the trigger was armed, with the label when one is set', () => {
    const all = triggerFires(
      { kind: 'issue_opened', label: null },
      { kind: 'issue_opened', issues },
      armed,
    )
    expect(all.fires.map((fire) => fire.key)).toEqual(['issue:51'])
    expect(all.fires[0]?.cause).toEqual({
      kind: 'issue_opened',
      title: '#51 Login times out on slow networks',
      url: 'https://github.com/octo-org/hello-world/issues/51',
    })
    expect(all.fires[0]?.context).toContain('Throttle the network')
    const labelled = triggerFires(
      { kind: 'issue_opened', label: 'KITE' },
      { kind: 'issue_opened', issues },
      { ...armed, armedAt: 0 },
    )
    expect(labelled.fires.map((fire) => fire.key)).toEqual(['issue:51'])
    const after = advanceCursor(armed, { kind: 'issue_opened', label: null }, all.quiet, [
      'issue:51',
    ])
    expect(
      triggerFires({ kind: 'issue_opened', label: null }, { kind: 'issue_opened', issues }, after)
        .fires,
    ).toEqual([])
  })

  it('takes failing checks that were there when armed as the state things are in', () => {
    const failing = mapPrChecks([failingJson])[0]!
    const snapshot = { kind: 'checks_failed' as const, prs: [failing] }
    const first = triggerFires({ kind: 'checks_failed' }, snapshot, armed)
    expect(first.fires).toEqual([])
    expect(first.quiet).toEqual([`checks:43:${failing.headOid}`])
    const cursor = advanceCursor(armed, { kind: 'checks_failed' }, first.quiet, [])
    const pushed = { ...snapshot, prs: [{ ...snapshot.prs[0]!, headOid: 'b'.repeat(40) }] }
    const next = triggerFires({ kind: 'checks_failed' }, pushed, cursor)
    expect(next.fires.map((fire) => fire.key)).toEqual([`checks:43:${'b'.repeat(40)}`])
    expect(next.fires[0]?.context).toContain('build (windows-latest)')
  })

  it('runs once per push after the first read, and again for a branch put back', () => {
    const event = { kind: 'pushed' as const, branch: 'main' }
    const at = (oid: string) => ({ kind: 'pushed' as const, branch: 'main', oid })
    const first = triggerFires(event, at('1'.repeat(40)), armed)
    expect(first.fires).toEqual([])
    let cursor = advanceCursor(armed, event, first.quiet, [])
    expect(triggerFires(event, at('1'.repeat(40)), cursor).fires).toEqual([])
    const second = triggerFires(event, at('2'.repeat(40)), cursor)
    expect(second.fires.map((fire) => fire.key)).toEqual([`push:${'2'.repeat(40)}`])
    cursor = advanceCursor(cursor, event, second.quiet, [second.fires[0]!.key])
    expect(cursor.seen).toEqual([`push:${'2'.repeat(40)}`])
    expect(triggerFires(event, at('1'.repeat(40)), cursor).fires).toHaveLength(1)
  })

  it('runs once per branch tip that falls behind, not for one behind when armed', () => {
    const event = { kind: 'behind' as const, branch: 'release' }
    const at = (oid: string, behind: number) => ({
      kind: 'behind' as const,
      branch: 'release',
      base: 'main',
      oid,
      behind,
    })
    const first = triggerFires(event, at('1'.repeat(40), 3), armed)
    expect(first.fires).toEqual([])
    const cursor = advanceCursor(armed, event, first.quiet, [])
    expect(triggerFires(event, at('2'.repeat(40), 0), cursor).fires).toEqual([])
    const behind = triggerFires(event, at('2'.repeat(40), 2), cursor)
    expect(behind.fires[0]?.cause.title).toBe('release is 2 commits behind main')
  })

  it('remembers the newest keys only', () => {
    const keys = Array.from({ length: SEEN_KEPT + 5 }, (_, i) => `k${i}`)
    const seen = remember([], keys)
    expect(seen).toHaveLength(SEEN_KEPT)
    expect(seen.at(-1)).toBe(`k${SEEN_KEPT + 4}`)
    expect(remember(['a', 'b'], ['a'])).toEqual(['b', 'a'])
  })

  it('accepts only the events and fields a routine may name', () => {
    expect(isGithubEvent({ kind: 'issue_opened', label: null })).toBe(true)
    expect(isGithubEvent({ kind: 'issue_opened', label: 'good first issue' })).toBe(true)
    expect(isGithubEvent({ kind: 'issue_opened', label: 'a,b' })).toBe(false)
    expect(isGithubEvent({ kind: 'pr_opened' })).toBe(true)
    expect(isGithubEvent({ kind: 'pr_opened', extra: 1 })).toBe(false)
    expect(isGithubEvent({ kind: 'pushed', branch: 'feature/x' })).toBe(true)
    for (const branch of ['', '-x', 'a..b', 'a b', 'a/', 'x.lock', 'a~1']) {
      expect(isGithubEvent({ kind: 'behind', branch })).toBe(false)
    }
    expect(isGithubEvent({ kind: 'deploy' })).toBe(false)
  })
})
