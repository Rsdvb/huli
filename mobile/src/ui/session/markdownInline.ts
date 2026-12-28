// The runs of a paragraph: emphasis, code, links, formulas, the HTML tags agents write into a line,
// character entities, emoji shortcodes, footnote marks and Codex's citations. Read again on every
// redraw of a reply being written, so a rule whose sign the text lacks is passed by.

import { codexCitation, CODEX_CITATION, WEB_CITATION } from '@shared/codex-citations'
import { lineFormulas } from '@shared/markdown-formulas'
import { multiplies } from '@shared/markdown-times'
import { EMOJI } from './emoji'

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'code'; v: string }
  | { t: 'strong' | 'em' | 'del' | 'under' | 'mark' | 'sub' | 'sup'; c: Inline[] }
  | { t: 'link'; href: string; c: Inline[] }
  | { t: 'image'; href: string; alt: string }
  /** A formula's TeX; `display` for one written between `$$` or `\[ \]`. */
  | { t: 'math'; v: string; display: boolean }
  /** A mark that leads to a footnote. */
  | { t: 'note'; v: string }

// A formula stands in the text as its number between these two while the rest is read, since the
// `_` and `*` of its TeX are no emphasis.
const HELD = /\uF8E0(\d+)\uF8E1/g
const HOLD = '\uF8E0'
const HOLD_END = '\uF8E1'

interface Held {
  node: Inline
  raw: string
}

interface Reading {
  held: Held[]
}

interface Rule {
  re: RegExp
  /** What the text must hold for the rule to be tried. */
  needs: string
  /** Whether a match may stand where it was found: emphasis by `_` needs no word before it. */
  ok?: (text: string, index: number, m: RegExpExecArray) => boolean
  make(m: RegExpExecArray, on: Reading): Inline
}

const WORD = /[A-Za-z0-9_]/
const text = (v: string): Inline => ({ t: 'text', v })

/** The formula's own source, where one was held inside code or an address. */
function restored(value: string, on: Reading): string {
  return value.includes(HOLD)
    ? value.replace(HELD, (_, index: string) => on.held[Number(index)]?.raw ?? '')
    : value
}

const TAGS: Readonly<Record<string, 'strong' | 'em' | 'del' | 'under' | 'mark' | 'sub' | 'sup'>> = {
  b: 'strong',
  strong: 'strong',
  i: 'em',
  em: 'em',
  cite: 'em',
  var: 'em',
  s: 'del',
  del: 'del',
  strike: 'del',
  u: 'under',
  ins: 'under',
  mark: 'mark',
  sub: 'sub',
  sup: 'sup',
}

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  ensp: '\u2002',
  emsp: '\u2003',
  thinsp: '\u2009',
  copy: '\u00a9',
  reg: '\u00ae',
  trade: '\u2122',
  hellip: '\u2026',
  mdash: '\u2014',
  ndash: '\u2013',
  middot: '\u00b7',
  bull: '\u2022',
  times: '\u00d7',
  divide: '\u00f7',
  plusmn: '\u00b1',
  deg: '\u00b0',
  larr: '\u2190',
  uarr: '\u2191',
  rarr: '\u2192',
  darr: '\u2193',
  le: '\u2264',
  ge: '\u2265',
  ne: '\u2260',
  lsquo: '\u2018',
  rsquo: '\u2019',
  ldquo: '\u201c',
  rdquo: '\u201d',
  yen: '\u00a5',
  euro: '\u20ac',
  check: '\u2713',
}

/** The character an entity names; as written for one that names none. */
export function entity(name: string): string {
  if (!name.startsWith('#')) return ENTITIES[name] ?? `&${name};`
  const code = /^#x/i.test(name) ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1))
  const drawn = code >= 32 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
  return drawn ? String.fromCodePoint(code) : ''
}

