// Huli: how the phone reads what agents write: formulas, footnotes, folded sections, alerts and the
// marks of other tools, the same text cut into parts, and a file's own ways.

import { describe, expect, it } from 'vitest'
import {
  inline,
  parseBlocks,
  splitReply,
  streamBlocks,
  type Block,
  type Settled,
} from '../src/ui/session/markdown'
import { flowed, withFrontMatter, withReferences } from '../src/ui/session/markdownFile'
import { inlineText } from '../src/ui/session/markdownInline'
import { plainText } from '../src/ui/session/plainText'
import { texShape } from '../src/ui/session/texShape'

const lines = (...text: string[]): string => text.join('\n')
const kinds = (source: string): string[] => parseBlocks(source).map((block) => block.kind)

describe('parseBlocks', () => {
  it('reads formulas on lines of their own, however they are fenced', () => {
    expect(parseBlocks('$$\nx^2\n$$')).toEqual([{ kind: 'math', tex: 'x^2', open: false }])
    expect(parseBlocks('\\[ a + b \\]')).toMatchObject([{ kind: 'math', open: false }])
    expect(parseBlocks('\\begin{aligned}\na &= b\n\\end{aligned}')).toMatchObject([
      { kind: 'math', tex: '\\begin{aligned}\na &= b\n\\end{aligned}' },
    ])
    // Still being written.
    expect(parseBlocks('$$\nx^2')).toMatchObject([{ kind: 'math', open: true }])
  })

  it('leaves money and code out of formulas', () => {
    expect(inline('from $5 to $10')).toEqual([{ t: 'text', v: 'from $5 to $10' }])
    expect(inline('`$x$`')).toEqual([{ t: 'code', v: '$x$' }])
    expect(kinds('```\n$$\nx\n$$\n```')).toEqual(['code'])
  })

  it('keeps emphasis out of the TeX of a formula', () => {
    expect(inline('$a_1 * b_2 * c$ and *d*')).toEqual([
      { t: 'math', v: 'a_1 * b_2 * c', display: false },
      { t: 'text', v: ' and ' },
      { t: 'em', c: [{ t: 'text', v: 'd' }] },
    ])
  })

  it('reads alerts, folded sections, footnotes and an SVG written into the text', () => {
    expect(parseBlocks('> [!WARNING]\n> Careful')).toEqual([
      { kind: 'quote', alert: 'warning', blocks: [{ kind: 'para', text: 'Careful' }] },
    ])
    expect(parseBlocks('<details>\n<summary>More</summary>\n\n- one\n\n</details>')).toMatchObject([
      { kind: 'details', summary: 'More', open: false, blocks: [{ kind: 'list' }] },
    ])
    expect(parseBlocks('Said[^1].\n\n[^1]: By whom.')).toEqual([
      { kind: 'para', text: 'Said[^1].' },
      { kind: 'note', label: '1', blocks: [{ kind: 'para', text: 'By whom.' }] },
    ])
    expect(parseBlocks('<svg viewBox="0 0 1 1">\n\n<g/></svg>')).toMatchObject([
      { kind: 'code', lang: 'svg', open: false },
    ])
  })

  it('shows nothing for a comment or a tag that only places what it holds', () => {
    expect(parseBlocks('<!-- a -->\n<h1 align="center">\n\nName\n\n</h1>')).toEqual([
      { kind: 'para', text: 'Name' },
    ])
  })
})

describe('inline', () => {
  const read = (source: string) => inlineText(inline(source))

  it('reads tags, entities and short codes as what they stand for', () => {
    expect(inline('H<sub>2</sub>O')).toEqual([
      { t: 'text', v: 'H' },
      { t: 'sub', c: [{ t: 'text', v: '2' }] },
      { t: 'text', v: 'O' },
    ])
    expect(read('a &lt; b &amp; c<br>d')).toBe('a < b & c\nd')
    expect(read(':rocket: at 10:30:45, not `:rocket:`')).toBe('\u{1f680} at 10:30:45, not :rocket:')
  })

  it('leaves a type parameter and an unknown code alone', () => {
    expect(read('Map<string, T> and :no_such_code:')).toBe('Map<string, T> and :no_such_code:')
  })
})

