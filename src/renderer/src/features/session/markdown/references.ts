import { parser } from '@lezer/markdown'
import { parseMarkdownIntoBlocks } from 'streamdown'

// Streamdown returns a single block for link definitions and even for a regex like [^0-9].
// Hide both triggers only from its block lexer. Slice the original by length so neither user
// text matching the mask nor CRLF normalization can change the source at a cut.
function lex(text: string): string[] {
  const masked = text.replace(/\[\^/g, '[\uE000').replace(/\]:/g, ']\uE001')
  const blocks = parseMarkdownIntoBlocks(masked)
  if (blocks.length <= 1) return [text]
  const crlf = text.includes('\r\n')
  if (!crlf && masked === text && !text.includes('\r')) return blocks
  const result: string[] = []
  let pos = 0
  for (const block of blocks) {
    const start = pos
    if (!crlf) pos += block.length
    else {
      for (let i = 0; i < block.length; i++) {
        if (text[pos] === '\r' && text[pos + 1] === '\n') pos++
        pos++
      }
    }
    result.push(text.slice(start, pos))
  }
  return pos === text.length ? result : [text]
}

// Marked sees further paragraphs of a GFM footnote as indented code. Keep them together,
// including a continuation that starts just outside the current lexing window.
export function chunkBlocks(text: string): string[] {
  const blocks = lex(text)
  if (!text.includes('[^') || !text.includes(']:')) return blocks
  const grouped: string[] = []
  let note = false
  for (const block of blocks) {
    if (note && /^(?: {4}| {0,3}\t)/.test(block)) {
      grouped[grouped.length - 1] += block
    } else {
      grouped.push(block)
      note = block.includes('[^') && block.includes(']:')
    }
  }
  return grouped
}

// A single chunk is still one GFM document when it contains its own definitions.
export function parseMarkdownBlocks(text: string): string[] {
  return text.includes(']:') && excerpt(text, false).definitions ? [text] : lex(text)
}

interface Excerpt {
  definitions: string
  withCalls: string
  notes: boolean
}

const EMPTY: Excerpt = { definitions: '', withCalls: '', notes: false }

// Separate independently parsed top-level blocks, including adjacent lists or quotes.
const BREAK = '\n\n---\n\n'

// A plain paragraph can seed numbering with just its calls. For markup, keep the full block
// so GFM decides which calls are real (escapes, links, inline code, nested containers, etc.).
function callSource(block: string): string {
  const label = /\[\^[\w-]+\]/g
  const rest = block.replace(label, '')
  if (!/^[\p{L}\p{N} .,?，。！？\r\n]*$/u.test(rest)) return block
  return block.match(label)?.join(' ') ?? block
}

function excerpt(text: string, calls: boolean): Excerpt {
  if (!text.includes(']:') && !(calls && text.includes('[^'))) return EMPTY
  const definitions: string[] = []
  const withCalls: string[] = []
  let notes = false
  for (const block of chunkBlocks(text)) {
    if (!block.includes(']:') && !(calls && block.includes('[^'))) continue
    // Lezer understands container indentation, nested quotes and unequal fence lengths.
    // Only use it to exclude code. GFM itself resolves labels, duplicates and call order.
    const tree = parser.parse(block)
    let definition = false
    let call = false
    let note = false
    for (const match of block.matchAll(/\[\^|\]:/g)) {
      let node = tree.resolve(match.index, 1)
      while (node.parent && !['FencedCode', 'CodeBlock', 'InlineCode'].includes(node.name)) {
        node = node.parent
      }
      if (node.parent) continue
      if (match[0] === ']:') {
        definition = true
      } else {
        call = true
        note ||= /^\[\^(?:\\.|[^\]\\\s])+\]:/.test(block.slice(match.index))
      }
    }
    if (definition) {
      definitions.push(block)
      notes ||= note
      withCalls.push(block)
    } else if (call && calls) withCalls.push(callSource(block))
  }
  return { definitions: definitions.join(BREAK), withCalls: withCalls.join(BREAK), notes }
}

export function hasFootnoteDefinition(text: string): boolean {
  return excerpt(text, false).notes
}

interface Entry extends Excerpt {
  index: number
}

export interface References {
  entries: readonly Entry[]
  notes: boolean
  preceding: string
  pending: string
  pendingNotes: boolean
}

/** Index only newly settled chunks. A changed tail can supply late definitions, never earlier calls. */
export function referencesFor(
  settled: readonly string[],
  tail: string,
  previous?: { settled: readonly string[]; references: References },
): References {
  const prior = previous?.references
  let entries = prior?.entries ?? []
  let notes = prior?.notes ?? false
  let preceding = prior?.preceding ?? ''
  if (settled !== previous?.settled) {
    const next = [...entries]
    for (let i = previous?.settled.length ?? 0; i < settled.length; i++) {
      const part = excerpt(settled[i]!, true)
      if (part.withCalls) {
        next.push({ ...part, index: i })
        preceding += part.withCalls + BREAK
      }
      notes ||= part.notes
    }
    if (next.length !== entries.length) entries = next
  }
  const part = settled.length ? excerpt(tail, false) : EMPTY
  const pending = part.definitions
  if (prior && entries === prior.entries && pending === prior.pending) return prior
  return { entries, notes, preceding, pending, pendingNotes: part.notes }
}

/** Earlier calls seed GFM's numbering, even in chunks virtualized out of the DOM. Only the last
 * chunk owns the generated footnote section. Definitions stay in source order (first one wins). */
export function referenceContext(refs: References, index: number, text: string, last: boolean) {
  const calls = (refs.notes || refs.pendingNotes) && (text.includes('[^') || last)
  if (last && calls) return { prefix: refs.preceding, suffix: '' }
  const before: string[] = []
  const after: string[] = []
  if (calls || text.includes('[')) {
    for (const entry of refs.entries) {
      if (entry.index < index) {
        const value = calls ? entry.withCalls : entry.definitions
        if (value) before.push(value)
      } else if (entry.index > index && entry.definitions) after.push(entry.definitions)
    }
    if (!last && refs.pending) after.push(refs.pending)
  }
  return {
    prefix: before.length ? before.join(BREAK) + BREAK : '',
    suffix: after.length ? BREAK + after.join(BREAK) : '',
  }
}

export function renderInput(text: string, prefix: string, suffix: string, last: boolean) {
  const scoped = prefix || suffix || (!last && hasFootnoteDefinition(text))
  return {
    source: prefix + text + suffix,
    scope: scoped
      ? {
          start: prefix.length,
          end: suffix ? prefix.length + text.length : Number.MAX_SAFE_INTEGER,
          last,
        }
      : null,
  }
}

interface Node {
  tagName?: string
  properties?: Record<string, unknown>
  position?: { start: { offset: number } }
}

/** Run before rehype-raw. Context influences GFM but must never emit a second copy of its
 * paragraphs, HTML, links or media. The remaining tree still goes through normal sanitization. */
export function localContent({ start, end, last }: { start: number; end: number; last: boolean }) {
  return (root: { children: Node[] }) => {
    root.children = root.children.filter((node) => {
      if (node.tagName === 'section' && node.properties?.dataFootnotes) return last
      const offset = node.position?.start.offset
      return offset !== undefined && offset >= start && offset < end
    })
  }
}