const attribute = (tag: string, name: string): string => {
  const m = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(tag)
  return (m?.[1] ?? m?.[2] ?? m?.[3] ?? '').replace(/&(#?\w+);/g, (_, e: string) => entity(e))
}

const RULES: Rule[] = [
  // Any ASCII punctuation after a backslash is itself, and a backslash that ends a line breaks it.
  { re: /\\([!-/:-@[-`{-~\n])/g, needs: '\\', make: (m) => text(m[1]!) },
  {
    re: /(`+)([\s\S]*?[^`])\1(?!`)/g,
    needs: '`',
    make: (m, on) => {
      const v = restored(m[2]!, on).replace(/\n/g, ' ')
      return { t: 'code', v: /^ .* $/.test(v) ? v.slice(1, -1) : v }
    },
  },
  {
    re: /!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^)]*["'])?\s*\)/g,
    needs: '![',
    make: (m, on) => ({ t: 'image', alt: restored(m[1]!, on), href: restored(m[2]!, on) }),
  },
  {
    // A path with spaces, which agents write without the brackets it needs.
    re: /!\[([^\]]*)\]\(\s*<?([^)>\n]+?\.(?:png|jpe?g|gif|webp|svg|bmp|avif|heic))>?\s*\)/gi,
    needs: '![',
    make: (m, on) => ({ t: 'image', alt: restored(m[1]!, on), href: restored(m[2]!, on) }),
  },
  {
    re: /\[\^([^\]\s]+)\](?!\()/g,
    needs: '[^',
    make: (m) => ({ t: 'note', v: m[1]! }),
  },
  {
    re: /\[((?:[^[\]]|\[[^\]]*\])+)\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^)]*["'])?\s*\)/g,
    needs: '](',
    make: (m, on) => ({ t: 'link', href: restored(m[2]!, on), c: read(m[1]!, on) }),
  },
  {
    re: /<((?:https?|mailto):[^>\s]+)>/g,
    needs: '<',
    make: (m) => ({ t: 'link', href: m[1]!, c: [text(m[1]!)] }),
  },
  { re: /<br\s*\/?>[ \t]*\n?/gi, needs: '<', make: () => text('\n') },
  { re: /<!--[\s\S]*?-->/g, needs: '<!--', make: () => text('') },
  {
    re: /<(b|strong|i|em|cite|var|s|del|strike|u|ins|mark|sub|sup)(?:\s[^<>]*)?>([\s\S]*?)<\/\1\s*>/gi,
    needs: '</',
    make: (m, on) => ({ t: TAGS[m[1]!.toLowerCase()]!, c: read(m[2]!, on) }),
  },
  {
    re: /<(kbd|code|samp|tt)(?:\s[^<>]*)?>([\s\S]*?)<\/\1\s*>/gi,
    needs: '</',
    make: (m, on) => ({
      t: 'code',
      v: restored(m[2]!, on).replace(/&(#?\w+);/g, (_, e: string) => entity(e)),
    }),
  },
  {
    re: /<a(\s[^<>]*)>([\s\S]*?)<\/a\s*>/gi,
    needs: '</',
    make: (m, on) => ({ t: 'link', href: attribute(m[1]!, 'href'), c: read(m[2]!, on) }),
  },
  {
    re: /<img(\s[^<>]*?)\/?>/gi,
    needs: '<',
    ok: (_text, _index, m) => attribute(m[1]!, 'src') !== '',
    make: (m) => ({ t: 'image', href: attribute(m[1]!, 'src'), alt: attribute(m[1]!, 'alt') }),
  },
  {
    // Tags that only say how their text looks, which the text does without.
    re: /<\/?(?:span|font|small|big|center|div|p|nobr|picture|source)(?:\s[^<>]*)?\/?>/gi,
    needs: '<',
    make: () => text(''),
  },
  { re: /&(#\d{1,7}|#x[\da-f]{1,6}|[a-z]{2,8});/gi, needs: '&', make: (m) => text(entity(m[1]!)) },
  {
    re: new RegExp(CODEX_CITATION.source, 'g'),
    needs: ':codex-file-citation',
    make: (m) => {
      const cited = codexCitation(m[1]!)
      return cited ? { t: 'link', href: cited.url, c: [text(cited.name)] } : text(m[0])
    },
  },
  { re: new RegExp(WEB_CITATION.source, 'g'), needs: '\uE200', make: () => text('') },
  {
    re: /(?:https?:\/\/|www\.)[^\s<>()（）\u3000-\u303f\uff00-\uffef\uF8E0]+[^\s<>()（）.,;:!?'"\u3000-\u303f\uff00-\uffef\uF8E0]/g,
    needs: '',
    ok: (source, index) => !WORD.test(source[index - 1] ?? ''),
    make: (m) => ({
      t: 'link',
      href: m[0].startsWith('www.') ? `https://${m[0]}` : m[0],
      c: [text(m[0])],
    }),
  },
  {
    re: /\*\*(?=\S)([\s\S]+?)\*\*/g,
    needs: '**',
    ok: (source, index) => !multiplies(source[index - 1] ?? '', 2, source[index + 2] ?? ''),
    make: (m, on) => ({ t: 'strong', c: read(m[1]!, on) }),
  },
  {
    re: /__(?=\S)([\s\S]+?)__(?![A-Za-z0-9_])/g,
    needs: '__',
    ok: (source, index) => index === 0 || !WORD.test(source[index - 1]!),
    make: (m, on) => ({ t: 'strong', c: read(m[1]!, on) }),
  },
  {
    re: /~~(?=\S)([\s\S]+?)~~/g,
    needs: '~~',
    make: (m, on) => ({ t: 'del', c: read(m[1]!, on) }),
  },
  {
    re: /\*(?=[^\s*])((?:[^*\n]|\*\*[^*\n]+\*\*)+?)\*(?!\*)/g,
    needs: '*',
    ok: (source, index) => !multiplies(source[index - 1] ?? '', 1, source[index + 1] ?? ''),
    make: (m, on) => ({ t: 'em', c: read(m[1]!, on) }),
  },
  {
    re: /_(?=[^\s_])([^_\n]+?)_(?![A-Za-z0-9_])/g,
    needs: '_',
    ok: (source, index) => index === 0 || !WORD.test(source[index - 1]!),
    make: (m, on) => ({ t: 'em', c: read(m[1]!, on) }),
  },
  {
    // A shortcode stuck to a word, as in `a:b:c`, is not one.
    re: /:([a-z0-9_+-]{1,40}):(?![\w:])/g,
    needs: ':',
    ok: (source, index, m) => Object.hasOwn(EMOJI, m[1]!) && !/[\w:]/.test(source[index - 1] ?? ''),
    make: (m) => text(EMOJI[m[1]!]!),
  },
]

function earliest(
  rules: readonly Rule[],
  source: string,
  from: number,
): { rule: Rule; m: RegExpExecArray } | null {
  let best: { rule: Rule; m: RegExpExecArray } | null = null
  for (const rule of rules) {
    rule.re.lastIndex = from
    let m = rule.re.exec(source)
    while (m && rule.ok && !rule.ok(source, m.index, m)) {
      rule.re.lastIndex = m.index + 1
      m = rule.re.exec(source)
    }
    if (m && (!best || m.index < best.m.index)) best = { rule, m }
    if (best && best.m.index === from) break
  }
  return best
}

const mayLink = (source: string) => source.includes('http') || source.includes('www.')

function read(source: string, on: Reading): Inline[] {
  const rules = RULES.filter((rule) =>
    rule.needs === '' ? mayLink(source) : source.includes(rule.needs),
  )
  const out: Inline[] = []
  let at = 0
  let plain = ''
  const flush = () => {
    if (plain) out.push(...placed(plain, on))
    plain = ''
  }
  while (rules.length > 0 && at < source.length) {
    const found = earliest(rules, source, at)
    if (!found) break
    plain += source.slice(at, found.m.index)
    const node = found.rule.make(found.m, on)
    if (node.t === 'text') plain += node.v
    else {
      flush()
      out.push(node)
    }
    at = found.m.index + found.m[0].length
  }
  plain += source.slice(at)
  flush()
  return out
}

/** Plain text with the formulas held in it back in their places. */
function placed(plain: string, on: Reading): Inline[] {
  if (!plain.includes(HOLD)) return [text(plain)]
  const out: Inline[] = []
  let at = 0
  for (const m of plain.matchAll(HELD)) {
    if (m.index > at) out.push(text(plain.slice(at, m.index)))
    const held = on.held[Number(m[1])]
    if (held) out.push(held.node)
    at = m.index + m[0].length
  }
  if (at < plain.length) out.push(text(plain.slice(at)))
  return out
}

/** The TeX between a formula's own marks, and whether they were a display formula's. */
export function formulaOf(raw: string): { tex: string; display: boolean } {
  const dollars = /^\$+/.exec(raw)?.[0].length ?? 0
  const cut = dollars || 2
  return { tex: raw.slice(cut, -cut).trim(), display: dollars > 1 || raw.startsWith('\\[') }
}

export function inline(source: string): Inline[] {
  const on: Reading = { held: [] }
  if (!source.includes('$') && !source.includes('\\(') && !source.includes('\\[')) {
    return read(source, on)
  }
  let held = ''
  let at = 0
  lineFormulas(source, (from, to) => {
    const raw = source.slice(from, to)
    const { tex, display } = formulaOf(raw)
    held += `${source.slice(at, from)}${HOLD}${on.held.length}${HOLD_END}`
    on.held.push({ node: { t: 'math', v: tex, display }, raw })
    at = to
  })
  return read(held + source.slice(at), on)
}

/** The words of runs, marks left out. */
export function inlineText(nodes: readonly Inline[]): string {
  return nodes
    .map((node) => {
      switch (node.t) {
        case 'text':
        case 'code':
        case 'math':
          return node.v
        case 'image':
          return node.alt
        case 'note':
          return ''
        default:
          return inlineText(node.c)
      }
    })
    .join('')
}
