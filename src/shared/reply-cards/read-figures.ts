import type { ReplyCard } from './types'
import { LESS_IS_BETTER, toNumber, unitOf } from './values'

// What the cards of figures read out of their tables: stats, usage and compare.

const BETTER =
  /好|快|少了|改善|达标|省|提升|better|faster|improved|fewer|saved|on target|mejor|besser|mieux/i
const WORSE = /差|慢|超|变坏|恶化|worse|slower|over\b|missed|regress|peor|schlechter|pire/i

/** Whether a change says it is for the better or the worse. */
export const toneOf = (change: string) =>
  BETTER.test(change) ? 'ok' : WORSE.test(change) ? 'bad' : undefined

/** The numbers of a trend cell; none for fewer than three. */
export function trendOf(cell: string | undefined): number[] {
  const values = (cell ?? '')
    .split(/[,\s]+/)
    .filter(Boolean)
    .map(Number)
    .filter(Number.isFinite)
  return values.length >= 3 ? values : []
}

/** A value cut into its number and what stands before and after it. */
export function figureOf(value: string): { before: string; figure: string; after: string } {
  const [, before = '', figure = value, after = ''] =
    /^([^\d-]*?)(-?[\d.,]+)\s*(.*)$/s.exec(value) ?? []
  return { before, figure, after }
}

const LIMIT = /^(?:上限|总量|总共|额度|限额|容量|limit|total|max|quota|capacity|of\b)/i
const SCALE: Readonly<Record<string, number>> = {
  B: 1,
  KB: 1e3,
  MB: 1e6,
  GB: 1e9,
  TB: 1e12,
  KIB: 1024,
  MIB: 1024 ** 2,
  GIB: 1024 ** 3,
  TIB: 1024 ** 4,
  K: 1e3,
  M: 1e6,
  万: 1e4,
  亿: 1e8,
}
const FULL = { bad: 90, warn: 75 }

/** How many percent of `limit` are used, across units such as MB of GB. */
function percentOf(used: string, limit: string): number {
  const [a, b] = [toNumber(used), toNumber(limit)]
  if (!Number.isFinite(b) || b === 0) return /%\s*$/.test(used) ? a : Number.NaN
  const [from, to] = [unitOf(used).toUpperCase(), unitOf(limit).toUpperCase()]
  const factor =
    from !== '' && to !== '' && from !== to && SCALE[from] && SCALE[to]
      ? SCALE[from] / SCALE[to]
      : 1
  return ((a * factor) / b) * 100
}

export interface Meter {
  name: string
  /** What is used, without its unit where the limit has the same; empty limit for none said. */
  used: string
  limit: string
  /** NaN where the cells hold none. */
  percent: number
  /** Only what is nearly full has one. */
  level: 'bad' | 'warn' | undefined
  note: string
}

export function readMeters(card: ReplyCard): Meter[] {
  const named = (card.head ?? []).findIndex((name, i) => i > 0 && LIMIT.test(name))
  const limitColumn = named > 0 ? named : 2
  return card.rows.map((row) => {
    const [used, limit] = [row[1] ?? '', row[limitColumn] ?? '']
    const percent = percentOf(used, limit)
    return {
      name: row[0] ?? '',
      used: unitOf(used) === unitOf(limit) ? used.replace(/^([^\d]*[\d.,]+).*$/, '$1') : used,
      limit: Number.isFinite(toNumber(limit)) ? limit : '',
      percent,
      level: percent >= FULL.bad ? 'bad' : percent >= FULL.warn ? 'warn' : undefined,
      note: row
        .filter(
          (cell, c) => c > 1 && c !== limitColumn && cell !== '' && !/^[\d.]+\s*%$/.test(cell),
        )
        .join(' · ')
        // The percentage stands beside the bar already.
        .replace(/^(?:已?占用|已用|used)?\s*约?\s*[\d.]+\s*%\s*[，,。;；:：]\s*(?=\S)/i, ''),
    }
  })
}

/** Cells of a comparison that say yes or no. */
export const YES = /^(?:✓|✔|✅|是|有|支持|可以|能|はい|yes|true|supported)$/i
export const NO = /^(?:×|✗|✘|❌|否|无|不支持|没有|不行|不能|いいえ|no|none|false|—|–|-|n\/a)$/i
export const NO_MARK = /^[×✗✘❌—–-]$/

/** The one smallest value of a row of sizes, times or counts, where less is better. */
export function winner(row: readonly string[]): number {
  const cells = row.slice(1)
  const units = new Set(cells.map(unitOf))
  const values = cells.map(toNumber)
  if (cells.length < 2 || units.size !== 1 || !values.every(Number.isFinite)) return -1
  if (!LESS_IS_BETTER.test([...units][0]!)) return -1
  const least = Math.min(...values)
  return values.filter((value) => value === least).length === 1 ? values.indexOf(least) : -1
}
