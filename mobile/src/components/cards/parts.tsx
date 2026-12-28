// What the cards of replies share: the place each stands in, its text, states, buttons, and the
// rows still to come while the agent writes it.

import { createContext, useContext, type ReactNode } from 'react'
import { Pressable, StyleSheet, Text, View, type TextStyle } from 'react-native'
import { stateOf, withoutMark, type CardState } from '@shared/reply-cards'
import type { CardMemory } from '../../ui/session/cards'
import { G, Icon, type IconSpec } from '../../ui/session/icons'
import type { Look } from '../../ui/session/look'
import type { SessionTokens } from '../../ui/session/palette'
import { PressScale } from '../../ui/session/Press'
import { Spinner } from '../../ui/StepMarks'
import { Para } from '../MarkdownRuns'

export interface CardPlace {
  look: Look
  /** The room inside the card's frame. */
  width: number
  memory: CardMemory
  remember(change: Partial<CardMemory>): void
  /** Sends the user's answer and folds the card to `shown`; null where the card only shows. */
  send: ((text: string, shown: string) => void) | null
}

export const CardContext = createContext<CardPlace | null>(null)

export function useCard(): CardPlace {
  const place = useContext(CardContext)
  if (!place) throw new Error('A card is drawn outside its frame')
  return place
}

/** A card's sizes of text, a step under the reply's own. */
export const TEXT = {
  title: { fontSize: 15.5, lineHeight: 22, fontWeight: '600' },
  name: { fontSize: 14.5, lineHeight: 20, fontWeight: '500' },
  body: { fontSize: 14, lineHeight: 20 },
  detail: { fontSize: 13, lineHeight: 18.5 },
  small: { fontSize: 12, lineHeight: 16 },
} as const satisfies Record<string, TextStyle>

export const NUMBERS: TextStyle = { fontVariant: ['tabular-nums'] }

/** A cell's inline Markdown, as a reply draws it. */
export function CardText(props: { text: string; style?: TextStyle; quiet?: boolean }) {
  const { look } = useCard()
  const { c } = look.t
  return (
    <Para
      single
      text={props.text}
      look={look}
      style={{
        ...TEXT.body,
        color: props.quiet ? c.textSecondary : c.text,
        ...props.style,
      }}
    />
  )
}

export function stateColor(state: CardState, { c }: SessionTokens): string {
  return state === 'ok'
    ? c.success
    : state === 'bad'
      ? c.danger
      : state === 'warn'
        ? c.warning
        : state === 'run'
          ? c.accent
          : c.textTertiary
}

const STATE_ICON: Record<Exclude<CardState, 'run'>, IconSpec> = {
  ok: G.done,
  bad: G.failed,
  warn: G.warning,
  wait: G.todo,
}
const STATE_WORD: Record<CardState, string> = {
  ok: '通过',
  bad: '失败',
  warn: '要留意',
  run: '进行中',
  wait: '等待',
}

export function StateIcon(props: { state: CardState; size?: number }) {
  const { look } = useCard()
  const size = props.size ?? 16
  const color = stateColor(props.state, look.t)
  return (
    <View accessible accessibilityLabel={STATE_WORD[props.state]}>
      {props.state === 'run' ? (
        <Spinner size={size} color={color} />
      ) : (
        <Icon icon={STATE_ICON[props.state]} size={size} color={color} />
      )}
    </View>
  )
}

/** A cell that names a state, with its icon; any other cell as text. */
export function StateCell(props: { text: string }) {
  const state = stateOf(props.text)
  if (!state) return <CardText text={props.text} />
  return (
    <View style={styles.state}>
      <StateIcon state={state} size={15} />
      <View style={styles.shrink}>
        <CardText text={withoutMark(props.text)} />
      </View>
    </View>
  )
}

const WAIT_WIDTHS = ['62%', '48%', '71%', '40%'] as const

/** The rows still to come, which hold their place so the card does not jump as they arrive. */
export function WaitRows(props: { count: number; height?: number }) {
  const { look } = useCard()
  if (props.count < 1) return null
  return Array.from({ length: props.count }, (_, i) => (
    <View key={i} style={{ height: props.height ?? 36, justifyContent: 'center' }}>
      <View
        style={{
          height: 11,
          borderRadius: 6,
          width: WAIT_WIDTHS[i % WAIT_WIDTHS.length]!,
          backgroundColor: look.t.c.skeleton,
        }}
      />
    </View>
  ))
}

/** Rows with a hairline between them. */
export function Rows(props: { children: readonly ReactNode[]; gap?: number }) {
  const { look } = useCard()
  const shown = props.children.filter((child) => child !== null && child !== false)
  return (
    <View>
      {shown.map((child, i) => (
        <View
          key={i}
          style={[
            { paddingVertical: props.gap ?? 9 },
            i > 0 && {
              borderTopColor: look.t.c.border,
              borderTopWidth: StyleSheet.hairlineWidth,
            },
          ]}
        >
          {child}
        </View>
      ))}
    </View>
  )
}

/** Opens and closes the rest of a list. */
export function More(props: { more: string }) {
  const { look, memory, remember } = useCard()
  const { c } = look.t
  const open = memory.all === true
  return (
    <Pressable
      onPress={() => remember({ all: !open })}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      style={styles.more}
    >
      <Icon icon={open ? G.up : G.down} size={11} color={c.tint} />
      <Text style={[TEXT.detail, { color: c.tint, fontWeight: '500' }]}>
        {open ? '收起' : props.more}
      </Text>
    </Pressable>
  )
}

