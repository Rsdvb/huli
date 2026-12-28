// Huli: A reply as it is read aloud: its words alone, in pieces short enough for a voice to begin
// at once and to stop between.

import { plainLine } from './plain-line'
import { withoutReplyCards } from './reply-cards'

/** Some voices break off a longer piece. */
const PIECE = 220

const FENCE = /^\s{0,3}(`{3,}|~{3,})/
const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/
const RULE = /^\s{0,3}(?:-\s*){3,}$|^\s{0,3}(?:\*\s*){3,}$/
const IMAGE = /!\[[^\]]*\]\([^)]*\)/g
const ADDRESS = /<?\bhttps?:\/\/[^\s<>()\u3001\u3002\uff0c\uff09]+>?/gi
const TAG = /<\/?[a-z][^<>]*>/gi
// The end of a sentence, with what closes it.
const SENTENCE =
  /[^.!?;\u3002\uff01\uff1f\uff1b]*(?:[.!?;\u3002\uff01\uff1f\uff1b]+["')\]\u201d\u2019\uff09]*|$)/g

/**
 * The words of Markdown to read aloud, with what a card an agent drew says; code blocks, pictures
 * and web addresses are passed over.
 */
export function spokenText(markdown: string): string[] {
  const lines: string[] = []
  let fence: string | null = null
  for (const line of withoutReplyCards(markdown).split('\n')) {
    const mark = FENCE.exec(line)?.[1]
    if (fence !== null) {
      if (mark && mark[0] === fence[0] && mark.length >= fence.length) fence = null
      continue
    }
    if (mark) {
      fence = mark
      continue
    }
    if (TABLE_RULE.test(line) || RULE.test(line)) continue
    const cells = /^\s*\|.*\|\s*$/.test(line)
      ? line.trim().slice(1, -1).split('|').join(', ')
      : line
    const words = plainLine(cells.replace(IMAGE, ' ')).replace(ADDRESS, ' ').replace(TAG, ' ')
    const said = words.replace(/\s+/g, ' ').trim()
    if (/[\p{L}\p{N}]/u.test(said)) lines.push(said)
  }
  return lines.flatMap(pieces)
}

function pieces(line: string): string[] {
  const out: string[] = []
  let piece = ''
  const add = (part: string): void => {
    if (piece && piece.length + part.length > PIECE) {
      out.push(piece.trim())
      piece = ''
    }
    piece += part
  }
  for (const [sentence] of line.matchAll(SENTENCE)) {
    for (let at = 0; at < sentence.length; at += PIECE) add(sentence.slice(at, at + PIECE))
  }
  if (piece.trim()) out.push(piece.trim())
  return out
}

/** The language a voice needs for it: by its script, else `fallback`, the reader's own. */
export function spokenLanguage(text: string, fallback: string): string {
  if (/[\u3040-\u30ff]/.test(text)) return 'ja'
  if (/[\uac00-\ud7af]/.test(text)) return 'ko'
  if (/[\u4e00-\u9fff]/.test(text)) return 'zh'
  const own = fallback.split('-')[0]!.toLowerCase()
  return ['zh', 'ja', 'ko', ''].includes(own) ? 'en' : own
}
