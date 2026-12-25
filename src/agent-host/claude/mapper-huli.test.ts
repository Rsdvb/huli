// Huli: what the Claude Code mapper makes of the SDK's messages, against the thread model, for the
// messages the connection's own tests do not drive.

import { describe, expect, it } from 'vitest'
import {
  applyPatches,
  threadEntries,
  threadFromSnapshot,
  type EntryChanges,
  type ThreadEntry,
  type ThreadState,
} from '@shared/thread'
import { newTurnScope, type MapperContext, type MapperEffect } from '../session-updates'
import { ClaudeMapper, mcpFailedNotice, type Delivery } from './mapper'
import type { SdkMessage } from './sdk'

const SESSION = 'claude-1'

class Run {
  thread: ThreadState = threadFromSnapshot({
    session: {
      id: 'k1',
      agentId: 'claude-code',
      projectPath: '/repo',
      acpSessionId: SESSION,
      status: 'running',
      title: null,
      config: [],
      commands: [],
      usage: null,
      error: null,
      turnStartedAt: null,
      turnStartUsed: null,
      createdAt: 0,
      updatedAt: 0,
      parentId: null,
      origin: 'user',
      subagent: null,
      routine: null,
      queue: [],
      queuePaused: false,
    },
    entries: [],
    seq: 0,
  })
  mapper = new ClaudeMapper(SESSION, '/repo')
  readonly effects: MapperEffect[] = []
  readonly ignored: string[] = []
  private readonly scope = newTurnScope()
  private n = 0
  now = 1_000

  feed(...messages: unknown[]): this {
    for (const message of messages) {
      const deliveries = this.mapper.live(message as SdkMessage)
      if (deliveries === null) {
        const m = message as { type: string; subtype?: string }
        this.ignored.push(m.subtype ? `${m.type}/${m.subtype}` : m.type)
        continue
      }
      this.deliver(...deliveries)
    }
    return this
  }

  deliver(...deliveries: Delivery[]): this {
    for (const delivery of deliveries) {
      if (delivery.sessionId !== SESSION) continue
      const out = delivery.map(this.context())
      this.thread = applyPatches(this.thread, out.patches)
      this.effects.push(...out.effects)
    }
    return this
  }

  /** Claude Code started again for the session: a new mapper on the same thread, as a resume has. */
  restart(): this {
    this.mapper = new ClaudeMapper(SESSION, '/repo')
    return this
  }

  /** Changes an entry as the host does, such as with the answer to its permission. */
  update(id: string, changes: EntryChanges): this {
    this.thread = applyPatches(this.thread, [{ op: 'entry.update', id, changes }])
    return this
  }

  context(): MapperContext {
    return {
      thread: this.thread,
      replaying: false,
      cancelling: false,
      scope: this.scope,
      now: this.now,
      nextId: () => `e:${++this.n}`,
      sessionIdFor: (id) => `kettu-${id}`,
    }
  }

  entries(): ThreadEntry[] {
    return threadEntries(this.thread)
  }

  entry(id: string): ThreadEntry | undefined {
    return this.thread.byId[id]
  }
}

const system = (subtype: string, fields: Record<string, unknown> = {}) => ({
  type: 'system',
  subtype,
  uuid: `u-${subtype}`,
  session_id: SESSION,
  ...fields,
})

const notices = (run: Run) => run.entries().filter((entry) => entry.kind === 'notice')

const toolCall = (id: string, name: string, input: Record<string, unknown>) => ({
  type: 'assistant',
  message: {
    id: `msg-${id}`,
    model: 'claude-opus-5',
    content: [{ type: 'tool_use', id, name, input }],
  },
  parent_tool_use_id: null,
  uuid: `uuid-${id}`,
  session_id: SESSION,
})

const toolResult = (id: string, content: unknown, extra: Record<string, unknown> = {}) => ({
  type: 'user',
  message: {
    role: 'user',
    content: [{ type: 'tool_result', tool_use_id: id, content, ...extra }],
  },
  parent_tool_use_id: null,
  session_id: SESSION,
})

