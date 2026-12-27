// Huli: the questions and plans of a Claude in Kite's VM as the cards Kite's own chats with Claude
// have. The bridge (`tools/isolation/guest-asks.mjs`) sends them as a permission request with
// `_meta`: `kite/questions` holds AskUserQuestion's questions, `kite/plan` ExitPlanMode's plan. The
// answer goes back beside the outcome: `kite/input` is what the tool's input gains, `kite/message`
// what the model hears about a refusal.

import type * as acp from '@agentclientprotocol/sdk/unstable'
import type { SessionTarget } from '../connection'
import {
  ANSWER_IN_REPLY,
  KEEP_PLANNING,
  keepPlanningWith,
  OTHER_ANSWER,
  pendingQuestions,
  questionAnnotations,
  questionAnswers,
  questionOptions,
  QUESTIONS_SKIPPED,
  QUESTION_UNREADABLE,
} from '../claude/permissions'
import { askedQuestions, type AskedQuestion } from '../claude/tools'
import { t } from '../i18n'
import { mapPermissionToolCall } from './mapper'

export type IsolationCard =
  { kind: 'questions'; questions: AskedQuestion[] | null } | { kind: 'plan'; plan: string }

/** What a request of the bridge asks besides permission; null for a plain permission. */
export function isolationCard(toolCall: acp.ToolCallUpdate): IsolationCard | null {
  const questions = toolCall._meta?.['kite/questions']
  if (questions !== undefined)
    return { kind: 'questions', questions: askedQuestions({ questions }) }
  const plan = toolCall._meta?.['kite/plan']
  return typeof plan === 'string' ? { kind: 'plan', plan } : null
}

const allow = (input?: Record<string, unknown>): acp.RequestPermissionResponse => ({
  outcome: { outcome: 'selected', optionId: 'allow' },
  ...(input ? { _meta: { 'kite/input': input } } : {}),
})
const deny = (message: string): acp.RequestPermissionResponse => ({
  outcome: { outcome: 'selected', optionId: 'deny' },
  _meta: { 'kite/message': message },
})
const CANCELLED: acp.RequestPermissionResponse = { outcome: { outcome: 'cancelled' } }

/** Shows the card in the session it was asked in and gives the bridge the user's answer. */
export async function askIsolationCard(
  card: IsolationCard,
  toolCall: acp.ToolCallUpdate,
  target: SessionTarget,
  signal: AbortSignal,
): Promise<acp.RequestPermissionResponse> {
  if (card.kind === 'questions' && !card.questions) return deny(QUESTION_UNREADABLE)
  const { questions } = card.kind === 'questions' ? card : { questions: null }
  const { entryId, output } = mapPermissionToolCall(
    toolCall,
    target.context(),
    questions?.[0]!.question,
  )
  const answer = await target.requestPermission(
    {
      toolCallId: toolCall.toolCallId,
      toolEntryId: entryId,
      output,
      ...(questions
        ? { options: questionOptions(questions[0]!), questions: pendingQuestions(questions) }
        : {
            options: [
              {
                id: 'allow',
                name: t('permission.exitPlan.approve'),
                kind: 'allow_once',
                preferred: true,
              },
              {
                id: 'deny',
                name: t('permission.exitPlan.keepPlanning'),
                kind: 'reject_once',
                note: true,
              },
            ],
            plan: card.kind === 'plan' ? card.plan : '',
          }),
    },
    signal,
  )
  if (answer === 'cancelled' || 'values' in answer) return CANCELLED
  if ('unsupported' in answer) return deny(answer.unsupported)
  if (!questions) {
    if (!('optionId' in answer)) return CANCELLED
    if (answer.optionId === 'allow') return allow()
    return deny(answer.note ? keepPlanningWith(answer.note) : KEEP_PLANNING)
  }
  if ('answers' in answer) {
    const answers = questionAnswers(questions, answer.answers)
    if (Object.keys(answers).length === 0) return deny(QUESTIONS_SKIPPED)
    const annotations = questionAnnotations(questions, answer.answers)
    return allow({ answers, ...(annotations ? { annotations } : {}) })
  }
  // A client without the card's questions answers the first one alone.
  const chosen = questions[0]!.options[Number(answer.optionId.replace(/^answer:/, ''))]
  if (answer.optionId === OTHER_ANSWER || !chosen) return deny(ANSWER_IN_REPLY)
  return allow({ answers: { [questions[0]!.question]: chosen.label } })
}