describe('a long reply', () => {
  const long = lines(
    ...Array.from({ length: 60 }, (_, i) =>
      [
        `## Part ${i}`,
        `Some words about ${i}, long enough to fill a line of the screen and then some more.`,
        '',
        i % 5 === 0 ? '$$\nx\n\ny\n$$' : '- one\n- two',
        '',
        i % 7 === 0 ? '<details><summary>More</summary>\n\ninside\n\n</details>' : 'end',
        '',
      ].join('\n'),
    ),
  )

  it('is cut without a change to what it reads as, and never inside a formula or a fold', () => {
    const { parts } = splitReply(long)
    expect(parts.length).toBeGreaterThan(3)
    expect(parts.map((part) => part.text).join('')).toBe(long)
    const apart = parts.flatMap((part) => parseBlocks(part.text))
    const count = (blocks: Block[], kind: string) => blocks.filter((b) => b.kind === kind).length
    for (const kind of ['math', 'details', 'heading']) {
      expect(count(apart, kind)).toBe(count(parseBlocks(long), kind))
    }
  })

  it('reads the same while it is written as once it is whole', () => {
    const settled: { current: Settled | null } = { current: null }
    for (let at = 0; at < long.length; at += 97) streamBlocks(long.slice(0, at), settled)
    expect(streamBlocks(long, settled)).toEqual(parseBlocks(long))
  })
})

describe('a Markdown file', () => {
  it('shows the YAML before its text as code, and keeps a rule that is none', () => {
    expect(withFrontMatter('---\ntitle: A\n---\n# B')).toBe('```yaml\ntitle: A\n```\n\n# B')
    expect(withFrontMatter('---\n\ntext\n\n---\n')).toBe('---\n\ntext\n\n---\n')
  })

  it('writes in the addresses its links name elsewhere', () => {
    const source = lines(
      'See [the docs][d], [D] and ![shot][s], not `[the docs][d]` or [x][none] or [d](own).',
      '',
      '```',
      '[d]: inside code',
      '```',
      '[D]: https://a.test/docs "Docs"',
      '[s]: ./s.png',
    )
    const read = withReferences(source)
    expect(read).toContain('[the docs](https://a.test/docs), [D](https://a.test/docs)')
    expect(read).toContain('![shot](./s.png), not `[the docs][d]` or [x][none] or [d](own).')
    expect(read).toContain('[d]: inside code')
    expect(read).not.toContain('"Docs"')
  })

  it('leaves text without definitions, and footnotes, as they are', () => {
    const source = 'a [b][c]\n\n[^1]: note'
    expect(withReferences(source)).toBe(source)
  })

  it('runs the lines of a paragraph together, but where they ask for a new one', () => {
    expect(flowed('one\ntwo  \nthree\\\nfour')).toBe('one two\nthree\nfour')
    expect(flowed('\u4e00\u884c\n\u63a5\u7740\nend')).toBe('\u4e00\u884c\u63a5\u7740 end')
    const [para] = parseBlocks('one  \ntwo  ')
    expect(para).toEqual({ kind: 'para', text: 'one  \ntwo' })
  })
})

describe('plainText', () => {
  it('gives the words a reply shows', () => {
    const reply = lines(
      '# Title',
      'Some **bold** and `a*b*c`, $x^2$ and [a link](https://a.test)[^1].',
      '',
      '> [!NOTE]',
      '> Said.',
      '',
      '1. first',
      '   ```py',
      '   __init__(1)',
      '   ```',
      '2. second',
      '   - [x] done',
      '',
      '| a | b |',
      '|---|---|',
      '| 1 | **2** |',
      '',
      '[^1]: Why.',
    )
    expect(plainText(reply)).toBe(
      lines(
        'Title',
        '',
        'Some bold and a*b*c, x^2 and a link.',
        '',
        'Said.',
        '',
        '1. first',
        '   __init__(1)',
        '2. second',
        '   - [x] done',
        '',
        'a\tb',
        '1\t2',
        '',
        '[1] Why.',
      ),
    )
  })

  it('gives a card and a review as what they say', () => {
    const card = lines(
      '```ui stats',
      'title: Week',
      '| Name | Value |',
      '|---|---|',
      '| Asked | 12 |',
      '```',
    )
    expect(plainText(card)).toBe('Week\n\nName\tValue\nAsked\t12')
    const review = lines(
      '```kite-review',
      '{"summary":"Good.","findings":[{"severity":"high","title":"No check","body":"It fails.","file":"src/a.ts","start":12,"end":12}]}',
      '```',
    )
    expect(plainText(review)).toContain('Good.')
    expect(plainText(review)).not.toContain('"severity"')
  })
})

describe('texShape', () => {
  it('lays out what a formula draws in thousandths of an em, its own fractions flipped', () => {
    const shape = texShape({
      kind: 'svg',
      attributes: { viewBox: '0 -800 1200 1000' },
      children: [
        {
          kind: 'g',
          attributes: { transform: 'scale(1,-1)' },
          children: [{ kind: 'path', attributes: { d: 'M0 0L100 0L100 200Z' } }],
        },
      ],
    })
    expect(shape).toMatchObject({ width: 1200, height: 800, depth: 200 })
    expect(shape!.layers).toHaveLength(1)
    expect(shape!.layers[0]!.d).toContain('-200')
  })

  it('is none without a picture to read', () => {
    expect(texShape({ kind: 'g' })).toBeNull()
  })
})
