import type { TFunction } from 'i18next'
import type { ReplyCard } from '@shared/reply-cards'
import { answeredCard, saidAfter } from '@shared/reply-cards/answered'
import { useThreadsStore } from '@renderer/stores/threads'

/** What the user said next after the reply `entryId`; null while they said nothing. */
export function useSaidAfter(sessionId: string | null, entryId: string | null): string | null {
  return useThreadsStore((s) => {
    const state = sessionId === null ? null : s.replicas[sessionId]?.state
    return state && entryId !== null ? saidAfter(state, entryId) : null
  })
}

/** The answer a card folds to, given what the user said next, as `answeredCard` reads it. */
export function answerOf(
  card: ReplyCard,
  said: string | null,
  t: TFunction<'session'>,
): string | null {
  return answeredCard(card, said, {
    listSeparator: t('cards.listSeparator'),
    todoAll: (count) => t('cards.todo.all', { count }),
    todoSome: (count) => t('cards.todo.some', { count }),
    saySend: t('cards.draft.saySend'),
    sayUse: t('cards.draft.sayUse'),
    sayEdited: t('cards.draft.sayEdited'),
    sent: t('cards.draft.sent'),
    used: t('cards.draft.used'),
  })
}
