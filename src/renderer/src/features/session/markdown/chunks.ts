import { parseMarkdownIntoBlocks } from 'streamdown'
import { fenceInlineSvgFrom, SVG_START, type SvgState } from './inline-svg'
import { BRACKET_START, fenceBracketMathFrom, type BracketState } from './maths'

/**
 * A chunk is cut once the text after the previous one grows past this many characters: a screen
 * or two of prose, which is how much more than it shows a long text renders (in-parts.ts).
 */
export const CHUNK_SIZE = 3_000

// 末尾若干块在流式输出时仍可能变化（例如普通段落变成 setext 标题、列表继续追加条目等），
// 因此切块时始终保留最后 LIVE_BLOCKS 块在活跃尾部。
const LIVE_BLOCKS = 2

// Streamdown 内部会用这两个宽泛正则检测脚注并在命中时放弃分块，导致代码里的正则字符组
// （如 `[^a-z0-9-]`、`r"[^0-9]"`、`[^_]`）全部被误判。
const STREAMDOWN_FOOTNOTE = /\[\^[\w-]{1,200}\]/
// 仅当正文（围栏代码块之外）实际存在脚注定义行或链接定义行时，才需要跨块整段解析。
const FOOTNOTE_DEFINITION_QUICK = /^ {0,3}\[\^[^\]\s]+\]:/m
const FOOTNOTE_DEFINITION_LINE = /^ {0,3}\[\^[^\]\s]+\]:/
const LINK_DEFINITION_QUICK = /^ {0,3}\[[^\]]+\]:/m
const LINK_DEFINITION_LINE = /^ {0,3}\[[^\]]+\]:/
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})(.*)$/
// 等长私用区占位符：仅在调用 Streamdown 分块时替换 `[^`，还原时按块长度从原文切片，
// 绝不做反向替换，因此即便原文恰好包含该字符也不会损坏任何内容。
const FOOTNOTE_MASK = '[\uE000'

/** 检测围栏代码块之外是否存在匹配 `linePattern` 的定义行。 */
function hasOutsideFenceLine(text: string, quickPattern: RegExp, linePattern: RegExp): boolean {
  if (!quickPattern.test(text)) return false
  let fenceChar: '`' | '~' | null = null
  let fenceLen = 0
  let pos = 0
  const len = text.length
  while (pos <= len) {
    let end = text.indexOf('\n', pos)
    if (end === -1) end = len
    const rawLine =
      end > pos && text.charCodeAt(end - 1) === 13 ? text.slice(pos, end - 1) : text.slice(pos, end)
    if (fenceChar === null) {
      const open = FENCE_OPEN.exec(rawLine)
      if (open) {
        const marker = open[1]!
        const info = open[2]!
        if (marker[0] === '~' || !info.includes('`')) {
          fenceChar = marker[0] as '`' | '~'
          fenceLen = marker.length
        } else if (linePattern.test(rawLine)) {
          return true
        }
      } else if (linePattern.test(rawLine)) {
        return true
      }
    } else {
      const trimmed = rawLine.replace(/^ {0,3}/, '').trimEnd()
      if (
        trimmed.length >= fenceLen &&
        trimmed.charCodeAt(0) === fenceChar.charCodeAt(0) &&
        [...trimmed].every((ch) => ch === fenceChar)
      ) {
        fenceChar = null
        fenceLen = 0
      }
    }
    if (end === len) break
    pos = end + 1
  }
  return false
}

/** 判断文本在围栏代码块之外是否包含真实的 GFM 脚注定义行。 */
export function hasFootnoteDefinition(text: string): boolean {
  return hasOutsideFenceLine(text, FOOTNOTE_DEFINITION_QUICK, FOOTNOTE_DEFINITION_LINE)
}

/** 判断文本在围栏代码块之外是否包含链接定义行。 */
function hasLinkDefinition(text: string): boolean {
  return hasOutsideFenceLine(text, LINK_DEFINITION_QUICK, LINK_DEFINITION_LINE)
}

