import type { ReplyCard } from './types'

// The rows of a `timeline` card: what happened when, or a day with its gaps and clashes.

const RANGE = /(\d{1,2}:\d{2})\s*(?:[-–—~～]|到|至|to)\s*(\d{1,2}:\d{2})/

/** Minutes since midnight of the first clock time in `text`, or NaN. */
function minutesOf(text: string | undefined): number {
  const match = /(\d{1,2}):(\d{2})/.exec(text ?? '')
  return match ? Number(match[1]) * 60 + Number(match[2]) : Number.NaN
}

export const clockOf = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

export type MomentTone = 'bad' | 'ok' | 'warn' | null
export interface Moment {
  time: string
  what: string
  detail: string
  tone: MomentTone
  /** Between what broke and what mended it, where the line is red. */
  hurt: boolean
}

function toneOf(cell: string): MomentTone {
  if (/^(?:坏|故障|异常|严重|出错|失败|中断|障害|bad|down|error|fail|outage|broken)/i.test(cell)) {
    return 'bad'
  }
  // "Done" is no recovery: only what says that it works again is one.
  if (
    /^(?:好了|已?恢复|已?修好|已?修复|已?解决|復旧|ok\b|fixed|resolved|recovered|restored)/i.test(
      cell,
    )
  ) {
    return 'ok'
  }
  if (/^(?:注意|变慢|警告|warn|degraded|slow)/i.test(cell)) return 'warn'
  return null
}
const PLAIN_STATE = /^(?:正常|普通|已?完成|done|normal|ok|—|–|-)?$/i
const RECOVERS = /恢复|復旧|recovered|restored|back to normal|resolved/i

export function readMoments(card: ReplyCard): Moment[] {
  const moments = card.rows.map(([time = '', what = '', detail = '', state]): Moment => {
    const said = (state ?? detail).trim()
    const tone = toneOf(said)
    const says = tone !== null || PLAIN_STATE.test(said) ? '' : said
    return {
      time,
      what,
      detail: state === undefined ? says : [detail, says].filter(Boolean).join(' · '),
      tone,
      hurt: false,
    }
  })
  const bad = moments.find(({ tone }) => tone === 'bad')
  if (bad && !moments.some(({ tone }) => tone === 'ok')) {
    const over = moments.findLast(
      (moment) => moment.tone !== 'bad' && RECOVERS.test(moment.what + moment.detail),
    )
    if (over) over.tone = 'ok'
  }
  let hurt = false
  for (const moment of moments) {
    if (moment.tone === 'bad' || moment.tone === 'ok') hurt = moment.tone === 'bad'
    moment.hurt = hurt
  }
  return moments
}

/** Whether the rows run from one time to another, as a day's do. */
export const isAgenda = (card: ReplyCard): boolean =>
  card.rows.length > 0 &&
  card.rows.filter((row) => RANGE.test(row[0] ?? '')).length * 2 >= card.rows.length

export interface Slot {
  from: number
  to: number
  what: string
  detail: string
  state: string
  free: boolean
}

const FREE =
  /^(?:空档?|空闲|空着|休息|午休|缓冲|空き|休憩|free|break|buffer|gap|lunch break)(?:时间|time)?$/i
const FREE_STATE = /^(?:空档|空闲|空着|free)/i
const SETTLED = /^(?:固定|计划|已定|已确认|—|–|-|fixed|planned|confirmed|scheduled)$/i
const CLASHES = /冲突|撞|conflict|clash|overlap/i

function readSlots(card: ReplyCard): Slot[] {
  return card.rows.flatMap(([time = '', what = '', detail = '', state = '']) => {
    const range = RANGE.exec(time)
    const from = minutesOf(range?.[1] ?? time)
    if (Number.isNaN(from)) return []
    return [
      {
        from,
        to: Math.max(from, minutesOf(range?.[2] ?? time)),
        what,
        detail,
        state: state.trim(),
        free: FREE.test(what.trim()) || FREE_STATE.test(state.trim()),
      },
    ]
  })
}

/** What a timeline comes to: how long it was down or took, or how full the day is. */
export type TimelineTotal =
  { kind: 'agenda'; count: number; minutes: number } | { kind: 'down' | 'total'; minutes: number }

export function timelineTotal(card: ReplyCard): TimelineTotal | null {
  if (isAgenda(card)) {
    const slots = readSlots(card).filter(({ free }) => !free)
    const busy = slots.reduce((sum, { from, to }) => sum + Math.max(0, to - from), 0)
    return { kind: 'agenda', count: slots.length, minutes: busy }
  }
  const moments = readMoments(card)
  const bad = moments.findIndex(({ tone }) => tone === 'bad')
  const over = moments.findLast(({ tone }, i) => tone === 'ok' && i > bad)
  const lost = bad >= 0 && over ? minutesOf(over.time) - minutesOf(moments[bad]!.time) : 0
  if (lost > 0) return { kind: 'down', minutes: lost }
  const clocks = moments.every(({ time }) => /^\d{1,2}:\d{2}$/.test(time.trim()))
  const took = minutesOf(moments.at(-1)?.time) - minutesOf(moments[0]?.time)
  return clocks && took > 0 ? { kind: 'total', minutes: took } : null
}

/** A line of a day: a slot, one that is free, the room between two, or where the day is now. */
export type AgendaLine =
  | { kind: 'now'; at: number }
  | { kind: 'gap'; minutes: number }
  | { kind: 'free'; slot: Slot }
  | {
      kind: 'slot'
      slot: Slot
      when: 'now' | 'past' | undefined
      /** The minutes it still takes, while it is on. */
      left: number
      clash: boolean
      /** What its state says beyond that it is planned. */
      state: string
    }

export function agendaLines(card: ReplyCard): AgendaLine[] {
  const now = minutesOf(card.set.now)
  const lines: AgendaLine[] = []
  let end = Number.NaN
  let nowShown = Number.isNaN(now)
  const markNow = (before: number) => {
    if (nowShown || now >= before) return
    nowShown = true
    lines.push({ kind: 'now', at: now })
  }
  for (const slot of readSlots(card)) {
    if (slot.free) {
      markNow(slot.from)
      if (now < slot.to) nowShown = true
      lines.push({ kind: 'free', slot })
    } else {
      const gap = slot.from - end
      markNow(slot.from)
      if (gap >= 30) {
        lines.push({
          kind: 'gap',
          minutes: now > end && now < slot.from ? slot.from - now : gap,
        })
      }
      const on = now >= slot.from && now < slot.to
      if (on) nowShown = true
      lines.push({
        kind: 'slot',
        slot,
        when: on ? 'now' : now >= slot.to ? 'past' : undefined,
        left: slot.to - now,
        clash: slot.from < end || CLASHES.test(slot.state),
        state: SETTLED.test(slot.state) ? '' : slot.state,
      })
    }
    end = Number.isNaN(end) ? slot.to : Math.max(end, slot.to)
  }
  return lines
}
