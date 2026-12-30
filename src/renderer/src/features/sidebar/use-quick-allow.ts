import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { SessionSummary } from '@shared/agent-host'
import { requestQueue, type QueuedRequest } from '@shared/permission-queue'
import { host } from '@renderer/lib/host'
import { useSessionsStore } from '@renderer/stores/sessions'
import {
  allowAllOf,
  quickAllowOf,
  type AllowAll,
  type QuickAllow,
  type SessionQueue,
} from './quick-allow-model'
import { mayAllow, rowWaitingSources, waitingSources, type WaitingSource } from './waiting'

/** A session whose requests a row reads, keyed so the key moves whenever what waits there may. */
interface Wanted {
  id: string
  key: string
  count: number
}

const sourceKey = ({ summary }: WaitingSource): string =>
  `${summary.id}\n${summary.updatedAt}\n${summary.permissionCount}`

const wantedOf = (key: string): Wanted => {
  const [id = '', , count = '0'] = key.split('\n')
  return { id, key, count: Number(count) }
}

/**
 * What a row's quick allow reads, as one key: the session its first wait is in, then with `tree`,
 * once one of its sub-sessions waits, every session of its tree that waits, the row's own first.
 */
function readKey(
  byId: Readonly<Record<string, SessionSummary>>,
  rootId: string,
  count: number,
  tree: boolean,
): string {
  const head = rowWaitingSources(byId, rootId, count)[0]
  const all = tree ? waitingSources(byId, rootId, true).filter(mayAllow) : []
  const keys = [head && mayAllow(head) ? sourceKey(head) : '']
  if (all.some((source) => source.place === 'subSession')) keys.push(...all.map(sourceKey))
  return keys.join('\t')
}

interface Read {
  key: string
  /** Empty when the read failed: what waits there is then left for the user. */
  queue: readonly QueuedRequest[]
}

/**
 * Whether a read stays in view while the next one is under way: for the same session with as many
 * requests waiting, as while its other calls stream. One answered or added hides it until read.
 */
function stillShown(readKey: string, key: string): boolean {
  if (readKey === key) return true
  const [readId, , readCount] = readKey.split('\n')
  const [id, , count] = key.split('\n')
  return readId === id && readCount === count
}

/**
 * What a row's 允许 would answer, and with `tree` what its 全部允许 would across a parent's tree:
 * read from the sessions that wait there while `active` (the row under the pointer or the focus),
 * and again for each one that changes then. Nothing is read for a row nobody points at. Each read
 * names its requests by id, so a click answers just what it shows, or is told that was answered.
 * With `hold`, while the tree's list is open, it keeps each session's last read until the next.
 */
export function useQuickAllow(
  rootId: string,
  count: number,
  tree: boolean,
  active: boolean,
  hold: boolean,
) {
  const key = useSessionsStore((s) => (active ? readKey(s.byId, rootId, count, tree) : ''))
  const [reads, setReads] = useState<Readonly<Record<string, Read>>>({})
  // The key each session's read under way was asked at; a newer one makes its answer stale.
  const asked = useRef(new Map<string, string>())
  // Answered from this row: a read that set out before the answer still lists them.
  const [done, setDone] = useState<ReadonlySet<string>>(() => new Set())

  const wanted = useMemo(() => {
    if (!key) return { head: null, tree: null }
    const [head = '', ...rest] = key.split('\t')
    return { head: head ? wantedOf(head) : null, tree: rest.length > 0 ? rest.map(wantedOf) : null }
  }, [key])

  useEffect(() => {
    const all = [...(wanted.head ? [wanted.head] : []), ...(wanted.tree ?? [])]
    for (const want of all) {
      if (reads[want.id]?.key === want.key || asked.current.get(want.id) === want.key) continue
      asked.current.set(want.id, want.key)
      host('sessions.requests', { sessionId: want.id })
        .then(
          ({ entries }) => requestQueue(entries),
          () => [],
        )
        .then((queue) => {
          if (asked.current.get(want.id) !== want.key) return
          asked.current.delete(want.id)
          setReads((before) => ({ ...before, [want.id]: { key: want.key, queue } }))
        })
    }
  }, [wanted, reads])

  const result = useMemo(() => {
    const shown = (want: Wanted): Read | null => {
      const read = reads[want.id]
      return read && stillShown(read.key, want.key) ? read : null
    }
    const open = (queue: readonly QueuedRequest[]) =>
      queue.filter((entry) => !done.has(entry.permission.requestId))
    const headRead = wanted.head && shown(wanted.head)
    const allow: QuickAllow | null =
      wanted.head && headRead ? quickAllowOf(wanted.head.id, open(headRead.queue)) : null
    let all: AllowAll | null = null
    if (wanted.tree) {
      const queues = wanted.tree.map((want) => {
        const read = hold ? (reads[want.id] ?? null) : shown(want)
        return read && { sessionId: want.id, queue: read.queue, count: want.count }
      })
      // Shown once every session is read, so its count does not grow under the pointer; an open
      // list takes in a session that starts waiting once it is read.
      const ready = queues.filter((queue): queue is SessionQueue => queue !== null)
      if (hold || ready.length === queues.length) all = allowAllOf(ready, done)
    }
    return { allow, all }
  }, [wanted, reads, done, hold])

  const answered = useCallback((requestIds: readonly string[]) => {
    setDone((before) => new Set([...before, ...requestIds]))
  }, [])

  return { ...result, answered }
}

/** Whether the pointer is on the row or the focus inside it, from the row's own events. */
export function useRowActive(row: RefObject<HTMLElement | null>): boolean {
  const [hover, setHover] = useState(false)
  const [focus, setFocus] = useState(false)
  useEffect(() => {
    const element = row.current
    if (!element) return
    // Over rather than enter, so a pointer already on the row when it starts waiting counts at its
    // next move onto one of the row's parts.
    const enter = () => setHover(true)
    const leave = () => setHover(false)
    const focusIn = () => setFocus(true)
    const focusOut = (event: FocusEvent) => {
      if (!element.contains(event.relatedTarget as Node | null)) setFocus(false)
    }
    element.addEventListener('pointerover', enter)
    element.addEventListener('pointerleave', leave)
    element.addEventListener('focusin', focusIn)
    element.addEventListener('focusout', focusOut)
    return () => {
      element.removeEventListener('pointerover', enter)
      element.removeEventListener('pointerleave', leave)
      element.removeEventListener('focusin', focusIn)
      element.removeEventListener('focusout', focusOut)
    }
  }, [row])
  return hover || focus
}
