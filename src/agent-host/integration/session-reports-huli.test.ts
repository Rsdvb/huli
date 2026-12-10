// Huli: Kite's own cases of the reports a started session sends back, kept when Kettu trimmed
// session-reports.test.ts: a report is steered into the running turn as a report, waits off the
// queue for an agent that cannot steer, keeps its place when the turn was ending, and skips no
// question the user was asked.

import { afterEach, expect, it, vi } from 'vitest'
import { reportedTurns, type ThreadEntry } from '@shared/thread'
import { FakeAppServer, FakeRpcError, turn } from '../testing/fake-app-server'
import { startTestHost, type TestHost, type TestPort } from '../testing/harness'

// A host starts and runs two sessions; a busy machine takes longer than the 5 s default.
vi.setConfig({ testTimeout: 60_000 })

const hosts: TestHost[] = []

afterEach(async () => {
  for (const host of hosts.splice(0)) await host.stop()
})

type UserEntry = Extract<ThreadEntry, { kind: 'user' }>

const isReport = (entry: ThreadEntry): entry is UserEntry =>
  entry.kind === 'user' && entry.from?.ended !== undefined

/** Starts a session of the caller's that reports back, as start_session does. */
function startChild(host: TestHost, callerId: string, prompt = 'Check the tests'): Promise<string> {
  return host.host.sessions.startFromTool(callerId, {
    prompt,
    agentId: 'fake-agent',
    options: {},
    report: true,
  })
}

/** A fake agent session whose turn runs on until it is stopped. */
async function workingCaller(env?: Record<string, string>) {
  const host = await startTestHost(env ? { agentEnv: env } : {})
  hosts.push(host)
  const window = host.connect()
  const { id } = await window.request('sessions.create', {
    agentId: 'fake-agent',
    projectPath: host.project,
  })
  await window.open(id)
  await window.untilStatus(id, 'ready')
  await window.request('sessions.prompt', {
    sessionId: id,
    content: [{ type: 'text', text: '/cancel' }],
  })
  // At the agent, as a long turn is by the time a session it started ends one.
  await window.untilEntry(
    id,
    (entry) => entry.kind === 'agent' && entry.markdown.startsWith('Working on step'),
  )
  return { host, window, id }
}

const PROMPT = 'ask me something'

/** A Codex session with a turn that runs. */
async function runningCodex() {
  const server = new FakeAppServer()
  const started: { threadId?: string; turnId?: string } = {}
  server.on('turn/start', (params, self) => {
    const turnId = self.nextTurnId()
    const input = params.input as { text?: string }[]
    if (input[0]?.text === PROMPT) Object.assign(started, { threadId: params.threadId, turnId })
    return { turn: turn(turnId) }
  })
  const host = await startTestHost({ fakeAppServer: server })
  hosts.push(host)
  const window = host.connect()
  const { id } = await window.request('sessions.create', {
    agentId: 'codex',
    projectPath: host.project,
  })
  await window.open(id)
  await window.untilStatus(id, 'ready')
  void window.request('sessions.prompt', {
    sessionId: id,
    content: [{ type: 'text', text: PROMPT }],
  })
  await server.until(() => started.turnId !== undefined)
  return { server, host, window, id, started }
}

const steeredTexts = (server: FakeAppServer) =>
  server.sent('turn/steer').map((params) => (params.input as { text: string }[])[0]!.text)

function queueOf(window: TestPort, id: string) {
  return window.thread(id).session.queue
}

it('steers a report into the running turn at once, as a report and not the user’s message', async () => {
  const { host, window, id } = await workingCaller()
  const childId = await startChild(host, id)

  await window.untilEntry(id, isReport)
  const report = window.entries(id).find(isReport)!
  expect(report).toMatchObject({
    steered: true,
    from: { sessionId: childId, ended: { stopReason: 'end_turn' } },
  })
  expect(report.content).toEqual([
    {
      type: 'text',
      text:
        `Kettu: the turn (round 1) you asked the Fake agent session ${childId} for has ended. ` +
        'Read its reply with get_session.',
    },
  ])
  // The agent read it in the turn it is in, which runs on.
  await window.untilEntry(
    id,
    (entry) => entry.kind === 'agent' && entry.markdown.startsWith('Noted mid-turn: Kettu:'),
  )
  expect(queueOf(window, id)).toEqual([])
  expect(window.summary(id)?.status).toBe('running')
})