/** 将归一化（`\r\n`/`\r` -> `\n`）后的块长度映射回原字符串的字节切片长度。 */
function consumeNormalizedLength(raw: string, start: number, normalizedLength: number): number {
  let rawIdx = start
  let consumed = 0
  const rawLen = raw.length
  while (consumed < normalizedLength && rawIdx < rawLen) {
    const ch = raw.charCodeAt(rawIdx)
    if (ch === 13 && rawIdx + 1 < rawLen && raw.charCodeAt(rawIdx + 1) === 10) {
      rawIdx += 2
    } else {
      rawIdx += 1
    }
    consumed += 1
  }
  return consumed === normalizedLength ? rawIdx - start : -1
}

/** 解除 V8 sliced-string 对大父字符串的强引用。 */
function detachSlice(value: string): string {
  return ` ${value}`.slice(1)
}

/**
 * 安全的 Markdown 块切分函数（同时供 `splitIntoChunks` 与 `<Streamdown parseMarkdownIntoBlocksFn>` 复用）：
 * - 真实脚注定义行存在时按整块返回，确保跨块脚注引用与定义正确关联；
 * - 否则屏蔽代码中的 `[^...]` 字符组，避免触发 Streamdown 内置脚注正则导致整段退化为单块。
 */
export function parseMarkdownBlocks(markdown: string): string[] {
  if (hasFootnoteDefinition(markdown)) return [markdown]
  if (!STREAMDOWN_FOOTNOTE.test(markdown)) return parseMarkdownIntoBlocks(markdown)

  const masked = markdown.replace(/\[\^/g, FOOTNOTE_MASK)
  const maskedBlocks = parseMarkdownIntoBlocks(masked)
  if (maskedBlocks.length <= 1) return [markdown]

  const hasCr = markdown.includes('\r')
  const restored: string[] = []
  let pos = 0
  for (const block of maskedBlocks) {
    const step = hasCr ? consumeNormalizedLength(markdown, pos, block.length) : block.length
    if (step < 0 || pos + step > markdown.length) return [markdown]
    restored.push(detachSlice(markdown.slice(pos, pos + step)))
    pos += step
  }
  return pos === markdown.length ? restored : [markdown]
}

/** Where the rewrites before parsing (prepare) stand at a cut, which the next chunk goes on from. */
interface Rewrites {
  svg: SvgState
  math: BracketState
}

const START: Rewrites = { svg: SVG_START, math: BRACKET_START }

const NONE: readonly string[] = []

export interface Chunks {
  /** The text the chunks were cut from, as given. */
  markdown: string
  /** Whether the tail was written for a text still being written. */
  live: boolean
  /**
   * The settled chunks, prepared for parsing: none changes once cut, and the array stays the same
   * while no chunk settles, so a streamed update renders and allocates for the tail alone.
   */
  settled: readonly string[]
  /** The length of the text the settled chunks were cut from. */
  settledLength: number
  /** Where the rewrites stand at the end of the settled chunks. */
  rewrites: Rewrites
  /** The text after the settled chunks, as given. */
  rest: string
  /** The rest, prepared: the live tail, or a finished text's last chunk. */
  tail: string
  /** The text length at which the tail is looked at again. */
  retryAt: number
}

/** The chunks' count: the settled ones and the tail. */
export const chunkCount = (chunks: Chunks): number => chunks.settled.length + 1

/** The chunk at `index`, the tail past the settled ones. */
export const chunkAt = (chunks: Chunks, index: number): string =>
  index < chunks.settled.length ? chunks.settled[index]! : chunks.tail

/**
 * The text as the renderer parses it: an inline `<svg>` written as an `svg` code block
 * (`inline-svg.ts`) and a `\[...\]` on lines of its own as a `$$` block (`maths.ts`), going on
 * from `from`. `open` says one of them has not closed by the text's end.
 */
function prepare(
  text: string,
  live: boolean,
  from: Rewrites,
  withState: boolean,
): { text: string; rewrites: Rewrites; open: boolean } {
  const svg = fenceInlineSvgFrom(text, live, from.svg, withState)
  const math = fenceBracketMathFrom(svg.text, live, from.math, withState)
  return {
    text: math.text,
    rewrites: { svg: svg.state, math: math.state },
    open: svg.open || math.open,
  }
}

/**
 * Splits markdown into chunks that end on block boundaries, so a long message renders as settled
 * chunks that never change plus a live tail, and each streamed update costs the tail rather than
 * the whole message. When the text only grew since `previous`, its settled chunks are kept as
 * they are and only the tail is prepared again; the tail is lexed again only every few thousand
 * characters. A chunk is cut only where no rewritten picture or formula runs on past it, so
 * preparing each chunk after the one before gives the text it would as a whole.
 *
 * `appended`, when given, is what was added to `previous.markdown` to make `text` (thread.ts,
 * textStep). Then nothing reads the whole text: an append leaves it in pieces, and reading it, even
 * to compare or slice it, joins them into one string the size of all of it, at every update.
 */
export function splitIntoChunks(
  text: string,
  live: boolean,
  previous?: Chunks,
  appended?: string,
): Chunks {
  if (appended === undefined && previous?.markdown === text && previous.live === live)
    return previous
  const grown = previous !== undefined && appended !== undefined
  const kept = grown || (previous !== undefined && keepsSettled(text, previous))
  const settled = kept ? previous!.settled : NONE
  let extended: string[] | undefined
  let offset = kept ? previous!.settledLength : 0
  let rewrites = kept ? previous!.rewrites : START
  let rest = grown ? previous!.rest + appended : text.slice(offset)
  // Settled chunks hold neither, so only the text after them needs the test.
  if (hasFootnoteDefinition(rest) || hasLinkDefinition(rest)) {
    return {
      markdown: text,
      live,
      settled: NONE,
      settledLength: 0,
      rewrites: START,
      rest: text,
      tail: prepare(text, live, START, false).text,
      retryAt: 0,
    }
  }
  if (kept && text.length < previous!.retryAt) {
    return {
      ...previous!,
      markdown: text,
      live,
      rest,
      tail: prepare(rest, live, rewrites, false).text,
    }
  }
  for (;;) {
    const from = rewrites
    const cut = nextCut(rest, (length) => {
      const chunk = prepare(rest.slice(0, length), live, from, true)
      return chunk.open ? null : chunk
    })
    if (!cut) break
    // Copy the previous immutable prefix only once when opening a long reply.
    extended ??= [...settled]
    extended.push(own(cut.chunk.text))
    offset += cut.length
    rewrites = cut.chunk.rewrites
    rest = rest.slice(cut.length)
  }
  return {
    markdown: text,
    live,
    settled: extended ?? settled,
    settledLength: offset,
    rewrites,
    rest,
    tail: prepare(rest, live, rewrites, false).text,
    // A tail too long to settle is one large block still arriving; it is looked at again after
    // half a chunk more.
    retryAt: rest.length > CHUNK_SIZE ? text.length + CHUNK_SIZE / 2 : offset + CHUNK_SIZE + 1,
  }
}

/** Whether `text` still starts with what `previous` settled. */
function keepsSettled(text: string, previous: Chunks): boolean {
  const length = previous.settledLength
  if (length === 0) return true
  if (text.length < length) return false
  // Streamed text only grows, so the whole of the previous text is the common case.
  return text.startsWith(previous.markdown) || text.startsWith(previous.markdown.slice(0, length))
}

/**
 * The text as a string of its own. A slice refers to the whole string it was cut from, so each
 * settled chunk of a reply being written held on to the reply as it was then: one of 300 KB
 * streamed in a hundred chunks kept 15 MB of its earlier versions.
 */
function own(text: string): string {
  return JSON.parse(JSON.stringify(text)) as string
}

/**
 * The first chunk of `text`: the first run of its settled blocks of CHUNK_SIZE or more, or all of
 * them when they come to less, that `fits` takes; null when what there is is still live.
 */
function nextCut<T>(
  text: string,
  fits: (length: number) => T | null,
): { length: number; chunk: T } | null {
  if (text.length <= CHUNK_SIZE) return null
  // Lexing a window rather than the rest keeps a long finished message linear to split.
  for (let window = 2 * CHUNK_SIZE; ; window *= 2) {
    const blocks = parseMarkdownBlocks(text.slice(0, window)).slice(0, -LIVE_BLOCKS)
    let length = 0
    for (let i = 0; i < blocks.length; i++) {
      length += blocks[i]!.length
      if (length < CHUNK_SIZE && i < blocks.length - 1) continue
      const chunk = fits(length)
      if (chunk) return { length, chunk }
    }
    if (window >= text.length) return null
  }
}
