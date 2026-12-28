// Huli: What an archive holds, in place of "Binary file": its files with their sizes. Nothing in it
// is unpacked or opened.

import { useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ArchiveListing } from '@shared/archive-listing'
import { bytes } from '@renderer/lib/format'
import { FileTypeIcon } from './file-type-icon'
import { folderOf, nameOf } from './paths'

export function ArchiveFiles({
  archive,
  size,
  children,
}: {
  archive: ArchiveListing
  /** Of the archive itself. */
  size: number
  /** Its next steps, buttons. */
  children?: ReactNode
}) {
  const { t, i18n } = useTranslation('files')
  const files = useMemo(() => {
    const collator = new Intl.Collator(i18n.language, { numeric: true })
    return [...archive.files].sort((a, b) => collator.compare(a.path, b.path))
  }, [archive, i18n.language])
  const more = archive.count - files.length
  return (
    <div className="absolute inset-0 flex flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-subtle px-4 py-2.5">
        <div className="min-w-0 flex-1">
          <div className="text-ui font-medium text-primary">
            {t('preview.archiveTitle', { count: archive.count })}
          </div>
          <div className="text-hint text-tertiary tabular">
            {t('preview.archiveSizes', { size: bytes(size), unpacked: bytes(archive.unpacked) })}
          </div>
        </div>
        {children}
      </div>
      <ul
        tabIndex={0}
        aria-label={t('preview.archiveTitle', { count: archive.count })}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-1.5 outline-none focus-visible:focus-ring"
      >
        {files.map((file, index) => (
          <li
            key={index}
            title={file.path}
            className="flex h-7 items-center gap-2 px-4 text-small [contain-intrinsic-size:auto_1.75rem] [content-visibility:auto]"
          >
            <FileTypeIcon path={file.path} className="size-4 shrink-0" />
            <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
              <span className="max-w-full shrink-0 truncate text-primary" dir="auto">
                {nameOf(file.path)}
              </span>
              <span className="min-w-0 truncate text-caption text-tertiary">
                {folderOf(file.path)}
              </span>
            </span>
            <span className="shrink-0 text-caption text-tertiary tabular">{bytes(file.size)}</span>
          </li>
        ))}
        {more > 0 && (
          <li className="px-4 py-2 text-hint text-tertiary">
            {t('preview.archiveMore', { count: more })}
          </li>
        )}
      </ul>
    </div>
  )
}
