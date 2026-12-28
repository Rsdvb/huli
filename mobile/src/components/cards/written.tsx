// The cards that read from top to bottom: lines of code with a note on the marked ones, and what
// happened when, or a day with its gaps and clashes.

import { useMemo } from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import type { ReplyCard } from '@shared/reply-cards'
import { readCode } from '@shared/reply-cards/read-code'
import {
  agendaLines,
  clockOf,
  isAgenda,
  readMoments,
  timelineTotal,
  type AgendaLine,
  type MomentTone,
} from '@shared/reply-cards/read-times'
import { extensionOf } from '../../ui/session/format'
import { highlight, type Token } from '../../ui/session/highlight'
import { G, Icon } from '../../ui/session/icons'
import { MONO } from '../../ui/session/palette'
import { CardText, NUMBERS, stateColor, TEXT, textWidth, useCard, WaitRows } from './parts'

/** The tokens of each line of the code. */
function tokenLines(tokens: readonly Token[]): Token[][] {
  const lines: Token[][] = [[]]
  for (const { kind, text } of tokens) {
    text.split('\n').forEach((part, i) => {
      if (i > 0) lines.push([])
      if (part) lines.at(-1)!.push({ kind, text: part })
    })
  }
  return lines
}

function Mark(props: { number: number }) {
  const { c, s } = useCard().look.t
  return (
    <View style={[styles.mark, { backgroundColor: s.accentSoft }]}>
      <Text style={[styles.markText, { color: c.accent }]}>{props.number}</Text>
    </View>
  )
}

/** A few lines of code, and under them what each marked one is for. */
export function Code(props: { card: ReplyCard }) {
  const { card } = props
  const { c, s } = useCard().look.t
  const { lines, notes } = useMemo(() => readCode(card), [card])
  const language =
    card.set.lang ?? card.set.language ?? (card.set.file ? extensionOf(card.set.file) : '')
  const colored = useMemo(() => {
    const tokens = highlight(lines.map(({ text }) => text).join('\n'), language)
    return tokens && tokenLines(tokens)
  }, [lines, language])
  return (
    <View style={styles.code}>
      <View style={[styles.lines, { backgroundColor: s.code }]}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.linesIn}
        >
          <View>
            {lines.map(({ text, mark }, i) => (
              <View key={i} style={styles.codeLine}>
                <Text style={[styles.lineNumber, { color: c.textTertiary }]}>{i + 1}</Text>
                <Text style={[styles.mono, { color: c.text }]}>
                  {colored?.[i]
                    ? colored[i].map((token, k) =>
                        token.kind === 'plain' ? (
                          token.text
                        ) : (
                          <Text key={k} style={{ color: s.syntax[token.kind] }}>
                            {token.text}
                          </Text>
                        ),
                      )
                    : text || ' '}
                </Text>
                {mark !== undefined ? <Mark number={mark} /> : null}
              </View>
            ))}
          </View>
        </ScrollView>
      </View>
      {notes.map(({ mark, text }, i) => (
        <View key={i} style={styles.note}>
          <Mark number={mark} />
          <View style={styles.fill}>
            <CardText text={text} />
          </View>
        </View>
      ))}
    </View>
  )
}

function spanText(minutes: number): string {
  const [hours, rest] = [Math.floor(minutes / 60), Math.round(minutes % 60)]
  return hours === 0 ? `${rest} 分钟` : rest === 0 ? `${hours} 小时` : `${hours} 小时 ${rest} 分`
}

/** What stands beside the title: how long it was down or took, or how full the day is. */
export function timelineAside(card: ReplyCard): string | null {
  const total = timelineTotal(card)
  if (!total) return null
  const span = spanText(total.minutes)
  return total.kind === 'agenda'
    ? `${total.count} 件，共 ${span}`
    : total.kind === 'down'
      ? `断了 ${span}`
      : `共 ${span}`
}

export function Timeline(props: { card: ReplyCard }) {
  const { card } = props
  const { look } = useCard()
  const { c } = look.t
  if (isAgenda(card)) return <Agenda card={card} />
  const moments = readMoments(card)
  const times = Math.min(110, Math.max(36, ...moments.map(({ time }) => textWidth(time, 12.5))) + 2)
  const color = (tone: MomentTone) => (tone ? stateColor(tone, look.t) : c.textTertiary)
  const last = moments.length - 1
  return (
    <View>
      {moments.map((moment, i) => (
        <View key={i} style={styles.moment}>
          <Text
            style={[TEXT.small, NUMBERS, styles.time, { width: times, color: c.textSecondary }]}
          >
            {moment.time}
          </Text>
          <View style={styles.rail}>
            <View style={[styles.dot, { backgroundColor: color(moment.tone) }]} />
            {i < last ? (
              <View
                style={[styles.railLine, { backgroundColor: moment.hurt ? c.danger : c.border }]}
              />
            ) : null}
          </View>
          <View style={[styles.fill, i < last && styles.momentGap]}>
            <CardText text={moment.what} style={TEXT.name} />
            {moment.detail ? <CardText text={moment.detail} quiet style={TEXT.detail} /> : null}
          </View>
        </View>
      ))}
      {card.done ? null : <WaitRows count={3 - moments.length} />}
    </View>
  )
}

