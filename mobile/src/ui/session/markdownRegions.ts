// The blocks of a reply that run over several lines whatever those lines read as on their own:
// fenced code, `$$` and `\[` formulas, `<details>` and `<svg>`. The parser reads each whole, and
// whoever cuts a reply into parts asks `regionAfter`, so none is cut through.

/** A fence: its indent, its marks, its language and what follows that. */
export const FENCE = /^(\s*)(`{3,}|~{3,})\s*([^\s`]*)([^`]*)$/

const DOLLARS = /^\s*\${2,}([^$]*)$/
const DOLLARS_END = /^([^$]*)\${2,}[\s.,;:，。；：]*$/
const DOLLARS_LINE = /^\s*(\${2,})([^$]+)\1[\s.,;:，。；：]*$/
// A `\[^label]` that starts a line escapes a footnote.
const BRACKET = /^\s*\\\[(?!\^[^\]\s]+\])(.*)$/
const BRACKET_END = /^(.*?)\\\][\s.,;:，。；：]*$/
const ENVIRONMENT =
  /^\s*\\begin\{((?:equation|align|aligned|alignat|gather|gathered|multline|split|cases|array|[pbvBV]?matrix|smallmatrix)\*?)\}/
const DETAILS = /<(\/?)details(?=[\s>])/gi
const SVG = /^\s{0,3}<svg(?=[\s>/])/i
const SVG_TAG = /<(\/?)svg(?=[\s>/])[^>]*?(\/?)>/gi

const depthOf = (line: string, tag: RegExp): number => {
  let depth = 0
  for (const m of line.matchAll(tag)) depth += m[1] === '/' ? -1 : m[2] === '/' ? 0 : 1
  return depth
}

/**
 * The region the line after `line` lies in, as a short name to hand back with that line; null when
 * it lies in none. `region` is where `line` itself lies.
 */
export function regionAfter(region: string | null, line: string): string | null {
  const trimmed = line.trim()
  if (region === null) {
    const fence = FENCE.exec(line)
    if (fence) return fence[2]!
    if (DOLLARS.test(line)) return '$$'
    if (BRACKET.test(line)) return BRACKET_END.test(line) ? null : '\\]'
    if (/^<details(?=[\s>])/i.test(trimmed)) return nested('details', depthOf(line, DETAILS))
    if (SVG.test(line)) return nested('svg', depthOf(line, SVG_TAG))
    return null
  }
  if (region === '$$') return DOLLARS_END.test(line) ? null : region
  if (region === '\\]') return BRACKET_END.test(line) ? null : region
  const [name, depth] = region.split(':')
  if (depth) {
    return nested(name!, Number(depth) + depthOf(line, name === 'svg' ? SVG_TAG : DETAILS))
  }
  return trimmed.startsWith(region) && /^[`~]+$/.test(trimmed) ? null : region
}

const nested = (name: string, depth: number): string | null =>
  depth > 0 ? `${name}:${depth}` : null

export interface Read<T> {
  value: T
  /** The line after it. */
  next: number
}

export interface MathRead {
  tex: string
  /** Its end has not come, so it shows as written. */
  open: boolean
}

/** The formula that starts on line `at` and has its lines to itself; null for any other line. */
export function readMath(lines: readonly string[], at: number): Read<MathRead> | null {
  const line = lines[at]!
  const whole = DOLLARS_LINE.exec(line)
  if (whole) return whole[2]!.trim() ? done(whole[2]!, at + 1) : null
  const dollars = DOLLARS.exec(line)
  if (dollars) return readTo(lines, at, dollars[1]!, DOLLARS_END)
  const bracket = BRACKET.exec(line)
  if (bracket) {
    const closed = BRACKET_END.exec(bracket[1]!)
    if (closed) return closed[1]!.trim() ? done(closed[1]!, at + 1) : null
    // A bracket closed further on in the line belongs to the text around it.
    return bracket[1]!.includes('\\]') ? null : readTo(lines, at, bracket[1]!, BRACKET_END)
  }
  const environment = ENVIRONMENT.exec(line)
  if (!environment) return null
  const end = `\\end{${environment[1]!}}`
  const body: string[] = []
  for (let i = at; i < lines.length && lines[i]!.trim(); i++) {
    body.push(lines[i]!)
    if (lines[i]!.trimEnd().endsWith(end)) return done(body.join('\n'), i + 1)
  }
  return null
}

