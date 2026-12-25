import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
} from 'react'
import {
  BrowserIcon,
  Copy01Icon,
  Download01Icon,
  File01Icon,
  FolderOpenIcon,
  Link01Icon,
  LinkSquare02Icon,
  SidebarRightIcon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useTranslation } from 'react-i18next'
import type { IconGapProps } from '@shared/markdown-icon-link-gap'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@renderer/components/ui/context-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip'
import { SessionIdContext } from '@renderer/features/session/media/grants'
import { BrowserIcon as DefaultBrowserIcon } from '@renderer/features/session/markdown/web-link'
import { hostPath } from '@renderer/lib/host-paths'
import { fileManagerName, isMod, isWeb } from '@renderer/lib/platform'
import { openFile, revealFolder } from '@renderer/stores/files'
import { loadSiteIcons, useDefaultBrowser } from '@renderer/stores/site-icons'
import {
  canDownloadFromProject,
  downloadHostArchive,
  downloadHostFile,
  downloadProjectArchive,
  downloadProjectFile,
  transferHostIdOf,
} from '@renderer/stores/transfers'
import { isDetectedDirectory, type FilePreviewSource } from './file-hover-cache'
import {
  formatFileTarget,
  formatLineRange,
  normalizeLineRange,
  shouldReadAsText,
} from './file-hover-model'
import { FileHoverPreview } from './file-hover-preview'
import { fileLinkActions, fileLinkClickTarget } from './file-link-actions'
import { FileTypeIcon } from './file-type-icon'
import type { AgentFileRef, FileRef, OutsideFile } from './file-refs'
import { isHtmlFile, openHtmlInBrowser, previewHtml, useHtmlPreview } from './html-preview'
import { OpenInEditorMenu } from './open-in-editor-menu'
import {
  copyFilePathText,
  copyPaths,
  hostFilePath,
  isLocalProject,
  locateOutsideFile,
  openFileInDefaultApp,
  showFileInManager,
  type LocalFileAccessScope,
} from './operations'
import { nameOf } from './paths'
import { useLocalWslDistroForPath } from './wsl-local'

/** The path as this computer's file manager and editors take it: Windows wants backslashes. */
function nativePath(path: string): string {
  return /^[a-z]:\//i.test(path) ? path.replaceAll('/', '\\') : path
}

/** An HTML file's page, in a tab of the session's browser or in the default one. */
export interface PagePreview {
  inKettu: () => void
  inBrowser: () => void
}

interface FileMenuProps {
  projectPath: string
  /** The path as its host writes it. */
  absolute: string
  /** Relative to the project; null for a file outside it. */
  relative: string | null
  /** Opens it in the Files pane; without it the menu has no such item. */
  onOpen?: () => void
  gone?: boolean
  page?: PagePreview | null
  /** A folder, which no default app opens. */
  folder?: boolean
  /** Downloads it (a folder as a zip) from another computer; without it the menu has no such item. */
  onDownload?: (() => void) | null
  /** Optional host-verified root scope enforced when opening or revealing a local file. */
  localScope?: LocalFileAccessScope
}

/**
 * A file's menu, for its links and the lists of changed files: an HTML file's page, the Files pane,
 * the default app, the editor and the file manager, and its paths. The default app, the editor and
 * the file manager open files of this computer only, and not a file that is `gone`, as a deleted
 * one.
 */
export function FileLinkMenu({
  trigger,
  selectable = false,
  ...menu
}: FileMenuProps & {
  trigger: ReactElement
  /** The trigger's text selects with the text around it, as a chip in a reply's does. */
  selectable?: boolean
}) {
  return (
    <ContextMenu>
      <ContextMenuTrigger className={selectable ? 'select-auto' : undefined} render={trigger} />
      <FileMenuContent {...menu} />
    </ContextMenu>
  )
}

