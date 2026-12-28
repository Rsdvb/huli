import { githubIssueUrl } from '../git'
import type { ReplyCard } from './types'

// The rows of a `links` card: pull requests, issues, pages and sources, and where each leads.

export type LinkKind = 'pull' | 'issue' | 'commit' | 'release' | 'repo' | 'notion' | 'figma' | 'web'
export type LinkState = 'merged' | 'open' | 'draft' | 'closed'

export interface LinkTarget {
  kind: LinkKind
  /** Where it is, in a few characters: `storefront #482`, or the site. */
  place: string
  /** Null for a bare "#12" outside a repository Kettu knows. */
  url: string | null
}

const ADDRESS = /(?:https?:\/\/)?(?:[\w-]+\.)+[a-z]{2,}(?::\d+)?(?:\/[^\s)|]*)?/i
const LOCAL = /https?:\/\/(?:localhost|\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?(?:\/[^\s)|]*)?/i
const STATES: readonly (readonly [RegExp, LinkState])[] = [
  [/^(?:已合并|合并|已修复|修好|已解决|merged|done|fixed|resolved|completed)/i, 'merged'],
  [/^(?:草稿|draft)/i, 'draft'],
  [/^(?:已关闭|关闭|closed|declined)/i, 'closed'],
  [/^(?:开着|打开|待合并|待审|待定|等.*审|open|in.?review|review|ready)/i, 'open'],
]

export const stateOfLink = (cell: string | undefined): LinkState | undefined =>
  STATES.find(([words]) => words.test((cell ?? '').trim()))?.[1]

export function targetOf(
  cell: string,
  repo: { owner: string; repo: string } | null,
): LinkTarget | null {
  const written = /\]\(([^)]+)\)/.exec(cell)?.[1] ?? cell
  const address = (LOCAL.exec(written) ?? ADDRESS.exec(written))?.[0]
  if (!address) {
    const number = /(?:([\w.-]+)\/)?([\w.-]+)?#(\d+)/.exec(cell)
    if (!number) return null
    const [owner, name] = [number[1] ?? repo?.owner, number[2] ?? repo?.repo]
    return {
      kind: 'pull',
      place: `${number[2] ?? ''} #${number[3]}`.trim(),
      url: owner && name ? githubIssueUrl(owner, name, Number(number[3])) : null,
    }
  }
  const url = URL.parse(/^https?:/i.test(address) ? address : `https://${address}`)
  if (!url) return null
  const host = url.host.replace(/^www\./, '')
  const [, name, type, id] = url.pathname.split('/').filter(Boolean)
  if (host === 'github.com' && type) {
    const kind = (
      { pull: 'pull', issues: 'issue', commit: 'commit', releases: 'release' } as const
    )[type]
    const last = url.pathname.split('/').at(-1)
    const at = kind === 'commit' ? id?.slice(0, 7) : kind === 'release' ? last : id && `#${id}`
    return { kind: kind ?? 'repo', place: kind && at ? `${name} ${at}` : name!, url: url.href }
  }
  const kind = /(?:^|\.)notion\.(?:so|site)$/.test(host)
    ? 'notion'
    : /(?:^|\.)figma\.com$/.test(host)
      ? 'figma'
      : host === 'github.com'
        ? 'repo'
        : 'web'
  return { kind, place: host, url: url.href }
}

export interface CardLink {
  name: string
  target: LinkTarget | null
  /** What its state column says, and the state that names. */
  said: string
  state: LinkState | undefined
  detail: string
}

export function readLinks(
  card: ReplyCard,
  repo: { owner: string; repo: string } | null,
): CardLink[] {
  const { rows } = card
  const head = card.head ?? []
  const named = head.findIndex(
    (name, i) => i > 0 && /^(?:链接|地址|网址|url|link|href)/i.test(name),
  )
  const urlColumn =
    named > 0
      ? named
      : head.findIndex(
          (_, i) => i > 0 && rows.length > 0 && rows.every((row) => targetOf(row[i] ?? '', repo)),
        )
  const stateColumn = head.findIndex(
    (_, i) => i > 0 && i !== urlColumn && rows.some((row) => stateOfLink(row[i])),
  )
  return rows.map((row) => {
    const said = stateColumn > 0 ? (row[stateColumn] ?? '') : ''
    return {
      name: (row[0] ?? '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1'),
      target: targetOf((urlColumn > 0 ? row[urlColumn] : row[0]) ?? '', repo),
      said,
      state: stateOfLink(said),
      detail: row
        .filter((cell, c) => c > 0 && c !== urlColumn && c !== stateColumn && cell !== '')
        .join(' · '),
    }
  })
}
