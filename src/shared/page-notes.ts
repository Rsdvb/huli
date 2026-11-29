// Huli: comments on elements of a page in a session's browser, written in the pane's pick mode
// before it became Kettu's annotation mode, which a draft may still hold beside its comments on
// diff lines until they go to its agent together as one message; and the source and key styles a
// picked element carries, which the annotations take now (`BrowserElementAnnotation`).

import type { Attachment } from './thread'
import { isAttachment } from './thread'

/** The longest text, selector and other fields a stored note keeps, and how many a draft keeps. */
export const MAX_ELEMENT_TEXT = 300
export const MAX_SELECTOR = 1024
export const MAX_PAGE_NOTES = 20
export const MAX_PAGE_NOTE_TEXT = 4000
const MAX_URL = 2048
const MAX_LABEL = 200
const MAX_TITLE = 300

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** A rectangle in the page's CSS pixels. */
export interface PageBox {
  x: number
  y: number
  width: number
  height: number
}

/** Huli: a picked element's place in the project's source, as a dev build of the page said. */
export interface PickSource {
  file: string
  line: number | null
  column: number | null
  from: 'attribute' | 'react' | 'svelte' | 'vue' | 'stack'
}

/** Huli: the most styles a note keeps, and the longest value of one. */
export const MAX_PICK_STYLES = 24
const MAX_STYLE_VALUE = 200
const MAX_SOURCE_FILE = 500
const SOURCE_FROM = new Set(['attribute', 'react', 'svelte', 'vue', 'stack'])

/** Huli: a stored note's or annotation's styles, checked. */
export function isPickStyles(value: unknown): value is Record<string, string> {
  if (!isRecord(value)) return false
  const entries = Object.entries(value)
  return (
    entries.length <= MAX_PICK_STYLES &&
    entries.every(
      ([name, style]) =>
        /^[a-z-]{1,40}$/.test(name) && typeof style === 'string' && style.length <= MAX_STYLE_VALUE,
    )
  )
}

const isLine = (value: unknown): boolean =>
  value === null || (typeof value === 'number' && Number.isInteger(value) && value > 0)

/** Huli: a stored note's or annotation's source, checked. */
export function isPickSource(value: unknown): value is PickSource {
  return (
    isRecord(value) &&
    typeof value.file === 'string' &&
    value.file.length > 0 &&
    value.file.length <= MAX_SOURCE_FILE &&
    isLine(value.line) &&
    isLine(value.column) &&
    SOURCE_FROM.has(String(value.from))
  )
}

/** Huli: a source as `file:line:column`. */
export function sourceText(source: PickSource): string {
  return `${source.file}${source.line === null ? '' : `:${source.line}`}${source.line !== null && source.column !== null ? `:${source.column}` : ''}`
}

/** Huli: styles as one CSS declaration list. */
export function stylesText(styles: Record<string, string>): string {
  return Object.entries(styles)
    .map(([name, value]) => `${name}: ${value}`)
    .join('; ')
}

/** Huli: the source `sourceText` wrote, said by `from`; null when it reads as none. */
export function parseSourceText(text: string, from: string): PickSource | null {
  const match = /^(.+?)(?::(\d+)(?::(\d+))?)?$/.exec(text)
  if (!match) return null
  const source = {
    file: match[1]!,
    line: match[2] ? Number(match[2]) : null,
    column: match[3] ? Number(match[3]) : null,
    from,
  }
  return isPickSource(source) ? source : null
}

/** Huli: the styles `stylesText` wrote; null when they read as none. */
export function parseStylesText(text: string): Record<string, string> | null {
  const styles: Record<string, string> = {}
  for (const part of text.split('; ')) {
    const at = part.indexOf(': ')
    if (at <= 0) return null
    styles[part.slice(0, at)] = part.slice(at + 2)
  }
  return isPickStyles(styles) ? styles : null
}

