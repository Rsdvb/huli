// What the VM's Claude asks the person: to allow a tool, to answer questions, to approve a plan.
// Kite shows the last two as the cards its own chats with Claude have, by the `_meta` here.
import { label, plainTitle } from './tasks.mjs'

// Only built-in guest tools. New tool types, questions, plan transitions
// and all host capabilities have separate authorization paths.
export const guestTools = new Set([
  'Bash',
  'Read',
  'Write',
  'Edit',
  'MultiEdit',
  'Glob',
  'Grep',
  'NotebookEdit',
  'WebSearch',
  'WebFetch',
  'Task',
  'Agent',
  'TaskOutput',
  'TaskStop',
  'TodoWrite',
  'TaskCreate',
  'TaskUpdate',
  'TaskList',
  'TaskGet',
  'Skill',
  'ToolSearch',
  'NotebookRead',
  'LSP',
])
// These wait for the person's own answer, whatever is allowed.
export const questions = new Set(['AskUserQuestion', 'EnterPlanMode', 'ExitPlanMode'])

const textContent = (text) => [{ type: 'content', content: { type: 'text', text } }]

/** The card of one request, as the tool call of a `session/request_permission`. */
export function askCard(name, input, toolCallId) {
  const card = { toolCallId, title: name, status: 'pending', kind: 'other' }
  const asked = name === 'AskUserQuestion' && Array.isArray(input.questions) && input.questions[0]
  if (asked)
    return {
      ...card,
      title: plainTitle(label(asked.header) || label(asked.question) || name),
      _meta: { 'kite/questions': input.questions },
    }
  if (name === 'ExitPlanMode')
    return {
      ...card,
      title: '批准计划',
      kind: 'switch_mode',
      _meta: { 'kite/plan': typeof input.plan === 'string' ? input.plan : '' },
    }
  if (name === 'EnterPlanMode') return { ...card, title: '先做计划，再动手', kind: 'switch_mode' }
  if (name === 'Bash' && typeof input.command === 'string')
    return {
      ...card,
      title: plainTitle(label(input.description) || '虚拟机命令'),
      rawInput: input,
      content: textContent('```\n' + input.command.replaceAll('```', "'''") + '\n```'),
    }
  return { ...card, rawInput: input, content: textContent(JSON.stringify(input, null, 2)) }
}

/** What the CLI hears about the answer. `meta` is what Kite sent with it. */
export function askAnswer(input, allow, meta) {
  const more = meta?.['kite/input']
  if (allow)
    return {
      behavior: 'allow',
      updatedInput: more && typeof more === 'object' ? { ...input, ...more } : input,
    }
  const message = meta?.['kite/message']
  return {
    behavior: 'deny',
    message: typeof message === 'string' && message ? message : 'Permission declined in Kite',
  }
}