describe('a retried request', () => {
  const retry = (attempt: number, fields: Record<string, unknown> = {}) =>
    system('api_retry', {
      attempt,
      max_retries: 10,
      retry_delay_ms: 1_000,
      error_status: 529,
      error: 'overloaded',
      uuid: `u-retry-${attempt}`,
      ...fields,
    })

  it('shows one notice that counts the attempts, then says the request went through', () => {
    const run = new Run().feed(retry(1), retry(2))
    expect(notices(run)).toMatchObject([
      { severity: 'warning', title: 'Retrying (2/10) · service overloaded' },
    ])
    run.feed({
      type: 'stream_event',
      event: { type: 'message_start', message: { id: 'msg-1' } },
      parent_tool_use_id: null,
      session_id: SESSION,
    })
    expect(notices(run)).toMatchObject([
      { severity: 'info', title: 'Went through after 2 retries · service overloaded' },
    ])
  })

  it('says when the turn ended still failing, and names a connection error', () => {
    const run = new Run().feed(retry(3, { error: 'unknown', error_status: null }))
    for (const delivery of run.mapper.retryEnded(false)) {
      run.thread = applyPatches(run.thread, delivery.map(run.context()).patches)
    }
    expect(notices(run)).toMatchObject([
      { severity: 'warning', title: 'Still failing after 3 retries · connection failed' },
    ])
  })

  it("leaves a subagent's retries to it", () => {
    expect(notices(new Run().feed(retry(1, { agent_id: 'task-1' })))).toEqual([])
  })
})

describe("Claude Code's own lines", () => {
  it("shows a command's output once, though Claude Code also writes it as its message", () => {
    const run = new Run().feed(
      system('local_command_output', { content: 'Session: 12% used\nWeek: 40% used' }),
      {
        type: 'assistant',
        message: {
          id: 'msg-usage',
          model: '<synthetic>',
          content: [{ type: 'text', text: 'Session: 12% used\nWeek: 40% used' }],
        },
        parent_tool_use_id: null,
        uuid: 'uuid-usage',
        session_id: SESSION,
      },
    )
    expect(run.entries()).toMatchObject([
      {
        kind: 'notice',
        severity: 'info',
        title: 'Command output',
        description: 'Session: 12% used\nWeek: 40% used',
      },
    ])
  })

  it("shows a hook's block reason and a Stop hook's denial, not a transcript-only line", () => {
    const run = new Run().feed(
      system('informational', { content: 'only in the transcript', level: 'info', uuid: 'a' }),
      system('informational', {
        content: 'UserPromptSubmit hook blocked the prompt\nNo secrets in prompts',
        level: 'warning',
        uuid: 'b',
      }),
      system('informational', {
        content: 'Stop hook prevented continuation',
        level: 'notice',
        prevent_continuation: true,
        uuid: 'c',
      }),
    )
    expect(notices(run)).toMatchObject([
      {
        severity: 'warning',
        title: 'UserPromptSubmit hook blocked the prompt',
        description: 'No secrets in prompts',
      },
      { severity: 'warning', title: 'Stop hook prevented continuation' },
    ])
  })

  it('replaces a notification by its key', () => {
    const run = new Run().feed(
      system('notification', { key: 'ide', text: 'IDE disconnected', priority: 'low' }),
      system('notification', { key: 'ide', text: 'IDE connected', priority: 'high' }),
    )
    expect(notices(run)).toMatchObject([{ severity: 'warning', title: 'IDE connected' }])
  })
})

