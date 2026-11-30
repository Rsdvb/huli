// Huli: the review demo computer's turn (tools/huli/README.md, Review demo computer). With
// FAKE_AGENT_DEMO=1 every prompt plays one of a few short stories about the demo project that
// tools/huli/demo/seed holds: a thought, a file read, an edit with a small diff, a command with
// its output, sometimes a question first, and a reply. Nothing is written or run: the edit and the
// output are the story's, so every reviewer finds the project as it was.

import { join } from 'node:path'
import type { ToolCallUpdate } from '@agentclientprotocol/sdk/unstable'
import { tokenChunks } from './content.ts'
import type { Scenario, Turn } from './turn.ts'

interface Story {
  /** Words of a prompt that pick this story; a prompt naming none takes the next in turn. */
  match: RegExp
  thought: string
  plan: string
  read: { path: string; text: string }
  edit: { path: string; before: string; after: string }
  command: { line: string; description: string; output: string }
  /** The command waits for the user's yes, as a real agent's would. */
  ask: boolean
  reply: string
}

const GREETING_BEFORE = `export function greet(name: string): string {
  return \`Hello, \${name}!\`
}
`

const GREETING_AFTER = `export function greet(name: string, returning = false): string {
  return returning ? \`Welcome back, \${name}!\` : \`Hello, \${name}!\`
}
`

const DATE_BEFORE = `export function formatDate(date: Date): string {
  return \`\${date.getFullYear()}-\${date.getMonth()}-\${date.getDate()}\`
}
`

const DATE_AFTER = `export function formatDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return \`\${date.getFullYear()}-\${month}-\${day}\`
}
`

const README_BEFORE = `# Kite demo app

A tiny TypeScript project for trying Kite.
`

const README_AFTER = `# Kite demo app

A tiny TypeScript project for trying Kite.

## Scripts

- \`npm test\` runs the tests in \`test/\`.
- \`npm run build\` compiles \`src/\` into \`dist/\`.
`

const TSCONFIG_BEFORE = `{
  "compilerOptions": {
    "strict": true,
    "outDir": "dist"
  }
}
`

const TSCONFIG_AFTER = `{
  "compilerOptions": {
    "strict": true,
    "incremental": true,
    "outDir": "dist"
  }
}
`

