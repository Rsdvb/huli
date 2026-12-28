// Huli: what a Markdown file has that a reply seldom does: YAML before its text, links whose
// addresses stand apart, and lines broken where the writer's editor broke them.

import { regionAfter } from './markdownRegions'

const FRONT_MATTER = /^---[ \t]*\r?\n([A-Za-z_][\w-]*[ \t]*:[\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/

/** YAML before the text, which names its title and the like, as the code it is. */
export function withFrontMatter(text: string): string {
  const match = FRONT_MATTER.exec(text)
  return match ? `\`\`\`yaml\n${match[1]}\n\`\`\`\n\n${text.slice(match[0].length)}` : text
}

const DEFINITION =
  /^ {0,3}\[([^\]^][^\]]*)\]:[ \t]*<?([^\s<>]+)>?(?:[ \t]+(?:"[^"]*"|'[^']*'|\([^)]*\)))?[ \t]*$/
const DEFINED = /^ {0,3}\[[^\]^][^\]]*\]:[ \t]*\S/m
// Code as it stands, a link or picture with its address, or one that names a definition.
const LINKED =
  /(`+)(?:(?!`)[\s\S]|`(?!\1))*?\1|(!?)\[((?:[^[\]\n]|\[[^[\]\n]*\](?:\([^()\n]*\))?)+)\](?:\[([^[\]\n]*)\]|(?![[(:]))/g

const keyOf = (label: string): string => label.trim().replace(/\s+/g, ' ').toLowerCase()

/** Links that name a definition elsewhere in the text, `[docs][1]`, with its address written in. */
export function withReferences(text: string): string {
  if (!DEFINED.test(text)) return text
  const lines = text.split('\n')
  const targets = new Map<string, string>()
  const prose: boolean[] = []
  let region: string | null = null
  lines.forEach((line, i) => {
    const before = region
    region = regionAfter(region, line)
    prose[i] = before === null && region === null
    const found = prose[i] ? DEFINITION.exec(line.replace(/\r$/, '')) : null
    if (!found) return
    const key = keyOf(found[1]!)
    if (!targets.has(key)) targets.set(key, found[2]!)
    lines[i] = ''
  })
  if (targets.size === 0) return text
  const linked = (line: string): string =>
    line.replace(LINKED, (whole, code: string | undefined, mark, label: string, id?: string) => {
      if (code) return whole
      const target = targets.get(keyOf(id || label))
      return target ? `${mark}[${label}](${target})` : whole
    })
  return lines.map((line, i) => (prose[i] && line.includes('[') ? linked(line) : line)).join('\n')
}

const WIDE = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/

/** A paragraph's lines run together, but where two spaces or a `\` ask for a new one. */
export function flowed(text: string): string {
  return text.replace(/( {2,}|\\)?\n[ \t]*/g, (whole, hard: string | undefined, at: number) => {
    if (hard) return '\n'
    // Chinese and Japanese put no space between words.
    const wide = WIDE.test(text[at - 1] ?? '') && WIDE.test(text[at + whole.length] ?? '')
    return wide ? '' : ' '
  })
}
