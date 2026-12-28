// Huli: Codex's citations in a reply's text, read by the desktop's Markdown and the phone's: of
// files, `:codex-file-citation{path="..." line_range_start=3}`, and of web search sources,
// `\uE200cite\uE202turn0search1\uE202turn0view0\uE201`.

// The directive, with the optional label in brackets that Codex also writes before its attributes.
export const CODEX_CITATION = /:codex-file-citation(?:\[[^\]\n]*\])?\{([^{}\n]*)\}/g
// Codex's app-server never says which source a web citation's id names, so these are left out,
// with the spaces before them; an unclosed one at the end is one still being written.
export const WEB_CITATION =
  /[ \t]*\uE200cite(?:\uE202[^\uE200\uE201\n]*)?(?:\uE201|$)|[ \t]*\uE200(?:c(?:i(?:te?)?)?)?$/g
const ATTRIBUTE = /([\w-]+)=(?:"([^"]*)"|'([^']*)'|([^\s"'}]+))/g

function line(value: string | undefined): number | null {
  const number = Number(value)
  return Number.isSafeInteger(number) && number > 0 ? number : null
}

/** The file a citation's attributes name, as a link; null when they name no path. */
export function codexCitation(source: string): { url: string; name: string } | null {
  const attributes = new Map<string, string>()
  for (const match of source.matchAll(ATTRIBUTE)) {
    attributes.set(match[1]!, match[2] ?? match[3] ?? match[4] ?? '')
  }
  const path = attributes.get('path')?.trim()
  if (!path) return null
  const start = line(attributes.get('line_range_start'))
  const end = line(attributes.get('line_range_end'))
  const name = path.split(/[\\/]/).filter(Boolean).pop() ?? path
  const lines = start === null ? '' : `:${start}${end !== null && end > start ? `-${end}` : ''}`
  // Only what a link's address cannot hold is escaped, and a Windows drive path keeps its slashes.
  return { url: path.replace(/[%\s?#]/g, encodeURIComponent) + lines, name: name + lines }
}