export const DEMO_STORIES: Story[] = [
  {
    match: /greet|welcome|hello|user/i,
    thought:
      'The greeting lives in src/greeting.ts. A returning user should see a different line, so ' +
      'the function needs to know whether they have been here before. An optional flag keeps ' +
      'every existing call working.',
    plan: "I'll look at the greeting first, then add the returning-user case and run the tests.",
    read: { path: 'src/greeting.ts', text: GREETING_BEFORE },
    edit: { path: 'src/greeting.ts', before: GREETING_BEFORE, after: GREETING_AFTER },
    command: {
      line: 'npm test',
      description: 'Run the tests',
      output: [
        '> kite-demo-app@1.0.0 test',
        '> node --test test/',
        '',
        '✔ greets a new user (0.4ms)',
        '✔ welcomes a returning user (0.1ms)',
        '✔ formats a date (0.2ms)',
        'ℹ tests 3  pass 3  fail 0',
      ].join('\n'),
    },
    ask: false,
    reply:
      'Done. `greet()` now takes an optional `returning` flag:\n\n' +
      '- **New users** still see `Hello, Ada!`\n' +
      '- **Returning users** see `Welcome back, Ada!`\n\n' +
      'Existing calls keep working because the flag defaults to `false`, and all 3 tests pass.',
  },
  {
    match: /date|month|bug|fix|broken/i,
    thought:
      'Dates come out as 2026-0-5 for January 5th. getMonth() counts from zero and nothing pads ' +
      'the numbers, so the month is off by one and single digits lose their leading zero.',
    plan: 'Let me read the date helper; I suspect an off-by-one in the month.',
    read: { path: 'src/date.ts', text: DATE_BEFORE },
    edit: { path: 'src/date.ts', before: DATE_BEFORE, after: DATE_AFTER },
    command: {
      line: 'npm test -- --test-name-pattern=date',
      description: 'Run the date tests',
      output: [
        '> kite-demo-app@1.0.0 test',
        '> node --test test/ --test-name-pattern=date',
        '',
        '✔ formats a date (0.3ms)',
        '✔ pads January the 5th as 2026-01-05 (0.1ms)',
        'ℹ tests 2  pass 2  fail 0',
      ].join('\n'),
    },
    ask: true,
    reply:
      'Found it: `getMonth()` is zero-based, so every date was a month early, and days below 10 ' +
      'lost their leading zero.\n\n' +
      '| Date | Before | After |\n|---|---|---|\n| Jan 5 | `2026-0-5` | `2026-01-05` |\n' +
      '| Nov 30 | `2026-10-30` | `2026-11-30` |\n\nThe date tests pass now.',
  },
  {
    match: /readme|doc|explain|script/i,
    thought:
      'The README says what the project is but not how to work on it. The scripts in ' +
      'package.json are the useful part: test and build.',
    plan: "I'll read the README and add the scripts a newcomer needs.",
    read: { path: 'README.md', text: README_BEFORE },
    edit: { path: 'README.md', before: README_BEFORE, after: README_AFTER },
    command: {
      line: 'npx markdownlint README.md',
      description: 'Check the README',
      output: 'README.md: no problems found',
    },
    ask: false,
    reply:
      'I added a **Scripts** section to the README, so a newcomer knows to run `npm test` and ' +
      '`npm run build`. The Markdown check is clean.',
  },
  {
    match: /build|fast|speed|slow|compile/i,
    thought:
      'Every build compiles the whole project again. TypeScript can keep what it learned in a ' +
      '.tsbuildinfo file and only redo the files that changed.',
    plan: 'Let me check the compiler settings; incremental builds should help.',
    read: { path: 'tsconfig.json', text: TSCONFIG_BEFORE },
    edit: { path: 'tsconfig.json', before: TSCONFIG_BEFORE, after: TSCONFIG_AFTER },
    command: {
      line: 'npm run build',
      description: 'Build the project',
      output: ['> kite-demo-app@1.0.0 build', '> tsc', '', 'Done in 0.8s (was 2.9s)'].join('\n'),
    },
    ask: true,
    reply:
      'Turned on `incremental` in `tsconfig.json`. The second build took **0.8 s instead of ' +
      '2.9 s**, since TypeScript now only rebuilds the files that changed.',
  },
]

/** The note the first turn of a session ends with, so nobody takes the agent for a real one. */
const DEMO_NOTE =
  '\n\n_This is Kite’s demo agent: it plays scripted replies on a demo computer, and nothing it ' +
  'shows was run._'

/** The story for this prompt: the one its words pick, else the next one in turn. */
function storyFor(turn: Turn): Story {
  const picked = DEMO_STORIES.find((story) => story.match.test(turn.text))
  if (picked) return picked
  let hash = turn.session.turns
  for (const char of turn.text) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return DEMO_STORIES[hash % DEMO_STORIES.length]!
}

async function say(
  turn: Turn,
  text: string,
  kind: 'agent' | 'thought' = 'agent',
): Promise<boolean> {
  const messageId = kind === 'agent' ? turn.messageId() : undefined
  const tokens = tokenChunks(text)
  for (let i = 0; i < tokens.length; i += 3) {
    if (turn.signal.aborted) return false
    await turn.send({
      sessionUpdate: kind === 'thought' ? 'agent_thought_chunk' : 'agent_message_chunk',
      content: { type: 'text', text: tokens.slice(i, i + 3).join('') },
      ...(messageId ? { messageId } : {}),
    })
    await turn.sleep(kind === 'thought' ? 25 : 35)
  }
  return !turn.signal.aborted
}

const fence = (text: string): string => '```\n' + text + '\n```'