function FileMenuContent({
  projectPath,
  absolute,
  relative,
  onOpen,
  gone = false,
  page = null,
  folder = false,
  onDownload = null,
  localScope,
}: FileMenuProps) {
  const { t } = useTranslation('files')
  const local = isLocalProject(projectPath) && !gone
  return (
    <ContextMenuContent className="min-w-56">
      {page && <PageItems page={page} onOpen={onOpen} />}
      {!page && onOpen && (
        <ContextMenuItem onClick={onOpen}>
          <HugeiconsIcon icon={SidebarRightIcon} strokeWidth={1.9} aria-hidden />
          {t('link.openInPanel')}
        </ContextMenuItem>
      )}
      {local && !folder && (
        <ContextMenuItem onClick={() => openFileInDefaultApp(nativePath(absolute), localScope)}>
          <HugeiconsIcon icon={LinkSquare02Icon} strokeWidth={1.9} aria-hidden />
          {t('preview.openWithDefault')}
        </ContextMenuItem>
      )}
      {local && <OpenInEditorMenu path={nativePath(absolute)} />}
      {local && (
        <ContextMenuItem onClick={() => showFileInManager(nativePath(absolute), localScope)}>
          <HugeiconsIcon icon={FolderOpenIcon} strokeWidth={1.9} aria-hidden />
          {t('preview.showIn', { name: fileManagerName() })}
        </ContextMenuItem>
      )}
      {onDownload && (
        <ContextMenuItem onClick={onDownload}>
          <HugeiconsIcon icon={Download01Icon} strokeWidth={1.9} aria-hidden />
          {folder ? t('transfer.downloadZip') : t('transfer.download')}
        </ContextMenuItem>
      )}
      <ContextMenuSeparator />
      <ContextMenuItem
        onClick={() =>
          relative === null ? copyFilePathText(absolute) : copyPaths(projectPath, [relative], false)
        }
      >
        <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.9} aria-hidden />
        {t('tree.copyPath')}
      </ContextMenuItem>
      {relative !== null && (
        <ContextMenuItem onClick={() => copyPaths(projectPath, [relative], true)}>
          <HugeiconsIcon icon={Link01Icon} strokeWidth={1.9} aria-hidden />
          {t('tree.copyRelativePath')}
        </ContextMenuItem>
      )}
    </ContextMenuContent>
  )
}

/** The menu's first items for an HTML file: its page in either browser, or its source. */
function PageItems({ page, onOpen }: { page: PagePreview; onOpen?: () => void }) {
  const { t } = useTranslation('files')
  const browser = useDefaultBrowser()
  useEffect(loadSiteIcons, [])
  return (
    <>
      <ContextMenuItem onClick={page.inKettu}>
        <HugeiconsIcon icon={BrowserIcon} strokeWidth={1.9} aria-hidden />
        {t('htmlPreview.inKettu')}
      </ContextMenuItem>
      <ContextMenuItem onClick={page.inBrowser}>
        <DefaultBrowserIcon browser={browser} className="size-3.75" />
        {t('htmlPreview.inDefault')}
      </ContextMenuItem>
      {onOpen && (
        <ContextMenuItem onClick={onOpen}>
          <HugeiconsIcon icon={File01Icon} strokeWidth={1.9} aria-hidden />
          {t('htmlPreview.openFile')}
        </ContextMenuItem>
      )}
      <ContextMenuSeparator />
    </>
  )
}

/**
 * The chip both kinds of file reference draw, like the thread's links: the file's icon and name
 * over one line, with an interactive scrollable hover preview on hover-capable desktops. A plain
 * click opens it in Kettu's Files pane, and a Mod-click (Cmd on macOS, Ctrl elsewhere) opens a
 * local file with the system's default app. Its menu is the file's (`FileLinkMenu`'s items).
 */
