import { FileExportIcon } from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import type { SessionSummary } from '@shared/agent-host'
import {
  DropdownMenuSub,
  DropdownMenuItem,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuSeparator,
} from '@renderer/components/ui/dropdown-menu'
import { MenuGlyph } from '@renderer/features/shell/glyph'
import { ExportFormats } from '@renderer/features/slots/menu-slot'
import { hostOfSession } from '@renderer/stores/sessions'
import { exportedConversation } from '../export-conversation'
import { askExport, exportAs } from './export'

export function SessionExportMenu({ summary }: { summary: SessionSummary }) {
  const { t } = useTranslation('session')
  const hostId = hostOfSession(summary)
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <MenuGlyph icon={FileExportIcon} />
        {t('export.menu')}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent>
        <DropdownMenuItem onClick={() => exportAs(summary, 'html')}>
          {t('export.asHtml')}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => exportAs(summary, 'md')}>
          {t('export.asMarkdown')}
        </DropdownMenuItem>
        <ExportFormats hostId={hostId} exported={() => exportedConversation(summary)} />
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => askExport(summary)}>{t('export.more')}</DropdownMenuItem>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}