export interface PageNote {
  id: string
  url: string
  title: string | null
  selector: string
  label: string
  /** The element's visible text, trimmed; empty for one without. */
  text: string
  box: PageBox
  viewport: { width: number; height: number }
  /** The host's record of the element's screenshot, which goes with the message as an image. */
  shot: Attachment | null
  /** The other host that holds the screenshot's record; absent for this computer's. */
  shotHost?: string
  comment: string
  /** When it was written, in ms. */
  at: number
  /** Huli: the element's key styles and its source, when the pick read them. */
  styles?: Record<string, string>
  source?: PickSource
}

const isSize = (value: unknown): boolean =>
  typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1_000_000

function isBox(value: unknown): value is PageBox {
  return (
    isRecord(value) &&
    isSize(value.x) &&
    isSize(value.y) &&
    isSize(value.width) &&
    isSize(value.height)
  )
}

const isText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length <= max

/** A note as stored in a draft, which another version of the app may have written. */
export function isPageNote(value: unknown): value is PageNote {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    value.id.length <= 64 &&
    isText(value.url, MAX_URL) &&
    value.url.length > 0 &&
    (value.title === null || isText(value.title, MAX_TITLE)) &&
    isText(value.selector, MAX_SELECTOR) &&
    value.selector.length > 0 &&
    isText(value.label, MAX_LABEL) &&
    isText(value.text, MAX_ELEMENT_TEXT) &&
    isBox(value.box) &&
    isRecord(value.viewport) &&
    isSize(value.viewport.width) &&
    isSize(value.viewport.height) &&
    (value.shot === null || isAttachment(value.shot)) &&
    (value.shotHost === undefined || isText(value.shotHost, 64)) &&
    isText(value.comment, MAX_PAGE_NOTE_TEXT) &&
    typeof value.at === 'number' &&
    (value.styles === undefined || isPickStyles(value.styles)) &&
    (value.source === undefined || isPickSource(value.source))
  )
}

/** The stored notes that still read as notes, as many as a draft keeps. */
export function parsePageNotes(value: unknown): PageNote[] {
  return Array.isArray(value) ? value.filter(isPageNote).slice(0, MAX_PAGE_NOTES) : []
}

/** The words the message puts around the notes, in the user's language. */
export interface PageNoteLabels {
  /** The line above the notes, for `count` of them. */
  intro: (count: number) => string
  /** `Page`, before the address. */
  page: string
  selector: string
  text: string
  /** The element's box: its size and where it is in the viewport. */
  box: (box: PageBox, viewport: { width: number; height: number }) => string
  /** The screenshot that goes as the message's `index`th image, from 1. */
  shot: (index: number) => string
  /** Huli: `Source`, before the file and line, and `Styles`, before the declarations. */
  source?: string
  styles?: string
}

/** A code span that holds `text` whatever backticks it has. */
function code(text: string): string {
  let longest = 0
  for (const run of text.match(/`+/g) ?? []) longest = Math.max(longest, run.length)
  const ticks = '`'.repeat(longest + 1)
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : ''
  return `${ticks}${pad}${text}${pad}${ticks}`
}

/**
 * The message the notes go to the agent as, in Markdown any agent reads: for each, the element's
 * page, selector, text and box, which image is its screenshot, then the comment. `firstImage` is
 * the number of the first screenshot among the message's images.
 */
export function pageNotesMessage(
  notes: readonly PageNote[],
  labels: PageNoteLabels,
  firstImage = 1,
): string {
  const parts = [labels.intro(notes.length)]
  let image = firstImage
  notes.forEach((note, index) => {
    const lines = [
      `### ${index + 1}. ${code(note.label)}`,
      '',
      `- ${labels.page}: ${note.url}`,
      `- ${labels.selector}: ${code(note.selector)}`,
      ...(note.text ? [`- ${labels.text}: ${code(note.text)}`] : []),
      ...(note.source ? [`- ${labels.source ?? 'Source'}: ${code(sourceText(note.source))}`] : []),
      `- ${labels.box(note.box, note.viewport)}`,
      ...(note.styles && Object.keys(note.styles).length > 0
        ? [`- ${labels.styles ?? 'Styles'}: ${code(stylesText(note.styles))}`]
        : []),
      ...(note.shot ? [`- ${labels.shot(image++)}`] : []),
      '',
      note.comment.trim(),
    ]
    parts.push(lines.join('\n'))
  })
  return parts.join('\n\n')
}
