// Huli: what the plan's pill and its panel count and show of the agent's steps.

import type { PlanEntry } from '@shared/thread'

export type PlanItems = PlanEntry['items']

export function planCounts(items: PlanItems): { done: number; doing: number } {
  let done = 0
  let doing = 0
  for (const { status } of items) {
    if (status === 'completed') done++
    else if (status === 'in_progress') doing++
  }
  return { done, doing }
}

/**
 * How many finished steps at the start of a long plan fold into one line, so what is being done
 * shows without a scroll. The last finished one stays, to read on from.
 */
export function foldedSteps(items: PlanItems): number {
  const lead = items.findIndex((item) => item.status !== 'completed')
  return items.length > 6 && lead > 3 ? lead - 1 : 0
}

/** The plan as a Markdown task list. */
export function planText(items: PlanItems): string {
  return items
    .map((item) => `- [${item.status === 'completed' ? 'x' : ' '}] ${item.content}`)
    .join('\n')
}
