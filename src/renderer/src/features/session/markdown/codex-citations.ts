// A remark plugin for Codex's citations: of files, `:codex-file-citation{path="..." line_range_start=3}`,
// and of web search sources, `\uE200cite\uE202turn0search1\uE202turn0view0\uE201`.

import { codexCitation, CODEX_CITATION, WEB_CITATION } from '@shared/codex-citations'

interface MdNode {
  type: string
  value?: string
  url?: string
  children?: MdNode[]
}

// Their text is the link's own words, or code, which stays as written.
const SKIP = new Set(['link', 'linkReference', 'inlineCode', 'code', 'html', 'definition'])

function split(source: string): MdNode[] | null {
  const text = source.replace(WEB_CITATION, '')
  const out: MdNode[] = []
  let last = 0
  for (const match of text.matchAll(CODEX_CITATION)) {
    const cited = codexCitation(match[1]!)
    if (!cited) continue
    const at = match.index
    if (at > last) out.push({ type: 'text', value: text.slice(last, at) })
    out.push({ type: 'link', url: cited.url, children: [{ type: 'text', value: cited.name }] })
    last = at + match[0].length
  }
  if (out.length === 0) return text === source ? null : text ? [{ type: 'text', value: text }] : []
  if (last < text.length) out.push({ type: 'text', value: text.slice(last) })
  return out
}

/** Turns Codex's file citations in a reply's text into links to the file, and drops its web ones. */
export function codexCitations() {
  const visit = (node: MdNode): void => {
    if (!node.children || SKIP.has(node.type)) return
    node.children = node.children.flatMap((child) => {
      if (child.type === 'text' && child.value) return split(child.value) ?? [child]
      visit(child)
      // A paragraph of citations alone is left empty.
      return child.type === 'paragraph' && child.children?.length === 0 ? [] : [child]
    })
  }
  return visit
}
