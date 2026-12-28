// How the text of a reply looks, shared by the parts that draw it (components/Markdown*.tsx), and
// where its links lead.

import type { TextStyle } from 'react-native'
import { parseArtifactLink } from '@shared/artifact-links'
import { parseThreadRefLink } from '@shared/thread-refs'
import { openArtifact } from '../../artifacts'
import { openSession } from '../../openSession'
import { openUrl } from '../../system/openUrl'
import { showNotice } from '../NoticeBar'
import { anchorSlug, findHeading, type AnchorTarget } from './anchors'
import type { Chip, MentionTarget } from './chips'
import { fileRefOf, knownFileRef, openFile, type FileRefsContext } from './fileRefs'
import type { SessionTokens } from './palette'

export type MarkdownSize = 'body' | 'compact'

/** How a sent prompt's mentions resolve, and what a chip opens. */
export interface MarkdownChips {
  resolve(token: string): MentionTarget | null
  onOpen(chip: Chip): void
}

/** How a text of replies is drawn, handed down to each of its blocks and runs. */
export interface Look {
  t: SessionTokens
  color: string
  size: MarkdownSize
  body: TextStyle
  /** The system's text size, and how wide a line of the screen may be, for what is drawn to fit. */
  scale: number
  width: number
  /** Where a picture's target lies, for a paragraph that is one picture; null shows its label. */
  image?: (href: string) => string | null
  /** Opens a link; links open as the session's file refs say, or in the browser, without one. */
  link?: (href: string) => void
  refs: FileRefsContext | null
  chips: MarkdownChips | null
  /** The text whose headings a `#anchor` link goes to. */
  scope: string
  /** Brings a heading into view; null where the screen cannot. */
  reveal: ((target: AnchorTarget) => void) | null
  /** Goes to a heading the screen has not drawn yet; whether the text has it. */
  seek: ((slug: string) => boolean) | null
  /** A paragraph's lines run together, as a file's do, rather than break where they were typed. */
  flow: boolean
}

export const SIZES: Record<MarkdownSize, { fontSize: number; lineHeight: number; gap: number }> = {
  body: { fontSize: 16, lineHeight: 24, gap: 12 },
  compact: { fontSize: 15, lineHeight: 22, gap: 8 },
}
/** Room between a list's items. */
export const ITEM_GAP: Record<MarkdownSize, number> = { body: 8, compact: 5 }

/**
 * The room above a part of a long reply (splitReply), as the whole reply left it there: between
 * two blocks, or between two items of a list cut there.
 */
export function partGap(joint: 'block' | 'item', size: MarkdownSize = 'body'): number {
  return joint === 'item' ? ITEM_GAP[size] : SIZES[size].gap
}

const SCHEME = /^[a-z][a-z\d+.-]*:/i

/**
 * Opens a link: a file of the session's folder on the file screen, a web address in the browser.
 * A link that looks tappable never does nothing: one that leads nowhere the phone can go says so.
 */
function openLink(href: string, refs: FileRefsContext | null) {
  if (href === '') return
  if (/^kettu:/i.test(href)) return openInside(href)
  const local = !SCHEME.test(href) || /^file:/i.test(href)
  if (local || /^[a-z]:[\\/]/i.test(href)) {
    // A file of the folder opens even before the folder's list came, which may never come.
    const ref = knownFileRef(href, refs) ?? fileRefOf(href, refs)
    if (ref && refs) openFile(refs.sessionId, ref.path, ref.line)
    else showNotice({ text: '这个文件不在会话的文件夹里，请在电脑上查看' })
    return
  }
  openUrl(href)
}

/** Opens what a `kettu://` link names: a session, or an artifact. */
function openInside(href: string) {
  const thread = parseThreadRefLink(href)
  if (thread?.kind === 'session') return openSession(thread.id, { computer: thread.hostId })
  const artifact = parseArtifactLink(href)
  if (artifact) return openArtifact(artifact.artifactId)
  showNotice({ text: '手机上打不开这个链接，请在电脑上查看' })
}

/** Follows a link: an `#anchor` to its heading in the same text, any other as openLink does. */
export function follow(href: string, look: Look) {
  if (!href.startsWith('#')) {
    if (look.link) look.link(href)
    else openLink(href, look.refs)
    return
  }
  const slug = anchorSlug(href)
  const target = href.length > 1 ? findHeading(look.scope, slug) : null
  if (target && look.reveal) look.reveal(target)
  else if (look.seek?.(slug)) return
  else showNotice({ text: '没找到这一节，请滑动查找' })
}

/** What a footnote's text is kept under among the headings, which none of them can be. */
export const noteSlug = (label: string): string => `^${label}`

/** Goes from a footnote's mark to what it says. */
export function showNote(label: string, look: Look) {
  const target = findHeading(look.scope, noteSlug(label))
  if (target && look.reveal) look.reveal(target)
  else showNotice({ text: '脚注写在回复末尾，请滑动查看' })
}
