import { GFM, parser } from '@lezer/markdown'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { inline, type Inline } from '../../mobile/src/ui/session/markdown'
import {
  cjkPlugin,
  defaultRemarkPluginsNoSingleTilde,
} from '../renderer/src/features/session/markdown/cjk-plugin'
import { TimesSign } from './markdown-times'

/** The text with its emphasis as `<em>` and `<strong>`, by each of the three readers. */
const markdown = parser.configure([GFM, TimesSign])
function lezer(text: string): string {
  let out = ''
  let at = 0
  const flush = (to: number) => {
    out += text.slice(at, to)
    at = to
  }
  const tags: Record<string, string> = { Emphasis: 'em', StrongEmphasis: 'strong' }
  markdown.parse(text).iterate({
    enter(node) {
      if (tags[node.name]) {
        flush(node.from)
        out += `<${tags[node.name]}>`
      }
      if (node.name === 'EmphasisMark') {
        flush(node.from)
        at = node.to
      }
    },
    leave(node) {
      if (!tags[node.name]) return
      flush(node.to)
      out += `</${tags[node.name]}>`
    },
  })
  flush(text.length)
  return out
}

interface MdastNode {
  type: string
  value?: string
  children?: MdastNode[]
}
interface UnifiedProcessor {
  use(plugins: unknown): UnifiedProcessor
  parse(input: string): MdastNode
}
const requireFromStreamdown = createRequire(import.meta.resolve('streamdown'))
const { unified } = requireFromStreamdown('unified') as { unified(): UnifiedProcessor }
const remarkParse = requireFromStreamdown('remark-parse') as { default?: unknown }
const processor = unified()
  .use(remarkParse.default ?? remarkParse)
  .use(cjkPlugin.remarkPluginsBefore)
  .use(defaultRemarkPluginsNoSingleTilde)
  .use(cjkPlugin.remarkPluginsAfter)

function conversation(text: string): string {
  const show = (node: MdastNode): string => {
    const inner = node.value ?? node.children?.map(show).join('') ?? ''
    if (node.type === 'emphasis') return `<em>${inner}</em>`
    return node.type === 'strong' ? `<strong>${inner}</strong>` : inner
  }
  return show(processor.parse(text))
}

const plain = (runs: Inline[]): string =>
  runs
    .map((run) =>
      run.t === 'text' ? run.v : 'c' in run ? `<${run.t}>${plain(run.c)}</${run.t}>` : '',
    )
    .join('')

describe('a star that multiplies', () => {
  it.each([
    ['2/8*0+6/8*1', '2/8*0+6/8*1'],
    ['a*b*c', 'a*b*c'],
    ['2*(a+b)*3 = (a+b)*2*3', '2*(a+b)*3 = (a+b)*2*3'],
    ['2**3**4', '2**3**4'],
    ['*先* 2*3*4', '<em>先</em> 2*3*4'],
    ['5 * 3 与 2*3*4', '5 * 3 与 2*3*4'],
    // Emphasis as it was.
    ['*v2*(beta)', '<em>v2</em>(beta)'],
    ['*v2*3', '<em>v2</em>3'],
    ['**共 8**(说明)', '<strong>共 8</strong>(说明)'],
    ['用**加粗**和*斜体*字', '用<strong>加粗</strong>和<em>斜体</em>字'],
  ])('reads %s alike everywhere', (text, shown) => {
    expect(lezer(text)).toBe(shown)
    expect(conversation(text)).toBe(shown)
    expect(plain(inline(text))).toBe(shown)
  })
})