/** The context the turn used, as agents report it. */
async function sendUsage(turn: Turn, tokens: number): Promise<void> {
  const session = turn.session
  session.usedTokens = Math.min(200_000, session.usedTokens + tokens)
  await turn.send({ sessionUpdate: 'usage_update', used: session.usedTokens, size: 200_000 })
}

export const demoTurn: Scenario = async (turn) => {
  const story = storyFor(turn)
  const n = turn.id
  const at = (path: string) => join(turn.session.cwd, path)
  if (!(await say(turn, story.thought, 'thought'))) return 'cancelled'
  if (!(await say(turn, story.plan + '\n\n'))) return 'cancelled'

  const readId = `demo-read-${n}`
  await turn.send({
    sessionUpdate: 'tool_call',
    toolCallId: readId,
    title: `Read ${story.read.path}`,
    kind: 'read',
    status: 'in_progress',
    locations: [{ path: at(story.read.path) }],
    rawInput: { file_path: at(story.read.path) },
  })
  await turn.sleep(300)
  await turn.send({
    sessionUpdate: 'tool_call_update',
    toolCallId: readId,
    status: 'completed',
    content: [{ type: 'content', content: { type: 'text', text: fence(story.read.text) } }],
  })
  if (turn.signal.aborted) return 'cancelled'

  const editId = `demo-edit-${n}`
  const editPath = at(story.edit.path)
  await turn.send({
    sessionUpdate: 'tool_call',
    toolCallId: editId,
    title: `Edit ${story.edit.path}`,
    kind: 'edit',
    status: 'in_progress',
    locations: [{ path: editPath, line: 1 }],
    rawInput: { file_path: editPath, old_string: story.edit.before, new_string: story.edit.after },
  })
  await turn.sleep(500)
  await turn.send({
    sessionUpdate: 'tool_call_update',
    toolCallId: editId,
    status: 'completed',
    content: [
      { type: 'diff', path: editPath, oldText: story.edit.before, newText: story.edit.after },
    ],
  })
  if (turn.signal.aborted) return 'cancelled'

  const commandId = `demo-run-${n}`
  const { line, description, output } = story.command
  await turn.send({
    sessionUpdate: 'tool_call',
    toolCallId: commandId,
    title: line,
    kind: 'execute',
    status: story.ask ? 'pending' : 'in_progress',
    rawInput: { command: line, description },
  })
  if (story.ask) {
    const call: ToolCallUpdate = {
      toolCallId: commandId,
      title: line,
      kind: 'execute',
      rawInput: { command: line, description },
    }
    const outcome = await turn.requestPermission(call, [
      { optionId: 'allow-once', name: 'Allow', kind: 'allow_once' },
      { optionId: 'reject-once', name: 'Reject', kind: 'reject_once' },
    ])
    if (outcome === 'cancelled') return 'cancelled'
    if (!outcome.startsWith('allow')) {
      await turn.send({
        sessionUpdate: 'tool_call_update',
        toolCallId: commandId,
        status: 'failed',
      })
      const skipped = "OK, I won't run it. The edit is in place; run it yourself when you like."
      if (!(await say(turn, skipped))) return 'cancelled'
      await sendUsage(turn, 900)
      return 'end_turn'
    }
    await turn.send({
      sessionUpdate: 'tool_call_update',
      toolCallId: commandId,
      status: 'in_progress',
    })
  }
  await turn.sleep(700)
  await turn.send({
    sessionUpdate: 'tool_call_update',
    toolCallId: commandId,
    status: 'completed',
    content: [{ type: 'content', content: { type: 'text', text: fence(`$ ${line}\n${output}`) } }],
    rawOutput: { exitCode: 0 },
  })
  const reply = story.reply + (turn.session.turns === 1 ? DEMO_NOTE : '')
  if (!(await say(turn, reply))) return 'cancelled'
  await sendUsage(turn, 1400)
  return 'end_turn'
}
