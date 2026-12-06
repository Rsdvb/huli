import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { GitTools } from '@shared/git'
import type { RunCause } from '@shared/github-flow'
import type { Exec, ExecResult } from '../git/exec'
import type { GithubFlowFile, JsonFile } from '../storage'
import { parseIncluded } from './gh-api'
import { FAST_MS, GithubFlow, MIN_INTERVAL_MS, nextDelay, SLOW_MS, type FlowTrigger } from './flow'

const fixture = (name: string): string => readFileSync(join(__dirname, 'fixtures', name), 'utf8')
const READY: GitTools = {
  git: { found: true, version: '2.50.0' },
  gh: { state: 'ready', version: '2.104.0', account: 'octocat' },
}
function ok(stdout: string): ExecResult {
  return { code: 0, stdout, stderr: '', failure: null, message: '' }
}

function http(body: string, etag = 'W/"e1"'): string {
  return `HTTP/2.0 200 OK\nEtag: ${etag}\r\nContent-Type: application/json\r\n\r\n${body}`
}

type Answer = (args: string[]) => ExecResult | undefined

function harness(options: { triggers?: FlowTrigger[]; answer?: Answer }) {
  let time = START
  const timers: { run: () => void; at: number; id: number }[] = []
  let ids = 0
  const calls: string[][] = []
  const fired: { routineId: string; cause: RunCause; context: string }[] = []
  let saved: GithubFlowFile | null = null
  const exec: Exec = (file, args) => {
    calls.push([file, ...args])
    const answer = options.answer?.([...args])
    if (answer) return Promise.resolve(answer)
    return Promise.resolve({
      code: 1,
      stdout: '',
      stderr: 'unexpected',
      failure: null,
      message: '',
    })
  }
  const file = {
    load: () => Promise.resolve({ version: 1, triggers: {} }),
    save: (data: GithubFlowFile) => {
      saved = data
    },
  } as unknown as JsonFile<GithubFlowFile>
  const flow = new GithubFlow({
    exec,
    home: '/home/me',
    tools: () => Promise.resolve(READY),
    repoOf: () => Promise.resolve({ owner: 'octo-org', repo: 'hello-world' }),
    routines: {
      triggers: () => options.triggers ?? [],
      idle: () => true,
      fire: (routineId, cause, context) => fired.push({ routineId, cause, context }),
    },
    file,
    log: () => {},
    now: () => time,
    timers: {
      set(run, ms) {
        const id = ++ids
        timers.push({ run, at: time + ms, id })
        return id
      },
      clear(handle) {
        const at = timers.findIndex((timer) => timer.id === handle)
        if (at >= 0) timers.splice(at, 1)
      },
    },
  })
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve))
  }
  return {
    flow,
    calls,
    fired,
    timers,
    saved: () => saved,
    /** Runs the next timer, moving the clock to it, and waits for its read. */
    async next(): Promise<number> {
      timers.sort((a, b) => a.at - b.at)
      const timer = timers.shift()
      if (!timer) throw new Error('no timer')
      const waited = timer.at - time
      time = timer.at
      timer.run()
      await settle()
      return waited
    },
    settle,
    advance(ms: number) {
      time += ms
    },
  }
}

const START = Date.parse('2026-11-21T00:00:00Z')

const ISSUES_PATH = 'repos/octo-org/hello-world/issues?'
const onIssues: FlowTrigger = {
  routineId: 'r-000000000001',
  projectPath: '/work',
  event: { kind: 'issue_opened', label: null },
}

describe('the GitHub flow’s reads', () => {
  it('reads nothing and sets no timer while nothing is turned on', async () => {
    const h = harness({})
    await h.flow.refresh()
    expect(h.timers).toEqual([])
    expect(h.calls).toEqual([])
    expect(h.flow.watchedRepos()).toEqual([])
  })

  it('waits at least a minute between reads, longer while hidden or failing, at most 30 minutes', () => {
    expect(nextDelay(FAST_MS, 0, true)).toBe(MIN_INTERVAL_MS)
    expect(nextDelay(10, 0, true)).toBe(MIN_INTERVAL_MS)
    expect(nextDelay(SLOW_MS, 0, false)).toBe(SLOW_MS * 3)
    expect(nextDelay(FAST_MS, 3, true)).toBe(4 * 60_000)
    expect(nextDelay(FAST_MS, 20, true)).toBe(30 * 60_000)
  })

  it('sends the ETag back and reuses the answer GitHub says did not change', async () => {
    let reads = 0
    const h = harness({
      triggers: [onIssues],
      answer: (args) => {
        if (args[0] !== 'api' || !String(args.at(-1)).startsWith(ISSUES_PATH)) return undefined
        reads++
        if (reads === 1) return ok(http('[]', 'W/"abc"'))
        expect(args).toContain('If-None-Match: W/"abc"')
        return {
          code: 1,
          stdout: fixture('not-modified.http'),
          stderr: 'gh: HTTP 304',
          failure: null,
          message: '',
        }
      },
    })
    await h.flow.refresh()
    await h.next()
    expect(await h.next()).toBeGreaterThanOrEqual(MIN_INTERVAL_MS)
    expect(reads).toBe(2)
    expect(h.fired).toEqual([])
  })

  it('backs off after failures and reads nothing while the computer sleeps', async () => {
    const h = harness({
      triggers: [onIssues],
      answer: (args) =>
        args[0] === 'api'
          ? { code: 1, stdout: '', stderr: 'HTTP 502', failure: null, message: '' }
          : undefined,
    })
    await h.flow.refresh()
    expect(await h.next()).toBe(0)
    expect(await h.next()).toBe(SLOW_MS)
    h.flow.power('suspend')
    expect(h.timers).toEqual([])
    h.flow.power('resume')
    expect(h.timers).toHaveLength(1)
    expect(h.timers[0]!.at).toBeGreaterThan(START)
  })

  it('starts a routine’s run for an issue opened after it was armed, once', async () => {
    const listed = JSON.parse(parseIncluded(fixture('issues.http'))!.body) as Record<
      string,
      unknown
    >[]
    let issues = listed
    const h = harness({
      triggers: [onIssues],
      answer: (args) =>
        args[0] === 'api' && String(args.at(-1)).startsWith(ISSUES_PATH)
          ? ok(http(JSON.stringify(issues)))
          : undefined,
    })
    await h.flow.refresh()
    await h.next()
    expect(h.fired).toEqual([])
    issues = [
      { ...listed[0], number: 52, title: 'Crash on start', created_at: '2026-11-21T00:03:00Z' },
      ...listed,
    ]
    await h.next()
    expect(h.fired).toEqual([
      expect.objectContaining({
        routineId: 'r-000000000001',
        cause: {
          kind: 'issue_opened',
          title: '#52 Crash on start',
          url: 'https://github.com/octo-org/hello-world/issues/52',
        },
      }),
    ])
    expect(h.saved()?.triggers['r-000000000001']?.seen).toEqual(['issue:52'])
    await h.next()
    expect(h.fired).toHaveLength(1)
  })
})