it('keeps the reports for an agent that cannot steer off the queue, and joins them as they go', async () => {
  const { host, window, id } = await workingCaller({ FAKE_AGENT_WITHOUT: 'steering' })
  const pending = () => host.host.sessions.pendingInterSessionOf(id)
  const first = await startChild(host, id, 'Check the tests')
  await window.until(() => pending().length === 1)
  const second = await startChild(host, id, 'Check the docs')
  const third = await startChild(host, id, 'Check the build')
  await window.until(() => pending().length === 3)

  expect(queueOf(window, id)).toEqual([])
  expect(pending().map((item) => [item.from?.sessionId, item.from?.ended?.stopReason])).toEqual([
    [first, 'end_turn'],
    [second, 'end_turn'],
    [third, 'end_turn'],
  ])
  expect(window.entries(id).some(isReport)).toBe(false)

  // Archiving one of the sessions takes its report out; the others wait on.
  await host.host.sessions.archiveStarted(first, 'Fake agent')
  await window.until(() => pending().length === 2)
  expect(pending()[0]!.from).toEqual({
    sessionId: second,
    title: 'Check the docs',
    ended: {
      agent: 'Fake agent',
      stopReason: 'end_turn',
      round: 1,
      completedAt: expect.any(Number),
      entryId: expect.any(String),
      pos: 0,
    },
  })

  // Once the turn ends, the reports that waited together go as one, which tells of each turn.
  await window.request('sessions.cancel', { sessionId: id })
  await window.untilStatus(id, 'ready')
  await window.request('sessions.prompt', {
    sessionId: id,
    content: [{ type: 'text', text: 'Go on' }],
  })
  await window.untilEntry(id, isReport)
  const reports = window.entries(id).filter(isReport)
  expect(reports).toHaveLength(1)
  expect(reportedTurns(reports[0]!.from).map((turn) => turn.sessionId)).toEqual([second, third])
  const text = reports[0]!.content[0]!.type === 'text' ? reports[0]!.content[0]!.text : ''
  expect(text).toContain(`session ${second} for has ended`)
  expect(text).toContain(`session ${third} for has ended`)
  expect(pending()).toEqual([])
})

it('keeps a report where it waits when the turn was ending', async () => {
  const { server, host, window, id } = await runningCodex()
  server.on('turn/steer', () => {
    throw new FakeRpcError(-32600, 'no active turn to steer')
  })
  await window.request('sessions.queue', {
    sessionId: id,
    content: [{ type: 'text', text: 'Then the docs' }],
  })
  const childId = await startChild(host, id)

  await server.until(() => server.sent('turn/steer').length === 1)
  const pending = host.host.sessions.pendingInterSessionOf(id)
  // Apart from the user's own message, which keeps its place in the queue.
  expect(pending).toHaveLength(1)
  expect(pending[0]!.from).toMatchObject({ sessionId: childId, ended: { stopReason: 'end_turn' } })
  expect(queueOf(window, id)).toHaveLength(1)
  expect(queueOf(window, id)[0]!.from).toBeUndefined()
  expect(steeredTexts(server)[0]).toContain(`session ${childId} for has ended`)
})

it('skips no question for a report: it waits, and goes into the turn once answered', async () => {
  const { server, host, window, id, started } = await runningCodex()
  const asked = server.request('item/tool/requestUserInput', {
    ...started,
    itemId: 'ask-1',
    questions: [
      {
        id: 'q',
        header: 'Indent',
        question: 'Tabs or spaces?',
        isOther: true,
        isSecret: false,
        options: [
          { label: 'Tabs', description: '' },
          { label: 'Spaces', description: '' },
        ],
      },
    ],
  })
  await window.untilStatus(id, 'awaiting_permission')
  let answered: unknown = null
  void asked.answer.then((answer) => (answered = answer))
  const childId = await startChild(host, id)
  const pending = () => host.host.sessions.pendingInterSessionOf(id)

  await window.until(() => pending().length === 1)
  expect(pending()[0]!.from).toMatchObject({ sessionId: childId })
  expect(queueOf(window, id)).toEqual([])
  expect(server.sent('turn/steer')).toHaveLength(0)
  expect(answered).toBeNull()
  const ask = window.entries(id).find((entry) => entry.kind === 'tool' && entry.permission)
  expect(ask).toMatchObject({ permission: { questions: [{ question: 'Tabs or spaces?' }] } })

  const requestId = ask?.kind === 'tool' ? ask.permission!.requestId : ''
  await window.request('permissions.respond', {
    sessionId: id,
    requestId,
    answers: [{ question: 0, choices: [1] }],
  })
  await server.until(() => server.sent('turn/steer').length === 1)
  expect(steeredTexts(server)[0]).toContain(`session ${childId} for has ended`)
  expect(await asked.answer).not.toEqual({ answers: {} })
  await window.until(() => pending().length === 0)
  await window.untilEntry(id, isReport)
  expect(window.entries(id).find(isReport)).toMatchObject({ steered: true })
})