function FileChip({
  path,
  line,
  endLine = null,
  folder = false,
  label: customLabel,
  previewSource,
  onOpen,
  onOpenEntry = null,
  onDetectedFolder,
  'data-icon-gap-start': iconGapStart,
  'data-icon-gap-end': iconGapEnd,
  ...menu
}: Omit<FileMenuProps, 'onOpen' | 'gone'> & {
  path: string
  line: number | null
  endLine?: number | null
  /** Drawn and handled as a folder: its icon, its listing on hover, the Files tree to reveal it. */
  folder?: boolean
  /** Optional custom display text from a Markdown link; falls back to filename and line suffix. */
  label?: ReactNode
  previewSource: FilePreviewSource
  onOpen: (() => void) | null
  onOpenEntry?: ((path: string, folder: boolean) => void) | null
  onDetectedFolder?: () => void
} & IconGapProps) {
  const { t } = useTranslation('files')
  const [menuOpen, setMenuOpen] = useState(false)
  const [hoverOpen, setHoverOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  // A wrapped inline reference has a box per line; anchor the preview to the first line.
  const firstLine = useMemo(
    () => ({
      getBoundingClientRect: () =>
        triggerRef.current?.getClientRects()[0] ??
        triggerRef.current?.getBoundingClientRect() ??
        new DOMRect(),
      get contextElement() {
        return triggerRef.current ?? undefined
      },
    }),
    [],
  )
  const range = folder ? null : normalizeLineRange(line, endLine)
  const lineLabel = formatLineRange(range)
  const target = formatFileTarget(path, range)
  const wslDistro = useLocalWslDistroForPath(menu.projectPath)
  const { localFile } = fileLinkActions({
    projectPath: menu.projectPath,
    hostFile: menu.absolute,
    web: isWeb,
    wslDistro,
  })
  const handleMenuOpenChange = (next: boolean) => {
    setMenuOpen(next)
    if (next) setHoverOpen(false)
  }
  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    setHoverOpen(false)
    if (fileLinkClickTarget({ localFile, mod: isMod(event) }) === 'default-app') {
      event.preventDefault()
      // A folder has no default app: Mod+click shows it in the file manager instead.
      if (folder) showFileInManager(nativePath(localFile!), menu.localScope)
      else openFileInDefaultApp(nativePath(localFile!), menu.localScope)
      return
    }
    if (onOpen) onOpen()
    else if (folder && localFile) showFileInManager(nativePath(localFile), menu.localScope)
  }
  const trigger = (
    <ContextMenuTrigger
      className="select-auto"
      render={
        <button
          ref={triggerRef}
          type="button"
          data-file-ref=""
          data-folder-ref={folder ? '' : undefined}
          data-icon-gap-start={!menu.page ? iconGapStart : undefined}
          data-icon-gap-end={!menu.page ? iconGapEnd : undefined}
          title={hoverOpen || menuOpen ? undefined : target}
          aria-label={t('link.open', { target })}
          onClick={handleClick}
        />
      }
    />
  )
  return (
    <WithPagePreview
      page={menu.page ?? null}
      iconGapStart={iconGapStart}
      iconGapEnd={iconGapEnd}
      chip={
        <ContextMenu open={menuOpen} onOpenChange={handleMenuOpenChange}>
          <FileHoverPreview
            source={previewSource}
            path={path}
            range={range}
            kind={folder ? 'folder' : 'file'}
            onOpen={onOpen}
            onOpenEntry={onOpenEntry}
            onDetectedFolder={onDetectedFolder}
            open={hoverOpen}
            onOpenChange={setHoverOpen}
            suppressed={menuOpen}
            anchor={firstLine}
            trigger={trigger}
          >
            <LinkBody path={path} folder={folder} lineLabel={lineLabel} customLabel={customLabel} />
          </FileHoverPreview>
          <FileMenuContent {...menu} folder={folder} onOpen={onOpen ?? undefined} />
        </ContextMenu>
      }
    />
  )
}

function LinkBody({
  path,
  folder,
  lineLabel,
  customLabel,
}: {
  path: string
  folder: boolean
  lineLabel: string | null
  customLabel?: ReactNode
}) {
  // A button lays out as an inline block, so the line is drawn by an inline span inside it, at
  // the same depth as a link's.
  return (
    <span data-kettu-slot="link" className="thread-link">
      <FileTypeIcon
        path={path}
        folder={folder}
        className="relative -top-[1.5px] mr-1.5 inline-block size-4 align-middle"
      />
      {customLabel !== undefined ? (
        customLabel
      ) : (
        <>
          {nameOf(path)}
          {lineLabel && <span className="text-tertiary">:{lineLabel}</span>}
        </>
      )}
    </span>
  )
}

/**
 * An HTML file's chip with a small Preview button over the text after it while it is hovered or
 * focused, so the line never moves.
 */
