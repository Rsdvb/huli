const SERIES_COLORS = ['var(--rc-1)', 'var(--rc-2)', 'var(--rc-3)', 'var(--rc-4)']
const RAMP = ['var(--rc-step-1)', 'var(--rc-step-2)', 'var(--rc-step-3)', 'var(--rc-step-4)']

/** The color of a series: its own while there are few, else steps of one. */
export const colorOf = (index: number, count: number): string =>
  count > SERIES_COLORS.length ? RAMP[index % RAMP.length]! : SERIES_COLORS[index]!
