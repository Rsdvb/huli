// Huli: the page numbers of the pagination bar under a repository's plugins (plugin-directory.tsx).

export type PaginationToken = number | 'ellipsis-left' | 'ellipsis-right'

/**
 * Builds a compact, fixed-budget (at most 7 slots) sequence of page numbers and ellipses.
 */
export function buildPaginationTokens(currentPage: number, totalPages: number): PaginationToken[] {
  const safeTotal = Math.max(1, Math.floor(totalPages))
  const safeCurrent = Math.min(Math.max(1, Math.floor(currentPage)), safeTotal)
  if (safeTotal <= 7) {
    return Array.from({ length: safeTotal }, (_, idx) => idx + 1)
  }
  if (safeCurrent <= 4) {
    return [1, 2, 3, 4, 5, 'ellipsis-right', safeTotal]
  }
  if (safeCurrent >= safeTotal - 3) {
    return [
      1,
      'ellipsis-left',
      safeTotal - 4,
      safeTotal - 3,
      safeTotal - 2,
      safeTotal - 1,
      safeTotal,
    ]
  }
  return [
    1,
    'ellipsis-left',
    safeCurrent - 1,
    safeCurrent,
    safeCurrent + 1,
    'ellipsis-right',
    safeTotal,
  ]
}