describe("the API's own tools", () => {
  const message = (id: string, content: unknown[]) => ({
    type: 'assistant',
    message: { id, model: 'claude-opus-5', content },
    parent_tool_use_id: null,
    uuid: `uuid-${id}`,
    session_id: SESSION,
  })

  it('completes a web search with the pages it found, and code with its output', () => {
    const run = new Run().feed(
      message('m1', [
        { type: 'server_tool_use', id: 'srv_1', name: 'web_search', input: { query: 'vitest' } },
      ]),
      message('m1', [
        {
          type: 'web_search_tool_result',
          tool_use_id: 'srv_1',
          content: [{ type: 'web_search_result', url: 'https://vitest.dev', title: 'Vitest' }],
        },
      ]),
      message('m2', [
        {
          type: 'server_tool_use',
          id: 'srv_2',
          name: 'bash_code_execution',
          input: { command: 'exit 3' },
        },
        {
          type: 'bash_code_execution_tool_result',
          tool_use_id: 'srv_2',
          content: { type: 'bash_code_execution_result', stdout: 'hi', stderr: '', return_code: 3 },
        },
      ]),
    )
    expect(run.entry('t:srv_1')).toMatchObject({
      status: 'completed',
      title: 'Search "vitest"',
      content: [{ type: 'markdown', markdown: '- [Vitest](https://vitest.dev)' }],
    })
    expect(run.entry('t:srv_2')).toMatchObject({
      status: 'failed',
      toolKind: 'execute',
      exitCode: 3,
    })
  })

  it('names an MCP tool the API calls by its server, and fails it on an error', () => {
    const run = new Run().feed(
      message('m1', [
        { type: 'mcp_tool_use', id: 'mcp_1', name: 'get_pr', server_name: 'github', input: {} },
        {
          type: 'mcp_tool_result',
          tool_use_id: 'mcp_1',
          is_error: true,
          content: [{ type: 'text', text: 'Not found' }],
        },
      ]),
    )
    expect(run.entry('t:mcp_1')).toMatchObject({ title: 'mcp__github__get_pr', status: 'failed' })
  })
})

describe("a result's other blocks", () => {
  it('keeps resources, links, documents, search results and the tools a search found', () => {
    const run = new Run().feed(
      toolCall('t1', 'mcp__docs__fetch', { id: 'a' }),
      toolResult('t1', [
        { type: 'resource', resource: { uri: 'file:///notes.md', text: 'Notes body' } },
        { type: 'resource_link', uri: 'https://docs.dev/guide', name: 'guide', title: 'Guide' },
        {
          type: 'document',
          source: { type: 'base64', media_type: 'application/pdf', data: 'JVBERi0=' },
          title: 'Spec',
        },
        {
          type: 'search_result',
          source: 'https://a.dev',
          title: 'A',
          content: [{ type: 'text', text: 'About A' }],
        },
        { type: 'tool_reference', tool_name: 'mcp__kettu__browser_click' },
      ]),
    )
    const entry = run.entry('t:t1')
    expect(entry).toMatchObject({ status: 'completed' })
    const content = entry?.kind === 'tool' ? entry.content : []
    expect(content[0]).toMatchObject({ type: 'markdown' })
    const markdown = content[0]?.type === 'markdown' ? content[0].markdown : ''
    expect(markdown).toContain('Notes body')
    expect(markdown).toContain('[A](https://a.dev)')
    expect(markdown).toContain('Found tool: Kite · Browser click')
    expect(content.slice(1)).toEqual([
      { type: 'ref', ref: { kind: 'link', uri: 'https://docs.dev/guide', name: 'Guide' } },
      { type: 'ref', ref: { kind: 'unsupported', label: 'Document: Spec' } },
    ])
  })
})

describe('a live compaction', () => {
  it('shows the summary Claude Code goes on from', () => {
    const summary =
      'This session is being continued from a previous conversation. Summary: fixed the build.'
    const run = new Run().feed(
      system('status', { status: 'compacting', uuid: 'c1' }),
      system('compact_boundary', { uuid: 'c2' }),
      {
        type: 'user',
        message: { role: 'user', content: [{ type: 'text', text: summary }] },
        parent_tool_use_id: null,
        uuid: 'u-summary',
        session_id: SESSION,
      },
    )
    expect(run.entries()).toMatchObject([
      { kind: 'compaction', id: 'c:c1', status: 'completed', summary },
    ])
  })
})

describe('lost writes', () => {
  it('say the disk was full and what of the session Claude Code could not save', () => {
    const run = new Run().feed(
      system('session_writes_lost', {
        error_code: 'ENOSPC',
        lost: ['transcript'],
        transcript_session_ids: [SESSION],
      }),
    )
    expect(notices(run)).toMatchObject([
      {
        severity: 'error',
        title: 'The disk is full, so Claude Code could not save all of this session',
        description:
          'Part of this conversation is missing from its history, so resuming it may lose it.',
      },
    ])
  })
})

