// Huli: a `*` that multiplies. Markdown pairs any two of them within words, so `2/8*0+6/8*1` read
// as italics and lost its signs. One between two digits, letters or their brackets opens no
// emphasis here; it still closes one, as in `*v2*(beta)`. The conversation, the message box, the
// phone and an exported session share this rule.

/** Whether a run of `size` stars between the characters `before` and `after` opens no emphasis. */
export function multiplies(before: string, size: number, after: string): boolean {
  if (size === 2) return /^\d$/.test(before) && /^\d$/.test(after)
  if (size !== 1) return false
  if (after === '(') return /^[\d)]$/.test(before)
  return /^[\dA-Za-z)]$/.test(before) && /^[\dA-Za-z]$/.test(after)
}

/**
 * Reads the runs of stars of one stretch of text in order: whether each is plain text. Any other
 * is Markdown's own to read.
 */
export function starReader(): (before: string, size: number, after: string) => boolean {
  let open = false
  return (before, size, after) => {
    if (!open && multiplies(before, size, after)) return true
    // A star with space on both sides neither opens nor closes.
    if (!/^\s?$/.test(before) || !/^\s?$/.test(after)) open = !open
    return false
  }
}

const STAR = 42

/** What is used here of a @lezer/markdown inline context, whose package not every caller has. */
interface Inline {
  char(pos: number): number
  slice(from: number, to: number): string
  readonly offset: number
  readonly end: number
}

const lezerReaders = new WeakMap<Inline, ReturnType<typeof starReader>>()

/** The rule for @lezer/markdown's parsers. */
export const TimesSign = {
  parseInline: [
    {
      name: 'TimesSign',
      before: 'Emphasis',
      parse(cx: Inline, next: number, pos: number): number {
        if (next !== STAR) return -1
        let end = pos + 1
        while (end < cx.end && cx.char(end) === STAR) end++
        let read = lezerReaders.get(cx)
        if (!read) lezerReaders.set(cx, (read = starReader()))
        const before = pos > cx.offset ? cx.slice(pos - 1, pos) : ''
        const after = end < cx.end ? cx.slice(end, end + 1) : ''
        return read(before, end - pos, after) ? end : -1
      },
    },
  ],
}

/** A micromark character code: a character, a line ending or a tab (below 0) or the end. */
type Code = number | null
type State = (code: Code) => State | undefined
interface Effects {
  enter(type: string): unknown
  exit(type: string): unknown
  consume(code: Code): void
}

const micromarkReaders = new WeakMap<object, ReturnType<typeof starReader>>()
const character = (code: Code): string =>
  code === null ? '' : code < 0 ? ' ' : String.fromCodePoint(code)

const timesSign = {
  name: 'timesSign',
  tokenize(this: { previous: Code }, effects: Effects, ok: State, nok: State): State {
    const before = character(this.previous)
    let read = micromarkReaders.get(this)
    if (!read) micromarkReaders.set(this, (read = starReader()))
    let size = 0
    const more: State = (code) => {
      if (code === STAR) {
        effects.consume(code)
        size++
        return more
      }
      if (!read(before, size, character(code))) return nok(code)
      effects.exit('data')
      return ok(code)
    }
    return (code) => {
      effects.enter('data')
      return more(code)
    }
  },
}

/** The rule as a remark plugin. It comes after any other that reads emphasis. */
export function timesSigns(this: { data(): object }): void {
  const data = this.data() as { micromarkExtensions?: unknown[] }
  ;(data.micromarkExtensions ??= []).push({ text: { [STAR]: timesSign } })
}
