import {
  CheckmarkCircle02Icon,
  FigmaIcon,
  GitCommitIcon,
  GithubIcon,
  GitMergeIcon,
  GitPullRequestClosedIcon,
  GitPullRequestDraftIcon,
  GitPullRequestIcon,
  Notion01Icon,
  PackageAddIcon,
  RecordIcon,
} from '@hugeicons/core-free-icons'
import type { IconSvgElement } from '@hugeicons/react'
import { useTranslation } from 'react-i18next'
import { plainCell, type ReplyCard } from '@shared/reply-cards'
import {
  readLinks,
  type LinkKind,
  type LinkState,
  type LinkTarget,
} from '@shared/reply-cards/read-links'
import { GlideList } from '@renderer/components/glide-list'
import { useProjectRepository } from '@renderer/features/git/gh-reference-data'
import { ConfirmedLink } from '../link-confirm'
import { InsideLink } from '../markdown/live'
import { useCard } from './card-context'
import { CardText, Icon, More, WaitRows } from './parts'

const ICONS: Record<Exclude<LinkKind, 'web'>, IconSvgElement> = {
  pull: GitPullRequestIcon,
  issue: RecordIcon,
  commit: GitCommitIcon,
  release: PackageAddIcon,
  repo: GithubIcon,
  notion: Notion01Icon,
  figma: FigmaIcon,
}
const PULL_ICONS: Partial<Record<LinkState, IconSvgElement>> = {
  merged: GitMergeIcon,
  draft: GitPullRequestDraftIcon,
  closed: GitPullRequestClosedIcon,
}

function Face({
  target,
  state,
  name,
}: {
  target: LinkTarget | null
  state?: LinkState
  name: string
}) {
  const kind = target?.kind ?? 'web'
  const icon =
    kind === 'web'
      ? null
      : kind === 'pull' && state && PULL_ICONS[state]
        ? PULL_ICONS[state]
        : kind === 'issue' && state === 'merged'
          ? CheckmarkCircle02Icon
          : ICONS[kind]
  const letter = [...(target?.place || name).trim()][0]?.toUpperCase()
  return (
    <span className="rc-link-face" data-state={state}>
      {icon ? <Icon icon={icon} /> : <b>{letter}</b>}
    </span>
  )
}

const FIRST = 6

/** Pull requests, issues, pages and sources, each with where it is and what it is good for. */
export function Links({ card }: { card: ReplyCard }) {
  const { t } = useTranslation('session')
  const { memory, remember, width, measure } = useCard()
  const repo = useProjectRepository()
  const { done } = card
  const rows = readLinks(card, repo)
  const asideCap = Math.max(72, Math.min(140, Math.floor(width * 0.28)))
  const folds = done && rows.length > FIRST + 1
  const shown = folds && !memory.all ? rows.slice(0, FIRST) : rows
  return (
    <>
      <GlideList rows=".rc-row" className="rc-links">
        {shown.map((row, i) => {
          const { name, target, said, state } = row
          const longSaid = said !== '' && measure(plainCell(said), 12.5) > asideCap
          const detail = [row.detail, ...(longSaid ? [said] : [])].filter(Boolean).join(' · ')
          const aside = longSaid ? '' : said
          return (
            <div key={i} className="rc-row rc-link">
              <Face target={target} state={state} name={name} />
              <span className="rc-lines">
                <span className="rc-name">
                  {target?.url ? (
                    <ConfirmedLink url={target.url} preserveText preview={false}>
                      <InsideLink value>
                        <CardText>{name}</CardText>
                      </InsideLink>
                    </ConfirmedLink>
                  ) : (
                    <span>
                      <CardText>{name}</CardText>
                    </span>
                  )}
                </span>
                {(target?.place || detail) && (
                  <span className="rc-detail">
                    {target && <span className="rc-place">{target.place}</span>}
                    {detail && (
                      <span>
                        <InsideLink value>
                          <CardText>{detail}</CardText>
                        </InsideLink>
                      </span>
                    )}
                  </span>
                )}
              </span>
              {aside && <span className="rc-aside">{aside}</span>}
            </div>
          )
        })}
        {!done && <WaitRows count={Math.max(0, 3 - rows.length)} height={30} />}
      </GlideList>
      {folds && (
        <More
          open={memory.all === true}
          more={t('cards.moreItems', { count: rows.length - FIRST })}
          onToggle={() => remember({ all: !memory.all })}
        />
      )}
    </>
  )
}
