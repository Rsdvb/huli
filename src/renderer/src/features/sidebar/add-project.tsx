import { CloudDownloadIcon, FolderAddIcon, FolderOpenIcon } from '@hugeicons/core-free-icons'
import type { IconSvgElement } from '@hugeicons/react'
import { useTranslation } from 'react-i18next'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@renderer/components/ui/dropdown-menu'
import { openNewProject } from '@renderer/features/new-project/store'
import { Glyph, MenuGlyph } from '@renderer/features/shell/glyph'
import { useOpenProject } from './use-open-project'

/**
 * Add project at the end of a group's title, a menu of three: Open folder, and (Huli) Clone from
 * Git and New empty project, which make a project on the host. The project opens in a new session.
 */
export function AddProjectButton({ hostId = null }: { hostId?: string | null }) {
  const { t } = useTranslation('sidebar')
  const { open, dialog } = useOpenProject(hostId)
  const label = t('newProject.menu.label')
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              tabIndex={-1}
              aria-label={label}
              title={label}
              className="ui-as-chat-row__tool kettu-add-project"
            />
          }
        >
          <Glyph icon={FolderAddIcon} size={15} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <Item icon={FolderOpenIcon} label={t('newProject.menu.open')} onClick={open} />
          <Item
            icon={CloudDownloadIcon}
            label={t('newProject.menu.clone')}
            onClick={() => openNewProject({ kind: 'clone', hostId })}
          />
          <Item
            icon={FolderAddIcon}
            label={t('newProject.menu.empty')}
            onClick={() => openNewProject({ kind: 'empty', hostId })}
          />
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog}
    </>
  )
}

function Item({
  icon,
  label,
  onClick,
}: {
  icon: IconSvgElement
  label: string
  onClick: () => void
}) {
  return (
    <DropdownMenuItem onClick={onClick}>
      <MenuGlyph icon={icon} />
      {label}
    </DropdownMenuItem>
  )
}
