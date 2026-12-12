import { useState } from 'react'
import {
  Add01Icon,
  CloudDownloadIcon,
  FolderAddIcon,
  FolderOpenIcon,
} from '@hugeicons/core-free-icons'
import type { IconSvgElement } from '@hugeicons/react'
import { useTranslation } from 'react-i18next'
import { newSession, openProjectDialog } from '@renderer/app/actions'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@renderer/components/ui/dropdown-menu'
import { openNewProject } from '@renderer/features/new-project/store'
import { HostFolderDialog } from '@renderer/features/session/new-session/host-folder-dialog'
import { Glyph, MenuGlyph } from '@renderer/features/shell/glyph'

/**
 * Add project at the end of a group's title, a menu of three. Open folder: this computer's asks
 * for a folder in the system's dialog, as the menu does; another host's browses that host's
 * folders. Huli: Clone from Git and New empty project make a project on the host. The project
 * opens in a new session either way.
 */
export function AddProjectButton({
  hostId = null,
  variant = 'default',
}: {
  hostId?: string | null
  /** `'default'` renders the folder-add icon in single-host view; `'nested'` renders a `+` icon
   *  matching the nested Bots subsection; `'inline'` renders a compact `+ Open` text trigger for
   *  an empty multi-host Projects subsection. */
  variant?: 'default' | 'nested' | 'inline'
}) {
  const { t } = useTranslation('sidebar')
  // Null until the host's folders are first asked for, so the dialog mounts only then.
  const [browsing, setBrowsing] = useState<boolean | null>(null)
  const label = t('newProject.menu.label')
  const openPicker = () => (hostId === null ? void openProjectDialog() : setBrowsing(true))
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            variant === 'inline' ? (
              <button
                type="button"
                tabIndex={-1}
                aria-label={label}
                title={label}
                className="kettu-host-sub__new"
              />
            ) : (
              <button
                type="button"
                tabIndex={-1}
                aria-label={label}
                title={label}
                className={
                  variant === 'nested'
                    ? 'ui-as-chat-row__tool kettu-host-sub__add'
                    : 'ui-as-chat-row__tool kettu-add-project'
                }
              />
            )
          }
        >
          {variant === 'inline' ? (
            <>
              <Glyph icon={Add01Icon} size={11.5} />
              <span>{t('nav.openShort')}</span>
            </>
          ) : (
            <Glyph
              icon={variant === 'nested' ? Add01Icon : FolderAddIcon}
              size={variant === 'nested' ? 13.5 : 15}
            />
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <Item icon={FolderOpenIcon} label={t('newProject.menu.open')} onClick={openPicker} />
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
      {hostId !== null && browsing !== null && (
        <HostFolders hostId={hostId} open={browsing} onOpenChange={setBrowsing} />
      )}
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

/** Another host's folders, to open one of them as a project in a new session. */
function HostFolders({
  hostId,
  open,
  onOpenChange,
}: {
  hostId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <HostFolderDialog
      hostId={hostId}
      open={open}
      onOpenChange={onOpenChange}
      onOpened={(path) => {
        onOpenChange(false)
        newSession(path)
      }}
      onNoProject={() => {
        onOpenChange(false)
        newSession(null, true, hostId)
      }}
    />
  )
}
