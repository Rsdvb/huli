// Huli: Markdown as the words it shows, for the clipboard and for selecting: read by the parser that
// draws it, so formulas, footnotes, tags, citations and the cards agents draw come out as text and
// not as their marks.

import { withoutReplyCards } from '@shared/reply-cards'
import { parseReviewAnswer, REVIEW_BLOCK } from '@shared/review'
import { inline, parseBlocks, type Block } from './markdown'
import { inlineText } from './markdownInline'

const words = (text: string): string => inlineText(inline(text))

const indented = (text: string, by: string): string => text.replace(/\n(?=[^\n])/g, `\n${by}`)

function reviewText(source: string): string {
  const review = parseReviewAnswer(source, '')
  if (!review) return source
  return [
    review.summary ?? '',
    ...review.findings.map((finding) =>
      [`${finding.title} (${finding.path}:${finding.start})`, finding.body]
        .filter((part) => part !== '')
        .join('\n'),
    ),
  ]
    .filter((part) => part !== '')
    .join('\n\n')
}

function blockText(block: Block): string {
  switch (block.kind) {
    case 'heading':
    case 'para':
      return words(block.text)
    case 'code':
      return block.lang === REVIEW_BLOCK ? reviewText(block.text) : block.text
    case 'math':
      return block.tex
    case 'rule':
      return ''
    case 'quote':
      return blocksText(block.blocks)
    case 'details':
      return [words(block.summary), blocksText(block.blocks)].filter((part) => part).join('\n\n')
    case 'note':
      return `[${block.label}] ${blocksText(block.blocks)}`
    case 'table':
      return [block.head, ...block.rows].map((row) => row.map(words).join('\t')).join('\n')
    case 'list':
      return block.items
        .map((item, i) => {
          const mark = block.ordered ? `${block.start + i}. ` : '- '
          const task = item.task === null ? '' : item.task ? '[x] ' : '[ ] '
          return mark + task + indented(blocksText(item.blocks, '\n'), ' '.repeat(mark.length))
        })
        .join('\n')
  }
}

function blocksText(blocks: readonly Block[], between = '\n\n'): string {
  return blocks
    .map(blockText)
    .filter((text) => text !== '')
    .join(between)
}

/** Markdown read as the words it shows: marks, fences and link targets left out. */
export function plainText(markdown: string): string {
  return blocksText(parseBlocks(withoutReplyCards(markdown.replace(/\r\n/g, '\n')))).trim()
}