const done = (tex: string, next: number): Read<MathRead> => ({
  value: { tex: tex.trim(), open: false },
  next,
})

function readTo(
  lines: readonly string[],
  at: number,
  first: string,
  end: RegExp,
): Read<MathRead> | null {
  const body = first.trim() ? [first] : []
  // One that never closes takes only what stands right under it.
  let paragraph = lines.length
  for (let i = at + 1; i < lines.length; i++) {
    const line = lines[i]!
    const closed = end.exec(line)
    if (closed) {
      if (closed[1]!.trim()) body.push(closed[1]!)
      return body.join('').trim() ? done(body.join('\n'), i + 1) : null
    }
    if (!line.trim() && paragraph === lines.length) paragraph = i
    if (FENCE.test(line)) break
    body.push(line)
  }
  if (first.trim() && end === DOLLARS_END) return null
  const tex = [first, ...lines.slice(at + 1, paragraph)].join('\n').trim()
  return tex ? { value: { tex, open: true }, next: paragraph } : null
}

/** An `<svg>` element that starts a line, up to the line it ends on. */
export function readSvg(lines: readonly string[], at: number): Read<string> | null {
  if (!SVG.test(lines[at]!)) return null
  let depth = 0
  for (let i = at; i < lines.length; i++) {
    depth += depthOf(lines[i]!, SVG_TAG)
    if (depth <= 0) return { value: lines.slice(at, i + 1).join('\n'), next: i + 1 }
  }
  return null
}

/** A `<details>` element: its summary's text and the lines of what it folds. */
export function readDetails(
  lines: readonly string[],
  at: number,
): Read<{ summary: string; open: boolean; lines: string[] }> | null {
  const start = /^\s{0,3}<details((?:\s[^>]*)?)>/i.exec(lines[at]!)
  if (!start) return null
  let depth = 0
  let end = at
  for (; end < lines.length; end++) {
    depth += depthOf(lines[end]!, DETAILS)
    if (depth <= 0) break
  }
  // One still being written goes on to the end of what came.
  const inside = lines
    .slice(at, end + 1)
    .join('\n')
    .slice(start[0].length)
    .replace(depth <= 0 ? /<\/details\s*>[ \t]*$/i : /$/, '')
  const summary = /<summary(?:\s[^>]*)?>([\s\S]*?)<\/summary\s*>/i.exec(inside)
  return {
    value: {
      summary: (summary?.[1] ?? '').replace(/\s+/g, ' ').trim(),
      open: /\bopen\b/i.test(start[1]!),
      lines: (summary ? inside.slice(summary.index + summary[0].length) : inside).split('\n'),
    },
    next: Math.min(end + 1, lines.length),
  }
}

/** The kinds of GitHub's alerts: a quote whose first line is `[!NOTE]` and the like. */
export type AlertKind = 'note' | 'tip' | 'important' | 'warning' | 'caution'
const ALERT = /^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/i

export function alertOf(first: string | undefined): AlertKind | null {
  return (ALERT.exec(first ?? '')?.[1]?.toLowerCase() as AlertKind | undefined) ?? null
}

/** A line of nothing but tags that place what lies between them, or a comment: it shows nothing. */
export const LAYOUT_LINE =
  /^\s*(?:<!--(?:(?!-->)[\s\S])*-->|(?:<\/?(?:div|p|center|section|article|header|footer|main|h[1-6]|span|picture|source|details|summary)(?:\s[^<>]*)?\/?>\s*)+)\s*$/i

export const HTML_HEADING = /^\s*<h([1-6])(?:\s[^>]*)?>(.*?)<\/h\1\s*>\s*$/i