function Agenda(props: { card: ReplyCard }) {
  const { card } = props
  const lines = agendaLines(card)
  return (
    <View style={styles.agenda}>
      {lines.map((line, i) => (
        <AgendaRow key={i} line={line} />
      ))}
      {card.done ? null : <WaitRows count={3 - lines.length} height={44} />}
    </View>
  )
}

function AgendaRow(props: { line: AgendaLine }) {
  const { line } = props
  const { c, s } = useCard().look.t
  const small = [TEXT.small, { color: c.textTertiary }]
  if (line.kind === 'now') {
    return (
      <View style={styles.now}>
        <Text style={[TEXT.small, NUMBERS, styles.hour, { color: c.danger, fontWeight: '600' }]}>
          {clockOf(line.at)}
        </Text>
        <View style={[styles.nowLine, { backgroundColor: c.danger }]} />
      </View>
    )
  }
  if (line.kind === 'gap') {
    return (
      <View style={styles.slotRow}>
        <View style={styles.hour} />
        <Text style={small}>{`空 ${spanText(line.minutes)}`}</Text>
      </View>
    )
  }
  const { slot } = line
  const hour = [TEXT.small, NUMBERS, styles.hour, { color: c.textSecondary }]
  if (line.kind === 'free') {
    return (
      <View style={styles.slotRow}>
        <Text style={hour}>{clockOf(slot.from)}</Text>
        <View style={styles.fill}>
          <CardText
            text={`空 ${spanText(slot.to - slot.from)}${slot.detail ? ` · ${slot.detail}` : ''}`}
            quiet
            style={TEXT.detail}
          />
        </View>
      </View>
    )
  }
  const on = line.when === 'now'
  return (
    <View style={[styles.slotRow, line.when === 'past' && styles.past]}>
      <View style={styles.hour}>
        <Text style={[TEXT.small, NUMBERS, { color: c.textSecondary }]}>{clockOf(slot.from)}</Text>
        {slot.to > slot.from ? (
          <Text style={[TEXT.small, NUMBERS, { color: c.textTertiary }]}>{clockOf(slot.to)}</Text>
        ) : null}
      </View>
      <View
        style={[
          styles.slot,
          // A longer slot is taller, within reason.
          { minHeight: Math.min(92, 40 + Math.max(0, slot.to - slot.from - 30) * 0.32) },
          { backgroundColor: on ? s.accentSoft : c.fill },
        ]}
      >
        <View style={[styles.slotEdge, { backgroundColor: on ? c.accent : c.tint }]} />
        <CardText text={slot.what} style={TEXT.name} />
        {slot.detail ? <CardText text={slot.detail} quiet style={TEXT.detail} /> : null}
        {on ? (
          <Text style={[TEXT.small, { color: c.accent }]}>{`还有 ${spanText(line.left)}`}</Text>
        ) : line.clash ? (
          <View style={styles.clash}>
            <Icon icon={G.warning} size={12} color={c.warning} />
            <Text style={[TEXT.small, { color: c.warning }]}>和上一个撞了</Text>
          </View>
        ) : line.state ? (
          <Text style={small}>{line.state}</Text>
        ) : null}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1, minWidth: 0 },
  code: { gap: 10 },
  lines: { borderRadius: 10, overflow: 'hidden' },
  linesIn: { paddingVertical: 9, paddingRight: 12 },
  codeLine: { flexDirection: 'row', alignItems: 'center', minHeight: 20 },
  lineNumber: {
    width: 32,
    paddingRight: 10,
    textAlign: 'right',
    fontFamily: MONO,
    fontSize: 11,
    lineHeight: 20,
  },
  mono: { fontFamily: MONO, fontSize: 12.5, lineHeight: 20 },
  mark: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    marginHorizontal: 6,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  markText: { fontSize: 11, lineHeight: 14, fontWeight: '700' },
  note: { flexDirection: 'row', gap: 4, alignItems: 'flex-start' },
  moment: { flexDirection: 'row', gap: 8 },
  momentGap: { paddingBottom: 14 },
  time: { paddingTop: 2.5 },
  rail: { width: 10, alignItems: 'center' },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 6 },
  railLine: { flex: 1, width: 1.5, marginTop: 4, marginBottom: -2 },
  agenda: { gap: 8 },
  slotRow: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  past: { opacity: 0.55 },
  hour: { width: 40, paddingTop: 2 },
  slot: {
    flex: 1,
    minWidth: 0,
    borderRadius: 9,
    paddingLeft: 13,
    paddingRight: 10,
    paddingVertical: 7,
    gap: 2,
    overflow: 'hidden',
  },
  slotEdge: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 3 },
  clash: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  now: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  nowLine: { flex: 1, height: 1.5, borderRadius: 1 },
})
