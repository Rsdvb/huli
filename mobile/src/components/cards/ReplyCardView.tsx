// A card of an agent's reply: a fenced `ui <card>` block, drawn as the desktop draws it
// (src/renderer/src/features/session/reply-cards) in the phone's own controls. It is drawn while
// its block is written, row by row. A card that cannot be drawn is its table, and what holds no
// table is its text, so nothing the agent wrote is lost. One that was answered folds to a line.

import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import {
  isReplyCardKind,
  parseReplyCard,
  replyCardMarkdown,
  replyCardName,
  type ReplyCard,
} from '@shared/reply-cards'
import { WAITS } from '@shared/reply-cards/answered'
import { chartOf, draftBody, hasNumbers, readFiles, withUnits } from '@shared/reply-cards/readers'
import {
  rememberCard,
  sendFromCard,
  useCardAnswer,
  useCardHost,
  useCardMemory,
  type CardMemory,
} from '../../ui/session/cards'
import { textKey } from '../../ui/session/disclosure'
import { copyText } from '../../ui/session/feedback'
import { G, Icon, type IconSpec } from '../../ui/session/icons'
import type { Look } from '../../ui/session/look'
import { Ask, Choice, Draft, Form, Todo, tickedOf } from './asks'
import { Chart, Stats } from './charts'
import {
  Checks,
  DiffCount,
  Facts,
  Files,
  Gallery,
  Links,
  Points,
  Steps,
  stepsDone,
  Usage,
} from './lists'
import { Page } from './page'
import {
  CardContext,
  CardText,
  NUMBERS,
  StateIcon,
  TEXT,
  useCard,
  WaitRows,
  type CardPlace,
} from './parts'
import { Compare, DataTable } from './tables'
import { Code, Timeline, timelineAside } from './written'

const PADDING = 14

export function ReplyCardView(props: {
  /** What stands after `ui` on the fence's first line. */
  meta: string
  source: string
  open: boolean
  look: Look
}) {
  const { meta, source, open, look } = props
  const name = replyCardName(meta)
  const card = useMemo(() => parseReplyCard(name, source, !open), [name, source, open])
  // The reply it stands in, whose next message may answer it (Markdown's `anchors`).
  const entryId = look.scope
  const key = `${entryId}\n${name}\n${textKey(source)}`
  const host = useCardHost()
  const memory = useCardMemory(key)
  const answer = useCardAnswer(card, entryId, memory, host)
  const remember = useCallback((change: Partial<CardMemory>) => rememberCard(key, change), [key])
  const framed = card.type !== 'stats' || memory.view === 'table'
  const [box, setBox] = useState(look.width)
  const width = Math.max(120, box - (framed ? 2 * (PADDING + StyleSheet.hairlineWidth) : 0))
  const place = useMemo<CardPlace>(
    () => ({
      look,
      width,
      memory,
      remember,
      send: host ? (text, shown) => sendFromCard(host, key, text, shown) : null,
    }),
    [look, width, memory, remember, host, key],
  )
  const { c } = look.t
  if (card.text && card.text.length === 0 && !card.set.title) return null
  const folded = answer !== null && !memory.open && card.done
  return (
    <CardContext value={place}>
      <View
        onLayout={(event) => setBox(event.nativeEvent.layout.width)}
        style={
          framed ? [styles.frame, { backgroundColor: c.surface, borderColor: c.border }] : null
        }
      >
        {card.text ? (
          <Written card={card} />
        ) : folded ? (
          <Settled card={card} answer={answer} onOpen={() => remember({ open: true })} />
        ) : (
          <>
            <Head card={card} onFold={answer !== null ? () => remember({ open: false }) : null} />
            <Body card={card} />
            {card.set.note && !WAITS.has(card.type) ? (
              <View style={styles.note}>
                <CardText text={card.set.note} quiet style={TEXT.detail} />
              </View>
            ) : null}
          </>
        )}
      </View>
    </CardContext>
  )
}

