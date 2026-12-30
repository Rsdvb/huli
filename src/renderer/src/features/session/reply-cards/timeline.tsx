import type { CSSProperties, ReactNode } from 'react'
import { Alert02Icon } from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import type { ReplyCard } from '@shared/reply-cards'
import {
  agendaLines,
  clockOf,
  isAgenda,
  readMoments,
  timelineTotal,
} from '@shared/reply-cards/read-times'
import { useCard } from './card-context'
import { px } from './measure'
import { CardText, Icon, WaitRows } from './parts'

function useSpan(): (minutes: number) => string {
  const { t } = useTranslation('session')
  return (minutes) => {
    const [hours, rest] = [Math.floor(minutes / 60), Math.round(minutes % 60)]
    return hours === 0
      ? t('cards.time.minutes', { count: rest })
      : rest === 0
        ? t('cards.time.hours', { count: hours })
        : t('cards.time.both', { hours, minutes: rest })
  }
}

/** What stands beside the title: how long it was down or took, or how full the day is. */
export function TimelineTotal({ card }: { card: ReplyCard }) {
  const { t } = useTranslation('session')
  const span = useSpan()
  const total = timelineTotal(card)
  if (total === null) return null
  if (total.kind === 'agenda') {
    return t('cards.time.agenda', { count: total.count, span: span(total.minutes) })
  }
  return t(total.kind === 'down' ? 'cards.time.down' : 'cards.time.total', {
    span: span(total.minutes),
  })
}

/** What happened when, or, for rows from one time to another, a day with its gaps and clashes. */
export function Timeline({ card }: { card: ReplyCard }) {
  const { width, measure } = useCard()
  if (isAgenda(card)) return <Agenda card={card} />
  const moments = readMoments(card)
  const timeCap = Math.max(60, Math.min(140, Math.floor(width * 0.34)))
  const times = Math.min(
    timeCap,
    Math.ceil(Math.max(34, ...moments.map(({ time }) => measure(time, 12.5)))) + 2,
  )
  return (
    <ol className="rc-timeline" style={{ '--rc-name': px(times) } as CSSProperties}>
      {moments.map((moment, i) => {
        return (
          <li key={i} data-tone={moment.tone ?? undefined} data-hurt={moment.hurt || undefined}>
            <time>{moment.time}</time>
            <i aria-hidden />
            <div>
              <span className="rc-name">
                <CardText>{moment.what}</CardText>
              </span>
              {moment.detail && (
                <p>
                  <CardText>{moment.detail}</CardText>
                </p>
              )}
            </div>
          </li>
        )
      })}
      {!card.done &&
        Array.from({ length: Math.max(0, 3 - moments.length) }, (_, i) => (
          <li key={`wait-${i}`}>
            <time />
            <i aria-hidden />
            <WaitRows count={1} height={22} />
          </li>
        ))}
    </ol>
  )
}

function Agenda({ card }: { card: ReplyCard }) {
  const { t } = useTranslation('session')
  const span = useSpan()
  const lines = agendaLines(card)
  const slots = lines.filter(({ kind }) => kind === 'slot' || kind === 'free').length
  return (
    <ol className="rc-agenda">
      {lines.map((line, i): ReactNode => {
        if (line.kind === 'now') {
          return (
            <li key={i} className="rc-now">
              <time>{clockOf(line.at)}</time>
              <i aria-hidden />
            </li>
          )
        }
        if (line.kind === 'gap') {
          return (
            <li key={i} className="rc-free">
              <time />
              <span>{t('cards.time.free', { span: span(line.minutes) })}</span>
            </li>
          )
        }
        const { slot } = line
        if (line.kind === 'free') {
          return (
            <li key={i} className="rc-free" data-said="">
              <time>{clockOf(slot.from)}</time>
              <span>
                {t('cards.time.free', { span: span(slot.to - slot.from) })}
                {slot.detail && (
                  <>
                    {' · '}
                    <CardText>{slot.detail}</CardText>
                  </>
                )}
              </span>
            </li>
          )
        }
        // A longer slot is taller, within reason.
        const height = Math.round(Math.min(92, 40 + Math.max(0, slot.to - slot.from - 30) * 0.32))
        return (
          <li key={i} data-when={line.when}>
            <time>
              {clockOf(slot.from)}
              {slot.to > slot.from && <small>{clockOf(slot.to)}</small>}
            </time>
            <div
              className="rc-slot"
              style={{ minHeight: px(slot.detail ? Math.max(48, height) : height) }}
            >
              <span className="rc-name">
                <CardText>{slot.what}</CardText>
              </span>
              {slot.detail && (
                <p>
                  <CardText>{slot.detail}</CardText>
                </p>
              )}
              {line.when === 'now' ? (
                <em>
                  <span>{t('cards.time.left', { span: span(line.left) })}</span>
                </em>
              ) : line.clash ? (
                <em data-tone="warn">
                  <Icon icon={Alert02Icon} size={13} />
                  <span>{t('cards.time.clash')}</span>
                </em>
              ) : line.state ? (
                <em>
                  <span>{line.state}</span>
                </em>
              ) : null}
            </div>
          </li>
        )
      })}
      {!card.done &&
        Array.from({ length: Math.max(0, 3 - slots) }, (_, i) => (
          <li key={`wait-${i}`}>
            <time />
            <WaitRows count={1} height={48} />
          </li>
        ))}
    </ol>
  )
}