function WithPagePreview({
  chip,
  page,
  iconGapStart,
  iconGapEnd,
}: {
  chip: ReactElement
  page: PagePreview | null
  iconGapStart?: IconGapProps['data-icon-gap-start']
  iconGapEnd?: IconGapProps['data-icon-gap-end']
}) {
  const { t } = useTranslation('files')
  if (!page) return chip
  return (
    <span className="ks-ref-page" data-icon-gap-start={iconGapStart} data-icon-gap-end={iconGapEnd}>
      {chip}
      <span className="ks-ref-page__dock">
        <Tooltip>
          <TooltipTrigger
            delay={500}
            render={
              <button
                type="button"
                className="ks-page-btn focus-ring"
                aria-label={t('htmlPreview.inKettu')}
                onClick={page.inKettu}
              />
            }
          >
            <HugeiconsIcon icon={BrowserIcon} size={13} strokeWidth={1.9} aria-hidden />
            {t('htmlPreview.preview')}
          </TooltipTrigger>
          <TooltipContent>{t('htmlPreview.inKettu')}</TooltipContent>
        </Tooltip>
      </span>
    </span>
  )
}

/**
 * A file reference in a reply, drawn like the thread's links: the file's icon and name over one
 * line, with a scrollable preview on hover on desktop. It opens the file in the Files pane at its
 * line; its menu also opens it in the default app, the editor or the file manager and copies its
 * path, and an HTML file's page can be previewed from it too.
 */
export function FileLink({
  file,
  label,
  'data-icon-gap-start': iconGapStart,
  'data-icon-gap-end': iconGapEnd,
}: { file: FileRef & { projectPath: string }; label?: ReactNode } & IconGapProps) {
  const sessionId = useContext(SessionIdContext)
  const fileRoot = file.root ?? file.projectPath
  const htmlPreviewAllowed = useHtmlPreview(sessionId, fileRoot)
  const targetKey = `${fileRoot}\0${file.path}`
  const [detectedFolderKey, setDetectedFolderKey] = useState<string | null>(null)
  const range = normalizeLineRange(file.line, file.endLine)
  const grantSessionId = file.granted && sessionId ? sessionId : undefined
  const previewSource = useMemo<FilePreviewSource>(
    () => ({
      kind: 'project',
      projectPath: fileRoot,
      path: file.path,
      ...(!file.folder && shouldReadAsText(file.path, range) && { asText: true }),
      ...(grantSessionId && { sessionId: grantSessionId }),
    }),
    [fileRoot, file.path, file.folder, range, grantSessionId],
  )
  const localScope = useMemo<LocalFileAccessScope>(
    () => ({
      projectPath: fileRoot,
      relativePath: file.path,
      ...(grantSessionId && { sessionId: grantSessionId }),
    }),
    [fileRoot, file.path, grantSessionId],
  )
  const isFolder =
    file.folder === true || detectedFolderKey === targetKey || isDetectedDirectory(previewSource)
  const previewable = !isFolder && !file.root && htmlPreviewAllowed && isHtmlFile(file.path)
  const rootOption = file.root ? { root: file.root } : undefined
  const folderOptions = {
    ...rootOption,
    ...(grantSessionId && { sessionId: grantSessionId }),
  }
  const openOptions = {
    preview: true,
    ...folderOptions,
    ...(file.granted && { granted: true }),
  }
  return (
    <FileChip
      path={file.path}
      line={file.line}
      endLine={file.endLine ?? null}
      folder={isFolder}
      label={label}
      projectPath={fileRoot}
      absolute={hostFilePath(fileRoot, file.path)}
      relative={file.path}
      localScope={localScope}
      previewSource={previewSource}
      onOpen={
        isFolder
          ? () => revealFolder(file.projectPath, file.path, folderOptions)
          : () => openFile(file.projectPath, file.path, file.line, openOptions)
      }
      onOpenEntry={(entryPath, entryFolder) => {
        if (entryFolder) revealFolder(file.projectPath, entryPath, folderOptions)
        else openFile(file.projectPath, entryPath, null, openOptions)
      }}
      onDetectedFolder={() => setDetectedFolderKey(targetKey)}
      onDownload={
        canDownloadFromProject(fileRoot)
          ? isFolder
            ? () => void downloadProjectArchive(fileRoot, [file.path])
            : () => void downloadProjectFile(fileRoot, file.path)
          : null
      }
      page={
        previewable && sessionId
          ? {
              inKettu: () => void previewHtml(sessionId, file.path),
              inBrowser: () => void openHtmlInBrowser(sessionId, file.path),
            }
          : null
      }
      data-icon-gap-start={iconGapStart}
      data-icon-gap-end={iconGapEnd}
    />
  )
}

