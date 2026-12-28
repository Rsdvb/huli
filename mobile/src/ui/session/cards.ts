// What the cards of replies (components/cards) keep and send: what the user did on each, in the
// app's memory, so a card that scrolled away and back is as they left it, and their answer, which
// goes out as their message. The words sent are the desktop's own in Chinese, so either device
// knows what was answered on the other.

import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  type ReactNode,
} from 'react'
import type { ReplyCard } from '@shared/reply-cards'
import { answeredCard, saidAfter, WAITS, type AnswerWords } from '@shared/reply-cards/answered'
import type { FormMemory } from '@shared/reply-cards/read-fields'
import type { ThreadState } from '@shared/thread'
import { hostErrorText } from '../../hostErrors'
import { createStore, useSelector, type Store } from '../../select'
import { MaybeSent } from '../../sendOnce'
import { showNotice } from '../NoticeBar'
import { haptic } from './feedback'

export interface CardMemory extends FormMemory {
  /** Chart and table of the same data: the one the user switched to. */
  view?: 'chart' | 'table'
  /** All rows of a list that shows its first ones. */
  all?: boolean
  sort?: { column: number; descending: boolean } | null
  /** Options picked, rows ticked or questions answered, by their position. */
  picked?: Readonly<Record<string, readonly string[]>>
  /** An answer typed in place of the ones offered, by question. */
  typed?: Readonly<Record<string, string>>
  /** A draft's text once the user changed it. */
  body?: string
  /** What went to the agent from the card. */
  sent?: string
  /** A folded card the user opened again. */
  open?: boolean
}

/** How many cards are kept; the ones untouched longest go first. */
const KEPT = 400
const NOTHING: CardMemory = {}
const memories = createStore<ReadonlyMap<string, CardMemory>>(new Map())

export function rememberCard(key: string, change: Partial<CardMemory>): void {
  memories.set((was) => {
    const next = new Map(was)
    next.delete(key)
    next.set(key, { ...was.get(key), ...change })
    if (next.size > KEPT) next.delete(next.keys().next().value!)
    return next
  })
}

export function useCardMemory(key: string): CardMemory {
  return useSelector(
    memories,
    useCallback((all: ReadonlyMap<string, CardMemory>) => all.get(key) ?? NOTHING, [key]),
  )
}

/** The conversation the cards stand in: what was said after them, and where their answers go. */
export interface CardHost {
  thread: Store<ThreadState | null>
  send(text: string): Promise<void>
}

const Host = createContext<CardHost | null>(null)

/**
 * Lets the cards under it be answered with `send`; null where they only show, as in a session
 * that is not the user's to write in.
 */
export function CardHostProvider(props: {
  thread: Store<ThreadState | null>
  send: ((text: string) => Promise<void>) | null
  children?: ReactNode
}) {
  const latest = useRef(props.send)
  useLayoutEffect(() => {
    latest.current = props.send
  })
  const { thread } = props
  const answers = props.send !== null
  const host = useMemo<CardHost | null>(
    () =>
      answers
        ? {
            thread,
            send: (text) =>
              latest.current?.(text) ?? Promise.reject(new Error('没有发出去，请稍后再试。')),
          }
        : null,
    [answers, thread],
  )
  return createElement(Host.Provider, { value: host }, props.children)
}

export const useCardHost = (): CardHost | null => useContext(Host)

export const WORDS: AnswerWords = {
  listSeparator: '、',
  todoAll: (count) => `${count} 件都做了`,
  todoSome: (count) => `做了 ${count} 件`,
  saySend: '发出去吧',
  sayUse: '就用这份',
  sayEdited: '用我改过的这份：',
  sent: '已发送',
  used: '用这份',
}

const NO_THREAD = createStore<ThreadState | null>(null)

/** The answer a card folds to, sent from here or said in the conversation; null while it is open. */
export function useCardAnswer(
  card: ReplyCard,
  entryId: string,
  memory: CardMemory,
  host: CardHost | null,
): string | null {
  const waits = WAITS.has(card.type)
  const said = useSelector(
    waits && host ? host.thread : NO_THREAD,
    useCallback(
      (thread: ThreadState | null) => (thread ? saidAfter(thread, entryId) : null),
      [entryId],
    ),
  )
  return memory.sent ?? answeredCard(card, said, WORDS)
}

/**
 * Sends what the user pressed on a card as their message. The card folds to `shown` at once, and
 * opens again when the message did not go.
 */
export function sendFromCard(host: CardHost, key: string, text: string, shown: string): void {
  rememberCard(key, { sent: shown, open: false })
  haptic.tap()
  // An answer such as "/api" is words, not one of the agent's commands.
  host.send(text.startsWith('/') ? ` ${text}` : text).catch((error: unknown) => {
    rememberCard(key, { sent: undefined })
    // The user took it back themselves, as when asked whether to go on here.
    if (error instanceof Error && error.message === '') return
    showNotice({
      text:
        error instanceof MaybeSent
          ? error.message
          : hostErrorText(error, '没有发出去，请稍后再试。'),
      tone: 'warning',
    })
  })
}
