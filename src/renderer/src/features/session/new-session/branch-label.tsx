import { GitBranchIcon, GitCommitIcon } from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip'
import { Glyph } from '@renderer/features/shell/glyph'
import { cn } from '@renderer/lib/utils'
import { useGitStore } from '@renderer/stores/git'

/**
 * The branch the session starts on, shown and not chosen: the session's tray owns it once the
 * session runs. It gives way first when the tray runs short.
 */
export function BranchLabel({ projectPath }: { projectPath: string }) {
  const { t } = useTranslation('session')
  const head = useGitStore((s) => {
    const status = s.status[projectPath]
    return status?.repo ? status.head : null
  })
  if (!head) return null
  const name = head.branch ?? head.oid?.slice(0, 7)
  if (!name) return null
  return (
    <Tooltip>
      <TooltipTrigger
        render={<span className="ui-as-tray-link kettu-tray-link--branch" data-static="" />}
      >
        <Glyph icon={head.branch ? GitBranchIcon : GitCommitIcon} size={13} />
        <span className={cn('kettu-tray-link__text', !head.branch && 'font-mono')}>{name}</span>
      </TooltipTrigger>
      <TooltipContent>
        {name} · {head.branch ? t('newSession.branchHint') : t('newSession.commitHint')}
      </TooltipContent>
    </Tooltip>
  )
}