/** A link to a file or folder of the session agent's own folder, drawn the same; files open read-only. */
export function AgentFileLink({
  file,
  label,
  'data-icon-gap-start': iconGapStart,
  'data-icon-gap-end': iconGapEnd,
}: { file: AgentFileRef; label?: ReactNode } & IconGapProps) {
  const targetKey = `${file.sessionId}\0${file.path}`
  const [detectedFolderKey, setDetectedFolderKey] = useState<string | null>(null)
  const previewSource = useMemo<FilePreviewSource>(
    () => ({ kind: 'agent', sessionId: file.sessionId, path: file.path }),
    [file.sessionId, file.path],
  )
  const isFolder =
    file.folder === true || detectedFolderKey === targetKey || isDetectedDirectory(previewSource)
  return (
    <FileChip
      path={file.path}
      line={file.line}
      endLine={file.endLine ?? null}
      folder={isFolder}
      label={label}
      projectPath={file.projectPath}
      absolute={hostPath(file.path)}
      relative={null}
      previewSource={previewSource}
      onOpen={
        isFolder
          ? null
          : () =>
              openFile(file.projectPath, file.path, file.line, {
                preview: true,
                agent: { sessionId: file.sessionId, agentId: file.agentId },
              })
      }
      onDetectedFolder={() => setDetectedFolderKey(targetKey)}
      onDownload={(() => {
        if (!canDownloadFromProject(file.projectPath)) return null
        const hostId = transferHostIdOf(file.projectPath)
        if (!hostId) return null
        return isFolder
          ? () => void downloadHostArchive(hostId, [file.path])
          : () => void downloadHostFile(hostId, file.path)
      })()}
      data-icon-gap-start={iconGapStart}
      data-icon-gap-end={iconGapEnd}
    />
  )
}

/**
 * A file or folder outside the session's folders. It has no preview and never opens: a click, with
 * or without a modifier, selects it in the file manager, or copies its path when it is on another
 * computer.
 */
export function OutsideFileLink({
  file,
  label,
  'data-icon-gap-start': iconGapStart,
  'data-icon-gap-end': iconGapEnd,
}: { file: OutsideFile; label?: ReactNode } & IconGapProps) {
  const { t } = useTranslation('files')
  const { path, folder, remote } = file
  const range = normalizeLineRange(file.line, file.endLine)
  const lineLabel = formatLineRange(range)
  const showIn = t('preview.showIn', { name: fileManagerName() })
  const copy = () => copyFilePathText(path)
  const locate = () => locateOutsideFile(path)
  return (
    <ContextMenu>
      <ContextMenuTrigger
        className="select-auto"
        render={
          <button
            type="button"
            data-file-ref=""
            data-folder-ref={folder ? '' : undefined}
            data-icon-gap-start={iconGapStart}
            data-icon-gap-end={iconGapEnd}
            title={`${formatFileTarget(path, range)}\n${t('link.outside')}`}
            aria-label={`${remote ? t('tree.copyPath') : showIn}: ${path} (${t('link.outside')})`}
            onClick={remote ? copy : locate}
          />
        }
      >
        <span data-kettu-slot="link" className="thread-link">
          <FileTypeIcon
            path={path}
            folder={folder}
            className="relative -top-[1.5px] mr-1.5 inline-block size-4 align-middle"
          />
          {label ?? (
            <>
              {nameOf(path)}
              {lineLabel && <span className="text-tertiary">:{lineLabel}</span>}
            </>
          )}
        </span>
      </ContextMenuTrigger>
      <ContextMenuContent className="min-w-56">
        <ContextMenuGroup>
          <ContextMenuLabel>{t('link.outside')}</ContextMenuLabel>
          {!remote && (
            <ContextMenuItem onClick={locate}>
              <HugeiconsIcon icon={FolderOpenIcon} strokeWidth={1.9} aria-hidden />
              {showIn}
            </ContextMenuItem>
          )}
          <ContextMenuItem onClick={copy}>
            <HugeiconsIcon icon={Link01Icon} strokeWidth={1.9} aria-hidden />
            {t('tree.copyPath')}
          </ContextMenuItem>
        </ContextMenuGroup>
      </ContextMenuContent>
    </ContextMenu>
  )
}