/** What a finished block that holds no table says. */
function Written(props: { card: ReplyCard }) {
  const { card } = props
  return (
    <View style={styles.written}>
      {card.set.title ? <CardText text={card.set.title} style={TEXT.title} /> : null}
      {card.text!.map((line, i) => (
        <CardText key={i} text={line.replace(/^#+\s+/, '')} />
      ))}
    </View>
  )
}

function titleOf(card: ReplyCard): string | undefined {
  if (card.set.title) return card.set.title
  if (!card.done) return undefined
  switch (card.type) {
    case 'files':
      return `改了 ${readFiles(card).length} 个文件`
    case 'todo':
      return `要你做的 ${card.rows.length} 件事`
    case 'draft':
      return card.set.subject
    case 'app':
      return '小程序'
    default:
      return undefined
  }
}

/** A card the user answered, in one line. */
function Settled(props: { card: ReplyCard; answer: string; onOpen(): void }) {
  const { card, answer } = props
  const { c } = useCard().look.t
  return (
    <Pressable
      onPress={props.onOpen}
      accessibilityRole="button"
      accessibilityState={{ expanded: false }}
      style={styles.settled}
    >
      <View style={styles.settledIcon}>
        <StateIcon state={answer === '' ? 'wait' : 'ok'} size={16} />
      </View>
      <View style={styles.fill}>
        {titleOf(card) ? (
          <Text style={[TEXT.detail, { color: c.textSecondary }]} numberOfLines={1}>
            {titleOf(card)}
          </Text>
        ) : null}
        <Text style={[TEXT.name, { color: c.text }]} numberOfLines={2}>
          {answer || '没有回答'}
        </Text>
      </View>
      <Icon icon={G.down} size={12} color={c.textTertiary} />
    </Pressable>
  )
}

/** What stands at the right of the title. */
function Aside(props: { card: ReplyCard }): ReactNode {
  const { card } = props
  const { look, memory } = useCard()
  const text = (words: string | null) =>
    words ? (
      <Text style={[TEXT.small, NUMBERS, styles.aside, { color: look.t.c.textSecondary }]}>
        {words}
      </Text>
    ) : null
  if (card.type === 'code') return text(card.set.file ?? null)
  if (!card.done) return null
  switch (card.type) {
    case 'steps':
      return text(stepsDone(card))
    case 'files': {
      const files = readFiles(card)
      return (
        <DiffCount
          added={files.reduce((sum, file) => sum + file.added, 0)}
          removed={files.reduce((sum, file) => sum + file.removed, 0)}
        />
      )
    }
    case 'timeline':
      return text(timelineAside(card))
    case 'gallery':
      return text(card.rows.length > 1 ? `${card.rows.length} 张` : null)
    case 'todo':
      return text(`${tickedOf(card, memory).length} / ${card.rows.length}`)
    default:
      return null
  }
}

const NO_TOOLS: ReadonlySet<string> = new Set([...WAITS, 'app'])

function Head(props: { card: ReplyCard; onFold: (() => void) | null }) {
  const { card, onFold } = props
  const { look, memory, remember } = useCard()
  const { c } = look.t
  const title = titleOf(card)
  const tools = card.done && !NO_TOOLS.has(card.type)
  const views =
    tools &&
    (((card.type === 'chart' || card.type === 'stats') && card.head !== null && hasNumbers(card)) ||
      (card.type === 'table' && chartOf(card) !== null))
  const shows = memory.view ?? (card.type === 'table' ? 'table' : 'chart')
  return (
    <View style={[styles.head, !title && !tools && !onFold && card.done && styles.gone]}>
      <View style={styles.fill}>
        {title ? (
          <CardText text={title} style={TEXT.title} />
        ) : card.done ? null : (
          <WaitRows count={1} height={22} />
        )}
      </View>
      <Aside card={card} />
      {views ? (
        <Tool
          icon={shows === 'chart' ? G.queue : G.layers}
          label={shows === 'chart' ? '看数据' : '看图'}
          onPress={() => remember({ view: shows === 'chart' ? 'table' : 'chart' })}
          color={c.textTertiary}
        />
      ) : null}
      {tools ? (
        <Tool
          icon={G.copy}
          label="复制"
          onPress={() =>
            void copyText(
              card.type === 'code' && card.raw
                ? card.raw.trim()
                : card.type === 'draft'
                  ? draftBody(card)
                  : replyCardMarkdown(card),
            )
          }
          color={c.textTertiary}
        />
      ) : null}
      {onFold ? <Tool icon={G.up} label="收起" onPress={onFold} color={c.textTertiary} /> : null}
    </View>
  )
}

function Tool(props: { icon: IconSpec; label: string; color: string; onPress(): void }) {
  return (
    <Pressable
      onPress={props.onPress}
      hitSlop={{ top: 12, bottom: 12, left: 6, right: 6 }}
      accessibilityRole="button"
      accessibilityLabel={props.label}
      style={({ pressed }) => [styles.tool, { opacity: pressed ? 0.5 : 1 }]}
    >
      <Icon icon={props.icon} size={14} color={props.color} />
    </Pressable>
  )
}

function Body(props: { card: ReplyCard }): ReactNode {
  const { card } = props
  const { look, memory } = useCard()
  switch (card.type) {
    case 'chart':
      if (card.rows.length > 0 && !hasNumbers(card)) return <DataTable card={card} plain />
      return memory.view === 'table' ? (
        <DataTable card={withUnits(card)} plain />
      ) : (
        <Chart card={card} />
      )
    case 'stats':
      return memory.view === 'table' ? <DataTable card={card} plain /> : <Stats card={card} />
    case 'table': {
      const chart = memory.view === 'chart' ? chartOf(card) : null
      return chart ? <Chart card={chart} /> : <DataTable card={card} />
    }
    case 'checks':
      return <Checks card={card} />
    case 'steps':
      return <Steps card={card} />
    case 'compare':
      return <Compare card={card} />
    case 'points':
      return <Points card={card} />
    case 'facts':
      return <Facts card={card} />
    case 'usage':
      return <Usage card={card} />
    case 'links':
      return <Links card={card} />
    case 'files':
      return <Files card={card} />
    case 'timeline':
      return <Timeline card={card} />
    case 'gallery':
      return <Gallery card={card} />
    case 'code':
      return <Code card={card} />
    case 'choice':
      return <Choice card={card} />
    case 'ask':
      return <Ask card={card} />
    case 'form':
      return <Form card={card} />
    case 'todo':
      return <Todo card={card} />
    case 'draft':
      return <Draft card={card} />
    case 'app':
      return <Page card={card} />
    default:
      return (
        <View>
          <DataTable card={card} plain />
          {card.done && !isReplyCardKind(card.type) && card.type.includes('/') ? (
            <Text style={[TEXT.small, styles.market, { color: look.t.c.textTertiary }]}>
              {`这是市场卡片「${card.type}」，手机上按表格显示`}
            </Text>
          ) : null}
        </View>
      )
  }
}

const styles = StyleSheet.create({
  frame: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    padding: PADDING,
  },
  fill: { flex: 1, minWidth: 0 },
  written: { gap: 6 },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingBottom: 11 },
  gone: { display: 'none' },
  aside: { paddingTop: 3, maxWidth: '45%' },
  tool: { height: 22, justifyContent: 'center' },
  note: { paddingTop: 11 },
  settled: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  settledIcon: { width: 18, alignItems: 'center' },
  market: { paddingTop: 8 },
})
