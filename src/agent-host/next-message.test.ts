// Huli: the next-message suggestions of agents without their own cost a request of the user's plan
// each turn, so they wait for their own switch; Claude Code's own follow the main switch alone.

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ConfigOption } from '@shared/thread'
import { AcpConnection } from './acp/connection'
import {
  agySuggestMode,
  codexSuggestMode,
  echoesInternalPrompt,
  planModeOn,
  SUGGEST_MARKER_PROMPT,
  SUGGEST_PROMPT,
  SUGGEST_QUESTION,
  SUGGESTION_CHARS,
  SuggestTools,
  suggestionRoute,
  suggestionText,
  suggestsWith,
} from './next-message'
import { AgySuggestionStripper, stripSuggestionMarker } from './next-message-marker'
import { usesBuiltInPlan } from './plan-tool'
import { forkPrompt, hiddenPrompt, SIDE_INSTRUCTIONS } from './side-chat'
import { FakeAppServer, turn } from './testing/fake-app-server'
import { startTestHost, testSettings, type TestHost, type TestPort } from './testing/harness'

const hosts: TestHost[] = []

afterEach(async () => {
  for (const host of hosts.splice(0)) await host.stop()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('the way an agent suggests', () => {
  it('keeps Claude Code on its own suggestions, whatever it could do else', () => {
    for (const id of ['claude-code', 'claude-code~work'] as const) {
      expect(suggestionRoute(id, { forkSession: true }, true)).toBe('claude')
    }
    expect(suggestionRoute('codex', { forkSession: true }, false)).toBe('marker')
    expect(suggestionRoute('codex', { forkSession: true }, false, undefined, 'fork')).toBe('codex')
    expect(suggestionRoute('fake-agent', { forkSession: true }, false)).toBe('fork')
    expect(suggestionRoute('fake-agent', { forkSession: false }, true)).toBe('tool')
  })

  it('is on for Claude Code and the marker with the main switch, for the others only with both', () => {
    const off = { promptSuggestions: true, otherAgentSuggestions: false }
    const on = { promptSuggestions: true, otherAgentSuggestions: true }
    // Neither costs a request of its own: Claude Code's are its own, agy's marker ends its reply.
    for (const route of ['claude', 'marker'] as const) {
      expect(suggestsWith(route, off)).toBe(true)
      expect(suggestsWith(route, on)).toBe(true)
      // A host whose parent is older than the second switch has none.
      expect(suggestsWith(route, { promptSuggestions: true })).toBe(true)
    }
    for (const route of ['codex', 'fork', 'tool'] as const) {
      expect(suggestsWith(route, off)).toBe(false)
      expect(suggestsWith(route, { promptSuggestions: true })).toBe(false)
      expect(suggestsWith(route, on)).toBe(true)
    }
    for (const route of ['claude', 'codex', 'fork', 'tool', 'marker', null] as const) {
      expect(suggestsWith(route, { promptSuggestions: false, otherAgentSuggestions: true })).toBe(
        false,
      )
    }
    expect(suggestsWith(null, on)).toBe(false)
  })
})

async function prompt(window: TestPort, id: string, text: string): Promise<void> {
  await window.request('sessions.prompt', { sessionId: id, content: [{ type: 'text', text }] })
  await window.untilEntry(
    id,
    (entry) =>
      entry.kind === 'user' && entry.content.some((b) => b.type === 'text' && b.text === text),
  )
  await window.untilStatus(id, 'ready')
}

describe('a fake agent that forks its sessions', () => {
  async function session(otherAgentSuggestions: boolean) {
    const forks = vi.spyOn(AcpConnection.prototype, 'forkSession')
    const host = await startTestHost({
      settings: { ...testSettings(['fake-agent']), otherAgentSuggestions },
    })
    hosts.push(host)
    const window = host.connect()
    const { id } = await window.request('sessions.create', {
      agentId: 'fake-agent',
      projectPath: host.project,
    })
    await window.open(id)
    await window.untilStatus(id, 'ready')
    return { forks, window, id }
  }

  it('asks no fork for a suggestion while the second switch is off', async () => {
    const { forks, window, id } = await session(false)
    await prompt(window, id, 'first')
    // A fork asked after the first turn would have been opened by the end of the second.
    await prompt(window, id, 'second')
    expect(forks).not.toHaveBeenCalled()
    expect(window.thread(id).session.suggestion ?? null).toBeNull()
  })

  it('asks a fork once a turn ends while it is on', async () => {
    const { forks, window, id } = await session(true)
    await prompt(window, id, 'first')
    await window.until(() => forks.mock.calls.length === 1)
  })
})

describe('Codex', () => {
  async function session(otherAgentSuggestions: boolean) {
    const server = new FakeAppServer()
    // Every turn answers at once, a suggestion's in its fork as the session's own.
    server.on('turn/start', (params, self) => {
      const threadId = params.threadId as string
      const turnId = self.nextTurnId()
      const input = params.input as { text?: string }[]
      const text = input.at(-1)?.text ?? ''
      // A suggestion that echoes the question is dropped as one (`echoesInternalPrompt`).
      const answer = text.includes(SUGGEST_QUESTION) ? 'Run the tests' : `re: ${text}`
      const reply = { type: 'agentMessage', id: `msg-${turnId}`, text: answer } as const
      setTimeout(() => {
        self.notify('item/completed', {
          threadId,
          turnId,
          item: { ...reply, phase: 'final_answer' },
        })
        self.notify('turn/completed', { threadId, turn: turn(turnId, 'completed') })
      }, 0)
      return { turn: turn(turnId) }
    })
    const host = await startTestHost({
      fakeAppServer: server,
      settings: { ...testSettings(['fake-agent', 'codex']), otherAgentSuggestions },
    })
    hosts.push(host)
    // Stub after startTestHost()'s isolateEnv() snapshot so isolateEnv neither wipes the flag
    // before sessions.create nor restores it back into process.env in onTestFinished().
    vi.stubEnv('KETTU_CODEX_SUGGEST', 'fork')
    const window = host.connect()
    const { id } = await window.request('sessions.create', {
      agentId: 'codex',
      projectPath: host.project,
    })
    await window.open(id)
    await window.untilStatus(id, 'ready')
    return { server, window, id }
  }

  const asked = (server: FakeAppServer): number =>
    server
      .sent('turn/start')
      .filter((params) =>
        (params.input as { text?: string }[]).some((input) =>
          input.text?.includes(SUGGEST_QUESTION),
        ),
      ).length

  it('forks no thread for a suggestion while the second switch is off', async () => {
    const { server, window, id } = await session(false)
    await prompt(window, id, 'first')
    // A fork asked once the turn ended would be opened before the fork of a side question after it.
    await window.request('sessions.sideAsk', { sessionId: id, question: 'Why?' })
    await window.until(() => window.thread(id).session.sideChat?.entries[0]?.status === 'answered')
    expect(server.sent('thread/fork')).toHaveLength(1)
    expect(asked(server)).toBe(0)
    expect(window.thread(id).session.suggestion ?? null).toBeNull()
  })
})

function runStreaming(input: string, chunkSize: number, mode: 'end' | 'abort' | 'replay' = 'end') {
  const stripper = new AgySuggestionStripper()
  let out = ''
  for (let i = 0; i < input.length; i += chunkSize) {
    out += stripper.push(input.slice(i, i + chunkSize))
  }
  const end = stripper.finish(mode)
  return { text: out + end.text, suggestion: end.suggestion, status: end.status }
}

describe('usesBuiltInPlan', () => {
  it('enables built-in update_steps only for Antigravity >= 1.5.18', () => {
    expect(usesBuiltInPlan('antigravity', '1.5.18')).toBe(true)
    expect(usesBuiltInPlan('antigravity', '1.5.19')).toBe(true)
    expect(usesBuiltInPlan('antigravity', 'v1.5.18')).toBe(true)
    expect(usesBuiltInPlan('antigravity', '1.6.0')).toBe(true)
    expect(usesBuiltInPlan('antigravity', '2.0.0')).toBe(true)
    expect(usesBuiltInPlan('antigravity~work', '1.5.18')).toBe(true)

    expect(usesBuiltInPlan('antigravity', '1.5.17')).toBe(false)
    expect(usesBuiltInPlan('antigravity', '1.5.18-rc.1')).toBe(false)
    expect(usesBuiltInPlan('antigravity', '1.4.0')).toBe(false)
    expect(usesBuiltInPlan('antigravity', null)).toBe(false)
    expect(usesBuiltInPlan('antigravity', undefined)).toBe(false)
    expect(usesBuiltInPlan('antigravity', '')).toBe(false)
    expect(usesBuiltInPlan('antigravity', 'unknown')).toBe(false)

    expect(usesBuiltInPlan('claude-code', '1.5.18')).toBe(false)
    expect(usesBuiltInPlan('codex', '2.0.0')).toBe(false)
    expect(usesBuiltInPlan('opencode', '1.5.18')).toBe(false)
    expect(usesBuiltInPlan('pi', '1.5.18')).toBe(false)
  })
})

describe('Antigravity suggestion route and KETTU_AGY_SUGGEST override', () => {
  it('parses KETTU_AGY_SUGGEST with marker as default', () => {
    expect(agySuggestMode(undefined)).toBe('marker')
    expect(agySuggestMode('')).toBe('marker')
    expect(agySuggestMode('marker')).toBe('marker')
    expect(agySuggestMode(' MARKER ')).toBe('marker')
    expect(agySuggestMode('unexpected')).toBe('marker')
    expect(agySuggestMode('tool')).toBe('tool')
    expect(agySuggestMode(' TOOL ')).toBe('tool')
    expect(agySuggestMode('off')).toBe('off')
    expect(agySuggestMode(' OFF ')).toBe('off')
  })

  it('routes Antigravity via marker, legacy tool, or off without affecting other harnesses', () => {
    expect(suggestionRoute('antigravity', null, true, 'marker')).toBe('marker')
    expect(suggestionRoute('antigravity~work', null, true, 'marker')).toBe('marker')
    expect(suggestionRoute('antigravity', null, false, 'marker')).toBe('marker')
    expect(suggestionRoute('antigravity', null, true, 'tool')).toBe('tool')
    expect(suggestionRoute('antigravity', null, false, 'tool')).toBeNull()
    expect(suggestionRoute('antigravity', null, true, 'off')).toBeNull()

    expect(suggestionRoute('claude-code', null, true, 'off')).toBe('claude')
    expect(suggestionRoute('codex', null, true, 'off')).toBe('marker')
    expect(suggestionRoute('codex', null, true, 'off', 'fork')).toBe('codex')
    expect(suggestionRoute('opencode', { forkSession: true }, false, 'off')).toBe('fork')
    expect(suggestionRoute('pi', { forkSession: false }, true, 'off')).toBe('tool')
  })
})

describe('AgySuggestionStripper', () => {
  it('produces identical results across every split point and chunk size', () => {
    const cases: {
      name: string
      input: string
      expectedText: string
      expectedSuggestion: string | null
      expectedStatus: 'hit' | 'miss' | 'malformed'
    }[] = [
      {
        name: 'standard trailing marker',
        input: 'All tests pass.\n<!--kettu-next: Commit and push the changes-->',
        expectedText: 'All tests pass.',
        expectedSuggestion: 'Commit and push the changes',
        expectedStatus: 'hit',
      },
      {
        name: 'blank lines before marker and trailing newline',
        input: 'Done!\n\n\n<!--kettu-next: Open a pull request-->\n',
        expectedText: 'Done!',
        expectedSuggestion: 'Open a pull request',
        expectedStatus: 'hit',
      },
      {
        name: 'relaxed whitespace and CRLF',
        input: 'Updated config.\r\n  <!--  KETTU-NEXT :  Run pnpm typecheck  -->  \r\n',
        expectedText: 'Updated config.',
        expectedSuggestion: 'Run pnpm typecheck',
        expectedStatus: 'hit',
      },
      {
        name: 'marker only with no prose',
        input: '<!--kettu-next: Run the build-->',
        expectedText: '',
        expectedSuggestion: 'Run the build',
        expectedStatus: 'hit',
      },
      {
        name: 'ordinary HTML comment followed by real marker',
        input: 'Note\n<!-- regular comment -->\n<!--kettu-next: Verify in browser-->',
        expectedText: 'Note\n<!-- regular comment -->',
        expectedSuggestion: 'Verify in browser',
        expectedStatus: 'hit',
      },
      {
        name: 'double dash inside suggestion text',
        input: 'Ready.\n<!--kettu-next: Run pnpm vitest -- --run-->',
        expectedText: 'Ready.',
        expectedSuggestion: 'Run pnpm vitest -- --run',
        expectedStatus: 'hit',
      },
      {
        name: 'backtick fenced code block comment untouched while trailing outside marker stripped',
        input: [
          'Example:',
          '```markdown',
          '<!--kettu-next: Inside backtick fence-->',
          '```',
          '<!--kettu-next: Real next message-->',
        ].join('\n'),
        expectedText: [
          'Example:',
          '```markdown',
          '<!--kettu-next: Inside backtick fence-->',
          '```',
        ].join('\n'),
        expectedSuggestion: 'Real next message',
        expectedStatus: 'hit',
      },
      {
        name: 'closing fence with CRLF followed by trailing marker leaves no stray CR',
        input: '```js\r\nconst x = 1\r\n```\r\n<!--kettu-next: Add unit tests-->\r\n',
        expectedText: '```js\r\nconst x = 1\r\n```',
        expectedSuggestion: 'Add unit tests',
        expectedStatus: 'hit',
      },
      {
        name: 'UTF-8 Chinese and emoji suggestion',
        input: '已修复。\n<!--kettu-next: 运行测试并检查构建 🚀-->',
        expectedText: '已修复。',
        expectedSuggestion: '运行测试并检查构建 🚀',
        expectedStatus: 'hit',
      },
      {
        name: 'no marker at all',
        input: 'Plain reply.\n<!-- just a normal HTML comment -->\nAll set.',
        expectedText: 'Plain reply.\n<!-- just a normal HTML comment -->\nAll set.',
        expectedSuggestion: null,
        expectedStatus: 'miss',
      },
    ]

    for (const sample of cases) {
      const oneShot = stripSuggestionMarker(sample.input)
      expect(oneShot, `${sample.name} (one-shot)`).toEqual({
        text: sample.expectedText,
        suggestion: sample.expectedSuggestion,
        status: sample.expectedStatus,
      })

      for (const size of [1, 2, 3, 7]) {
        expect(runStreaming(sample.input, size), `${sample.name} (chunkSize=${size})`).toEqual({
          text: sample.expectedText,
          suggestion: sample.expectedSuggestion,
          status: sample.expectedStatus,
        })
      }

      // Every possible 2-chunk split boundary.
      for (let cut = 0; cut <= sample.input.length; cut++) {
        const stripper = new AgySuggestionStripper()
        const a = stripper.push(sample.input.slice(0, cut))
        const b = stripper.push(sample.input.slice(cut))
        const end = stripper.finish('end')
        expect(
          { text: a + b + end.text, suggestion: end.suggestion, status: end.status },
          `${sample.name} (split@${cut})`,
        ).toEqual({
          text: sample.expectedText,
          suggestion: sample.expectedSuggestion,
          status: sample.expectedStatus,
        })
      }
    }
  })

  it('leaves HTML comments inside backtick and tilde CommonMark fences untouched', () => {
    const backtick = '```html\n<!--kettu-next: Stay inside-->\n```'
    expect(runStreaming(backtick, 1)).toEqual({
      text: backtick,
      suggestion: null,
      status: 'miss',
    })

    const tilde = '~~~markdown\n<!--kettu-next: Stay in tilde-->\n~~~'
    expect(runStreaming(tilde, 1)).toEqual({
      text: tilde,
      suggestion: null,
      status: 'miss',
    })

    // 4-backtick outer fence is not closed by an inner 3-backtick line.
    const nested = [
      '````markdown',
      '```',
      '<!--kettu-next: Still inside 4-backtick fence-->',
      '```',
      '````',
    ].join('\n')
    expect(runStreaming(nested, 1)).toEqual({
      text: nested,
      suggestion: null,
      status: 'miss',
    })

    // Tilde fence is not closed by backticks.
    const tildeWithBackticks = ['~~~', '```', '<!--kettu-next: Inside tilde-->', '~~~'].join('\n')
    expect(runStreaming(tildeWithBackticks, 1)).toEqual({
      text: tildeWithBackticks,
      suggestion: null,
      status: 'miss',
    })

    // Up to 3 leading spaces open/close a fence; 4 leading spaces do NOT open a fence.
    const threeSpaces = '   ```\n<!--kettu-next: Inside indented fence-->\n   ```'
    expect(runStreaming(threeSpaces, 1)).toEqual({
      text: threeSpaces,
      suggestion: null,
      status: 'miss',
    })

    const fourSpaces = '    ```\n<!--kettu-next: Real outside marker-->'
    expect(runStreaming(fourSpaces, 1)).toEqual({
      text: '    ```',
      suggestion: 'Real outside marker',
      status: 'hit',
    })

    // Inline code span (backtick inside info string) is not a fenced code block.
    const inlineSpan = '```inline code```\n<!--kettu-next: Real outside marker-->'
    expect(runStreaming(inlineSpan, 1)).toEqual({
      text: '```inline code```',
      suggestion: 'Real outside marker',
      status: 'hit',
    })

    // A fence left open still gives up a complete trailing marker.
    expect(runStreaming('```html\n<!--kettu-next: Unclosed fence-->', 1)).toEqual({
      text: '```html',
      suggestion: 'Unclosed fence',
      status: 'hit',
    })
  })

  it('sanitizes suggestion text and classifies empty, NONE, and malformed markers', () => {
    expect(stripSuggestionMarker('Ok.\n<!--kettu-next: "Run lint now"-->')).toEqual({
      text: 'Ok.',
      suggestion: 'Run lint now',
      status: 'hit',
    })
    expect(stripSuggestionMarker('Ok.\n<!--kettu-next: Next message: Check diff-->')).toEqual({
      text: 'Ok.',
      suggestion: 'Check diff',
      status: 'hit',
    })

    // Clamps to SUGGESTION_CHARS code points without splitting surrogate pairs.
    const longEmoji = '🚀'.repeat(SUGGESTION_CHARS + 20)
    const clamped = stripSuggestionMarker(`Done.\n<!--kettu-next: ${longEmoji}-->`)
    expect(clamped.text).toBe('Done.')
    expect(clamped.status).toBe('hit')
    expect([...clamped.suggestion!]).toHaveLength(SUGGESTION_CHARS)

    // Explicit NONE counts as miss and is stripped.
    expect(stripSuggestionMarker('Done.\n<!--kettu-next: NONE-->')).toEqual({
      text: 'Done.',
      suggestion: null,
      status: 'miss',
    })

    // Empty body counts as malformed and is stripped.
    expect(stripSuggestionMarker('Done.\n<!--kettu-next:   -->')).toEqual({
      text: 'Done.',
      suggestion: null,
      status: 'malformed',
    })
    expect(stripSuggestionMarker('Done.\n<!--kettu-next:-->')).toEqual({
      text: 'Done.',
      suggestion: null,
      status: 'malformed',
    })

    // Unclosed marker line before newline or EOF is discarded without leaking.
    expect(runStreaming('Line 1\n<!--kettu-next: unclosed\nLine 2', 1)).toEqual({
      text: 'Line 1\nLine 2',
      suggestion: null,
      status: 'malformed',
    })
    expect(runStreaming('Line 1\n<!--kettu-next: unclosed', 1)).toEqual({
      text: 'Line 1',
      suggestion: null,
      status: 'malformed',
    })
    expect(runStreaming('Line 1\n<!--ke', 1)).toEqual({
      text: 'Line 1',
      suggestion: null,
      status: 'malformed',
    })
  })

  it('strips inline and mid-reply markers and streams ordinary prose immediately', () => {
    // #7127: outside literal code even an inline marker is hidden.
    const inline = 'Append <!--kettu-next: MESSAGE--> at the end.'
    expect(runStreaming(inline, 1)).toEqual({
      text: 'Append at the end.',
      suggestion: 'MESSAGE',
      status: 'hit',
    })

    // Both markers are hidden and the final one supplies the suggestion.
    const proseAfter = 'Format:\n<!--kettu-next: example-->\nMore details.\n<!--kettu-next: Real-->'
    expect(runStreaming(proseAfter, 1)).toEqual({
      text: 'Format:\nMore details.',
      suggestion: 'Real',
      status: 'hit',
    })

    // Streaming latency check: prose before a potential prefix flushes immediately.
    const stripper = new AgySuggestionStripper()
    expect(stripper.push('Hello')).toBe('Hello')
    expect(stripper.push('\n<!--')).toBe('')
    expect(stripper.push(' note')).toBe('\n<!-- note')
    expect(stripper.finish('end')).toEqual({ text: '', suggestion: null, status: 'miss' })
  })

  it('handles mid-turn boundaries, cancellation/abort, and replay cleanly', () => {
    // Mid-turn boundary flushes held prose (such as trailing newline or `<`) before a tool call.
    const mid = new AgySuggestionStripper()
    expect(mid.push('Checking files.\n')).toBe('Checking files.')
    expect(mid.flushBoundary()).toEqual({ text: '\n', marker: null })
    expect(mid.push('All done.\n<!--kettu-next: Run tests-->')).toBe('All done.')
    expect(mid.finish('end')).toEqual({ text: '', suggestion: 'Run tests', status: 'hit' })

    // Mid-turn boundary strips an early marker without leaking and returns it as marker outcome.
    const early = new AgySuggestionStripper()
    expect(early.push('Done.\n<!--kettu-next: Verify-->')).toBe('Done.')
    expect(early.flushBoundary()).toEqual({
      text: '',
      marker: { status: 'hit', suggestion: 'Verify' },
    })

    // Abort flushes non-marker held text (`\n`, `<`) but discards partial or complete markers.
    expect(runStreaming('Partial reply\n', 1, 'abort')).toEqual({
      text: 'Partial reply\n',
      suggestion: null,
      status: 'ignored',
    })
    expect(runStreaming('Partial reply\n<', 1, 'abort')).toEqual({
      text: 'Partial reply\n<',
      suggestion: null,
      status: 'ignored',
    })
    expect(runStreaming('Partial reply\n<!--', 1, 'abort')).toEqual({
      text: 'Partial reply',
      suggestion: null,
      status: 'ignored',
    })
    expect(runStreaming('Partial reply\n<!--ke', 1, 'abort')).toEqual({
      text: 'Partial reply',
      suggestion: null,
      status: 'ignored',
    })
    expect(runStreaming('Partial reply\n<!--kettu-next: Cancelled-->', 1, 'abort')).toEqual({
      text: 'Partial reply',
      suggestion: null,
      status: 'ignored',
    })

    // Replay strips markers without producing suggestions.
    expect(runStreaming('Old reply.\n<!--kettu-next: Stale-->', 2, 'replay')).toEqual({
      text: 'Old reply.',
      suggestion: null,
      status: 'ignored',
    })
  })
})

describe('suggestionText prompt-echo guard', () => {
  it('rejects echoed side-chat and suggestion instruction text while keeping real suggestions', () => {
    const firstSideLine = SIDE_INSTRUCTIONS.split('\n')[0]!
    const fork = forkPrompt({ question: SUGGEST_QUESTION, history: [] })
    const hidden = hiddenPrompt(null, { question: SUGGEST_QUESTION, history: [] })

    expect(suggestionText(`> ${firstSideLine}\n\nI traced the flaky login test.`)).toBeNull()
    expect(suggestionText(`Echo v2: ${firstSideLine}`)).toBeNull()
    expect(suggestionText(firstSideLine.slice(0, 55))).toBeNull()
    expect(suggestionText(fork)).toBeNull()
    expect(suggestionText(hidden)).toBeNull()
    expect(
      suggestionText(
        '> The session may still be running. Nothing above is yours to run or finish again; a step shown as interrupted is still running there.',
      ),
    ).toBeNull()
    expect(suggestionText(`> ${SUGGEST_QUESTION}`)).toBeNull()
    expect(suggestionText(SUGGEST_PROMPT)).toBeNull()
    expect(suggestionText(SUGGEST_MARKER_PROMPT)).toBeNull()
    expect(suggestionText('Side question:\nRun tests')).toBeNull()

    // Legitimate suggestions that happen to mention side chat or side conversations pass through.
    expect(suggestionText('Fix the side chat instruction text')).toBe(
      'Fix the side chat instruction text',
    )
    expect(suggestionText('> Open a side conversation about the login test')).toBe(
      'Open a side conversation about the login test',
    )

    // Tool and marker routes also reject echoed side-chat instructions.
    const noted: string[] = []
    const tools = new SuggestTools({
      note: (_sessionId, message) => {
        noted.push(message)
        return true
      },
    })
    const toolResult = tools.call(
      { sessionId: 's1', project: '/repo', subagent: false },
      'suggest_next_message',
      { message: firstSideLine },
    )
    expect(toolResult.isError).toBe(true)
    expect(noted).toEqual([])
    expect(stripSuggestionMarker(`Done.\n<!--kettu-next: ${firstSideLine}-->`)).toEqual({
      text: 'Done.',
      suggestion: null,
      status: 'malformed',
    })
  })
})

describe('fake-agent next-message suggestion and side chat', () => {
  it('produces a real follow-up suggestion instead of echoing side-chat instructions', async () => {
    // Huli: a fork's suggestion waits for the second switch.
    const host = await startTestHost({
      settings: { ...testSettings(['fake-agent']), otherAgentSuggestions: true },
    })
    hosts.push(host)
    const window = host.connect()
    const { id } = await window.request('sessions.create', {
      agentId: 'fake-agent',
      projectPath: host.project,
      prompt: [{ type: 'text', text: 'Fix the flaky login test' }],
    })
    await window.open(id)
    await window.untilEntry(id, (entry) => entry.kind === 'turn_end')
    await window.untilStatus(id, 'ready')
    await window.until(() => window.thread(id).session.suggestion != null)

    // Huli: a suggestion carries its id beside its text.
    const suggestion = window.thread(id).session.suggestion?.text
    expect(suggestion).toBe('Run the tests to verify the fix')
    expect(suggestion).not.toContain('You are in a side conversation')

    // Asking a side question answers the question cleanly without polluting the composer suggestion.
    await window.request('sessions.sideAsk', {
      sessionId: id,
      question: 'Why did the login test flake?',
    })
    await window.until(
      () => window.thread(id).session.sideChat?.entries.at(-1)?.status === 'answered',
    )
    const entry = window.thread(id).session.sideChat?.entries.at(-1)
    expect(entry?.answer).not.toContain('You are in a side conversation')
    expect(entry?.answer).toContain('Why did the login test flake?')
    expect(window.thread(id).session.suggestion?.text).toBe('Run the tests to verify the fix')
  }, 30_000)
})

function modeConfig(value: string): ConfigOption[] {
  return [
    {
      id: 'mode',
      name: 'Mode',
      category: 'mode',
      type: 'select',
      value,
      choices: [
        { value: 'default', name: 'Default' },
        { value: 'auto', name: 'Auto' },
        { value: 'plan', name: 'Plan' },
        { value: 'full-access', name: 'Full access' },
      ],
    },
  ]
}

describe('next-message suggestion prompt and plan-mode gating (#5562)', () => {
  it('omits plan-mode prohibition from SUGGEST_MARKER_PROMPT while keeping marker rules intact', () => {
    expect(SUGGEST_MARKER_PROMPT).toContain('<!--kettu-next: MESSAGE-->')
    expect(SUGGEST_MARKER_PROMPT).toContain('Place it outside any code block.')
    expect(SUGGEST_MARKER_PROMPT).toContain('Omit it if nothing likely comes next.')
    expect(SUGGEST_MARKER_PROMPT).toContain('Subagents must not emit it.')
    // Must not tell the model to omit suggestions in plan mode, which collides with Antigravity
    // Orchestrator's internal planning turns; Kettu suppresses plan mode on the host side.
    expect(SUGGEST_MARKER_PROMPT.toLowerCase()).not.toContain('plan mode')
  })

  it('keeps host-side planModeOn() detection intact for Kettu and Codex collaboration plan modes', () => {
    expect(planModeOn(modeConfig('plan'))).toBe(true)
    expect(planModeOn(modeConfig('default'))).toBe(false)
    expect(planModeOn(modeConfig('auto'))).toBe(false)
    expect(planModeOn(modeConfig('full-access'))).toBe(false)
    expect(
      planModeOn([
        ...modeConfig('agent-full-access'),
        {
          id: 'collaboration_mode',
          name: 'Collaboration',
          category: 'other',
          type: 'select',
          value: 'plan',
          choices: [
            { value: 'default', name: 'Default' },
            { value: 'plan', name: 'Plan' },
          ],
        },
      ]),
    ).toBe(true)
    expect(
      planModeOn([
        ...modeConfig('agent-full-access'),
        {
          id: 'collaboration_mode',
          name: 'Collaboration',
          category: 'other',
          type: 'select',
          value: 'default',
          choices: [
            { value: 'default', name: 'Default' },
            { value: 'plan', name: 'Plan' },
          ],
        },
      ]),
    ).toBe(false)
    expect(planModeOn([])).toBe(false)
  })

  it('routes Antigravity and Codex to marker mode by default, supports env fallbacks, and filters internal prompt echoes', () => {
    expect(agySuggestMode(undefined)).toBe('marker')
    expect(agySuggestMode('tool')).toBe('tool')
    expect(agySuggestMode('off')).toBe('off')

    expect(codexSuggestMode(undefined)).toBe('marker')
    expect(codexSuggestMode('marker')).toBe('marker')
    expect(codexSuggestMode('fork')).toBe('fork')
    expect(codexSuggestMode('sample')).toBe('fork')
    expect(codexSuggestMode('codex')).toBe('fork')
    expect(codexSuggestMode('off')).toBe('off')
    expect(codexSuggestMode('unexpected')).toBe('marker')

    expect(suggestionRoute('antigravity', null, true, 'marker')).toBe('marker')
    expect(suggestionRoute('antigravity', null, true, 'tool')).toBe('tool')
    expect(suggestionRoute('antigravity', null, true, 'off')).toBeNull()

    expect(suggestionRoute('codex', { forkSession: true }, false, 'marker', 'marker')).toBe(
      'marker',
    )
    expect(suggestionRoute('codex', { forkSession: true }, false, 'marker', 'fork')).toBe('codex')
    expect(suggestionRoute('codex', { forkSession: true }, false, 'marker', 'off')).toBeNull()

    expect(echoesInternalPrompt(SUGGEST_MARKER_PROMPT)).toBe(true)
    expect(suggestionText(SUGGEST_MARKER_PROMPT)).toBeNull()
    expect(suggestionText('Run the unit tests now')).toBe('Run the unit tests now')
  })
})
