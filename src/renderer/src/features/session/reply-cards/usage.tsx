import type { ReplyCard } from '@shared/reply-cards'
import { readMeters } from '@shared/reply-cards/read-figures'
import { CardText, WaitRows } from './parts'

/** How much of each limit is gone; only what is nearly full has a color of its own. */
export function Usage({ card }: { card: ReplyCard }) {
  return (
    <div className="rc-usage">
      {readMeters(card).map(({ name, used, limit, percent, level, note }, i) => (
        <div key={i} className="rc-meter" data-state={level}>
          <span className="rc-name">
            <CardText>{name}</CardText>
          </span>
          <span className="rc-meter-value">
            {limit && (
              <>
                <b>{used}</b>
                {' / '}
                {limit}
              </>
            )}
          </span>
          <span className="rc-meter-percent">
            {Number.isFinite(percent) ? `${Math.round(percent)}%` : '—'}
          </span>
          <span className="rc-meter-track">
            <i style={{ width: `${Math.max(0, Math.min(100, percent || 0)).toFixed(1)}%` }} />
          </span>
          {note && (
            <span className="rc-detail">
              <CardText>{note}</CardText>
            </span>
          )}
        </div>
      ))}
      {!card.done && <WaitRows count={Math.max(0, 3 - card.rows.length)} height={36} />}
    </div>
  )
}