describe('file tools', () => {
  it("shows each of MultiEdit's edits, and a notebook cell's change once its result has the old source", () => {
    const run = new Run().feed(
      toolCall('t1', 'MultiEdit', {
        file_path: '/repo/a.ts',
        edits: [
          { old_string: 'a', new_string: 'b' },
          { old_string: 'c', new_string: 'd' },
        ],
      }),
      toolCall('t2', 'NotebookEdit', {
        notebook_path: '/repo/n.ipynb',
        cell_id: 'x',
        new_source: 'print(2)',
      }),
      toolResult('t2', 'Updated cell x', {}),
    )
    expect(run.entry('t:t1')).toMatchObject({
      title: 'Edit a.ts',
      locations: [{ path: '/repo/a.ts' }],
      content: [
        { type: 'diff', path: '/repo/a.ts', oldText: 'a', newText: 'b' },
        { type: 'diff', path: '/repo/a.ts', oldText: 'c', newText: 'd' },
      ],
    })
    run.feed(
      toolCall('t3', 'NotebookEdit', { notebook_path: '/repo/n.ipynb', new_source: 'print(3)' }),
    )
    run.feed({
      ...toolResult('t3', 'Updated cell y', {}),
      tool_use_result: { new_source: 'print(3)', old_source: 'print(1)', cell_type: 'code' },
    })
    expect(run.entry('t:t3')).toMatchObject({
      status: 'completed',
      content: [{ type: 'diff', path: '/repo/n.ipynb', oldText: 'print(1)', newText: 'print(3)' }],
    })
  })

  it('names the file SendUserFile sends, and where it is', () => {
    const run = new Run().feed(toolCall('t1', 'SendUserFile', { file_path: '/repo/report.pdf' }))
    expect(run.entry('t:t1')).toMatchObject({
      title: 'Send report.pdf to you',
      locations: [{ path: '/repo/report.pdf' }],
    })
  })
})

describe('a refusal', () => {
  it('says the request went to the fallback model, and why the first refused', () => {
    const run = new Run().feed(
      system('model_refusal_fallback', {
        trigger: 'refusal',
        direction: 'retry',
        scope: 'session',
        original_model: 'claude-opus-5',
        fallback_model: 'claude-sonnet-5',
        api_refusal_category: 'cyber',
        api_refusal_explanation: 'The request asked for a working exploit.',
        content: '',
      }),
      system('model_refusal_no_fallback', { original_model: 'claude-opus-5', content: '' }),
    )
    expect(notices(run)).toMatchObject([
      {
        severity: 'info',
        title: 'Claude switched from Opus 5 to Sonnet 5',
        description:
          'Reason: safeguards flagged it as cybersecurity work.\n\nThe request asked for a working exploit.',
      },
    ])
  })
})

