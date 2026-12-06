import { useEffect, useMemo } from 'react'
import { RadioButtonIcon } from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import type { GitHubReference } from '@shared/git'
import type { SessionIssue } from '@shared/github-flow'
import { Glyph } from '@renderer/features/shell/glyph'
import { loadReference } from '@renderer/stores/git'
import { ReferenceHoverCard, ReferenceIcon } from './gh-reference'
import { useReferenceData } from './gh-reference-data'

function issueReference(issue: SessionIssue): GitHubReference {
  return {
    kind: 'issue',
    owner: issue.owner,
    repo: issue.repo,
    number: issue.number,
    url: issue.url,
  }
}

/** The issue a session was started for, as a chip in its top bar that opens it and shows its card. */
export function IssueBarChip({ issue }: { issue: SessionIssue }) {
  const { t } = useTranslation('git')
  const reference = useMemo(() => issueReference(issue), [issue])
  const { data } = useReferenceData(reference)
  useEffect(() => loadReference(reference), [reference])
  const chip = (
    <a
      href={issue.url}
      target="_blank"
      rel="noreferrer"
      aria-label={t('issues.linked', { number: issue.number })}
      className="ks-chip app-region-no-drag"
    >
      <ReferenceIcon kind="issue" data={data} size={13} className="text-current" />
      <span className="tabular">#{issue.number}</span>
    </a>
  )
  return <ReferenceHoverCard reference={reference} trigger={chip} />
}

/** A session's linked issue on its row: the issue's icon, and its card on hover. */
export function IssueBadge({ issue, onEnter }: { issue: SessionIssue; onEnter: () => void }) {
  const { t } = useTranslation('sidebar')
  const reference = useMemo(() => issueReference(issue), [issue])
  const { data } = useReferenceData(reference)
  const badge = (
    <span
      role="img"
      aria-label={t('row.issue', { number: issue.number })}
      onPointerEnter={onEnter}
      className="relative inline-flex h-5 shrink-0 items-center rounded-[5px] px-[3px] text-tertiary hover:bg-selected data-popup-open:bg-selected"
    >
      {data ? (
        <ReferenceIcon kind="issue" data={data} size={13} />
      ) : (
        <Glyph icon={RadioButtonIcon} size={13} />
      )}
    </span>
  )
  return <ReferenceHoverCard reference={reference} side="right" trigger={badge} />
}