/** 「建议」 beside the option the agent would take. */
export function Suggested() {
  const { look } = useCard()
  const { c, s } = look.t
  return <Text style={[styles.tag, { color: c.accent, backgroundColor: s.accentSoft }]}>建议</Text>
}

/** The row under a card that waits for the user: a hint, then what they can press. */
export function CardFoot(props: { hint?: string; children?: ReactNode }) {
  return (
    <View style={styles.foot}>
      {props.hint ? <CardText text={props.hint} quiet style={TEXT.detail} /> : null}
      <View style={styles.buttons}>{props.children}</View>
    </View>
  )
}

export function CardButton(props: {
  label: string
  quiet?: boolean
  disabled?: boolean
  onPress(): void
}) {
  const { c } = useCard().look.t
  return (
    <PressScale
      scale={0.97}
      disabled={props.disabled}
      onPress={props.onPress}
      hitSlop={{ top: 3, bottom: 3 }}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!props.disabled }}
      style={[
        styles.button,
        {
          backgroundColor: props.quiet ? c.fillStrong : c.accent,
          opacity: props.disabled ? 0.45 : 1,
        },
      ]}
    >
      <Text
        style={[styles.buttonText, { color: props.quiet ? c.text : c.onAccent }]}
        numberOfLines={1}
      >
        {props.label}
      </Text>
    </PressScale>
  )
}

/** The square or round mark of an option. */
export function Tick(props: { on: boolean; many: boolean }) {
  const { c } = useCard().look.t
  return (
    <View
      style={[
        styles.tick,
        {
          borderRadius: props.many ? 5.5 : 10,
          borderColor: props.on ? c.accent : c.borderStrong,
          backgroundColor: props.on ? c.accent : undefined,
        },
      ]}
    >
      {props.on ? (
        props.many ? (
          <Icon icon={G.check} size={11} color={c.onAccent} weight="bold" strokeWidth={3} />
        ) : (
          <View style={[styles.dot, { backgroundColor: c.onAccent }]} />
        )
      ) : null}
    </View>
  )
}

/** The names of a chart's series, with the numbers of the point pointed at where it has one. */
export function Legend(props: {
  items: readonly { name: string; color: string; value?: string }[]
  at?: string
}) {
  const { c } = useCard().look.t
  return (
    <View style={styles.legend}>
      {props.items.map(({ name, color, value }) => (
        <View key={name} style={styles.legendItem}>
          <View style={[styles.legendMark, { backgroundColor: color }]} />
          <Text style={[TEXT.small, { color: c.textSecondary }]}>{name}</Text>
          {value !== undefined ? (
            <Text style={[TEXT.small, NUMBERS, { color: c.text, fontWeight: '600' }]}>{value}</Text>
          ) : null}
        </View>
      ))}
      {props.at ? <Text style={[TEXT.small, { color: c.textTertiary }]}>{props.at}</Text> : null}
    </View>
  )
}

/** Room for characters as wide as Chinese ones and half as much for others; there is no measuring. */
export function textWidth(text: string, size: number): number {
  let units = 0
  for (const ch of text) {
    units += ch.charCodeAt(0) > 0x2e80 ? 1 : /[A-Z%@mwMW]/.test(ch) ? 0.72 : 0.57
  }
  return units * size
}

const hexOf = (color: string): [number, number, number] => {
  const value = Number.parseInt(color.slice(1, 7), 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

/** `part` of `color` over `under`, both written as #rrggbb. */
export function blend(color: string, under: string, part: number): string {
  const [a, b] = [hexOf(color), hexOf(under)]
  const mixed = a.map((value, i) => Math.round(value * part + b[i]! * (1 - part)))
  return `#${mixed.map((value) => value.toString(16).padStart(2, '0')).join('')}`
}

const RAMP = [1, 0.7, 0.46, 0.28]

/** The color of a series: its own while there are few, else steps of one. */
export function seriesColor(index: number, count: number, { c }: SessionTokens): string {
  return count > 4
    ? blend(c.series[0]!, c.surface, RAMP[index % RAMP.length]!)
    : c.series[index % c.series.length]!
}

/** A step of one color, deeper the lower the rank. */
export function rampColor(rank: number, { c }: SessionTokens): string {
  return blend(c.series[0]!, c.surface, RAMP[rank % RAMP.length]!)
}

const styles = StyleSheet.create({
  state: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  shrink: { flexShrink: 1 },
  more: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingTop: 8, minHeight: 32 },
  tag: {
    fontSize: 11,
    lineHeight: 16,
    fontWeight: '600',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
    overflow: 'hidden',
  },
  foot: { gap: 10, paddingTop: 12 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 },
  button: {
    minHeight: 38,
    borderRadius: 19,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    maxWidth: '100%',
  },
  buttonText: { fontSize: 14.5, fontWeight: '600' },
  tick: {
    width: 20,
    height: 20,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  legend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 14,
    rowGap: 4,
    paddingBottom: 8,
  },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  legendMark: { width: 9, height: 9, borderRadius: 3 },
})