describe('MCP servers', () => {
  const init = (servers: { name: string; status: string }[], uuid: string) =>
    system('init', { mcp_servers: servers, uuid })

  it('says which could not start or need a sign-in, once until their state changes', () => {
    const run = new Run().feed(
      init(
        [
          { name: 'github', status: 'failed' },
          { name: 'linear', status: 'needs-auth' },
          { name: 'kettu', status: 'connected' },
        ],
        'a',
      ),
      init([{ name: 'github', status: 'failed' }], 'b'),
      init([{ name: 'github', status: 'connected' }], 'c'),
      init([{ name: 'github', status: 'failed' }], 'd'),
    )
    expect(notices(run)).toMatchObject([
      {
        id: 'n:mcp:failed:a',
        severity: 'warning',
        title: 'MCP server github could not start',
        mcpServers: ['github'],
      },
      {
        id: 'n:mcp:auth:a',
        title: 'MCP server linear needs you to sign in',
        mcpServers: ['linear'],
      },
      { id: 'n:mcp:failed:d', title: 'MCP server github could not start', mcpServers: ['github'] },
    ])
    expect(run.entry('n:mcp:failed:a')).toMatchObject({
      mcpState: 'failed',
      mcpRecovered: ['github'],
    })
    expect(run.entry('n:mcp:auth:a')).toMatchObject({ mcpState: 'needs-auth' })
  })

  it('tells of a server once across Claude Code starting again, dismissed or not', () => {
    const failing = [
      { name: 'github', status: 'failed' },
      { name: 'linear', status: 'needs-auth' },
    ]
    const run = new Run().feed(init(failing, 'a'))
    for (const at of ['b', 'c', 'd']) run.restart().feed(init(failing, at))
    expect(notices(run).map((notice) => notice.id)).toEqual(['n:mcp:failed:a', 'n:mcp:auth:a'])

    run.update('n:mcp:auth:a', { dismissed: true })
    run.restart().feed(init(failing, 'e'))
    run.deliver(mcpFailedNotice(SESSION, 'github', 'HTTP 500'))
    expect(notices(run)).toHaveLength(2)

    // A changed state is told: linear now fails, and github signed in once and needs it again.
    run.restart().feed(
      init(
        [
          { name: 'github', status: 'connected' },
          { name: 'linear', status: 'failed' },
        ],
        'f',
      ),
    )
    run.restart().feed(init([{ name: 'github', status: 'failed' }], 'g'))
    expect(notices(run).slice(2)).toMatchObject([
      { id: 'n:mcp:failed:f', mcpServers: ['linear'], mcpState: 'failed' },
      { id: 'n:mcp:failed:g', mcpServers: ['github'], mcpState: 'failed' },
    ])
  })

  it('tells of a failed server Kite added once, until it connects', () => {
    const run = new Run()
    run.deliver(mcpFailedNotice(SESSION, 'kettu', 'connect ECONNREFUSED'))
    run.restart().deliver(mcpFailedNotice(SESSION, 'kettu', 'connect ECONNREFUSED'))
    expect(notices(run)).toMatchObject([{ mcpServers: ['kettu'], mcpState: 'failed' }])
    run.feed(init([{ name: 'kettu', status: 'connected' }], 'a'))
    run.restart().deliver(mcpFailedNotice(SESSION, 'kettu', 'connect ECONNREFUSED'))
    expect(notices(run)).toHaveLength(2)
  })
})

describe('a call that did not run', () => {
  it('is cancelled, not failed, when the user stopped it', () => {
    const run = new Run().feed(
      toolCall('t1', 'Bash', { command: 'sleep 100' }),
      toolResult('t1', '[Request interrupted by user for tool use]', { is_error: true }),
    )
    expect(run.entry('t:t1')).toMatchObject({ status: 'cancelled' })
    expect(run.entry('t:t1')).not.toHaveProperty('denied')
  })

  it('is denied by the user who turned its permission down', () => {
    const run = new Run()
      .feed(toolCall('t1', 'Write', { file_path: '/repo/a.ts', content: 'x' }))
      .update('t:t1', { permissionResult: { optionId: 'reject', kind: 'reject_once' } })
      .feed(toolResult('t1', 'The user denied this.', { is_error: true }))
    expect(run.entry('t:t1')).toMatchObject({ status: 'cancelled', denied: { by: 'user' } })
  })

  it('is denied by what denied it without asking, with its reason', () => {
    const run = new Run().feed(
      toolCall('t1', 'Bash', { command: 'rm -rf build' }),
      system('permission_denied', {
        tool_name: 'Bash',
        tool_use_id: 't1',
        decision_reason_type: 'classifier',
        decision_reason: 'Deletes files outside the task',
        message: 'Permission denied',
      }),
      toolResult('t1', 'Permission denied', { is_error: true }),
    )
    expect(run.entry('t:t1')).toMatchObject({
      status: 'cancelled',
      denied: { by: 'review', reason: 'Deletes files outside the task' },
    })
  })

  it('still fails when the tool itself failed', () => {
    const run = new Run().feed(
      toolCall('t1', 'Read', { file_path: '/repo/missing.ts' }),
      toolResult('t1', 'File does not exist.', { is_error: true }),
    )
    expect(run.entry('t:t1')).toMatchObject({ status: 'failed' })
  })
})
