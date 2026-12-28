// The cards that are tables: the card's own, sorted by a tap on a column's name, and options side by
// side with the suggested one tinted. One wider than the card scrolls sideways inside it.

import type { ReactNode } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import {
  listOf,
  plainCell,
  stateOf,
  toNumber,
  withoutMark,
  type ReplyCard,
} from '@shared/reply-cards'
import { NO, NO_MARK, winner, YES } from '@shared/reply-cards/read-figures'
import { columnKinds } from '@shared/reply-cards/readers'
import { G, Icon } from '../../ui/session/icons'
import { SideScroll } from '../MarkdownTable'
import { CardPicture } from './lists'
import {
  CardText,
  More,
  NUMBERS,
  StateCell,
  Suggested,
  TEXT,
  textWidth,
  useCard,
  WaitRows,
} from './parts'

const CELL = { paddingHorizontal: 10, paddingVertical: 9 } as const
/** The widest a column grows before its words wrap. */
const WIDEST = 220
const NARROWEST = 58

/** How wide each column wants to be, from its longest cell. */
function widthsOf(
  columns: number,
  cells: (column: number) => readonly string[],
  extra: (column: number) => number = () => 0,
) {
  return Array.from({ length: columns }, (_, i) => {
    const longest = Math.max(0, ...cells(i).map((cell) => textWidth(plainCell(cell), 14)))
    return Math.min(WIDEST, Math.max(NARROWEST, longest + 22 + extra(i)))
  })
}

function Grid(props: {
  widths: readonly number[]
  head: readonly ReactNode[]
  rows: readonly (readonly ReactNode[])[]
  /** The columns whose cells stand at the right, as numbers do. */
  right?: (column: number) => boolean
  /** A column tinted from top to bottom. */
  best?: number
}) {
  const { look } = useCard()
  const { c, s } = look.t
  const cell = (column: number, node: ReactNode) => (
    <View
      key={column}
      style={[
        CELL,
        {
          flexBasis: props.widths[column],
          flexGrow: props.widths[column],
          flexShrink: 0,
          justifyContent: 'center',
          alignItems: props.right?.(column) ? 'flex-end' : 'flex-start',
        },
        column === props.best && { backgroundColor: s.accentSoft },
      ]}
    >
      {node}
    </View>
  )
  return (
    // Out to the card's edges, so its lines and its scrolling reach them.
    <View style={styles.bleed}>
      <SideScroll fade={c.surface}>
        <View style={styles.row}>{props.head.map((node, i) => cell(i, node))}</View>
        {props.rows.map((row, r) => (
          <View
            key={r}
            style={[
              styles.row,
              { borderTopColor: c.border, borderTopWidth: StyleSheet.hairlineWidth },
            ]}
          >
            {row.map((node, i) => cell(i, node))}
          </View>
        ))}
      </SideScroll>
    </View>
  )
}

/** The card's table: sorted by a tap on a column's name, with states and bars drawn in it. */
export function DataTable(props: { card: ReplyCard; plain?: boolean }) {
  const { card, plain = false } = props
  const { look, memory, remember } = useCard()
  const { c } = look.t
  if (!card.head) return <WaitRows count={3} height={40} />
  const { head } = card
  const kinds = columnKinds(card, plain ? [] : listOf(card.set.bar))
  const { sort = null } = memory
  const rows = [...card.rows]
  if (sort) {
    const { column, descending } = sort
    const byNumber = kinds[column] === 'number' || kinds[column] === 'bar'
    rows.sort((a, b) => {
      const [x, y] = [a[column] ?? '', b[column] ?? '']
      const order = byNumber
        ? (toNumber(x) || 0) - (toNumber(y) || 0)
        : x.localeCompare(y, 'zh-CN', { numeric: true })
      return descending ? -order : order
    })
  }
  const press = (column: number) =>
    remember({
      sort:
        sort?.column !== column
          ? { column, descending: false }
          : sort.descending
            ? null
            : { column, descending: true },
    })
  const fold = plain ? 0 : Number(card.set.fold) || 0
  const folds = fold > 0 && rows.length > fold
  const shown = folds && !memory.all ? rows.slice(0, fold) : rows
  const tops = kinds.map((kind, i) =>
    kind === 'bar' ? Math.max(...rows.map((row) => Math.abs(toNumber(row[i])) || 0)) || 1 : 1,
  )
  const right = (column: number) => kinds[column] === 'number'
  return (
    <View>
      <Grid
        widths={widthsOf(
          head.length,
          (i) => [head[i]!, ...rows.map((row) => row[i] ?? '')],
          (i) => (kinds[i] === 'state' ? 24 : 14),
        )}
        right={right}
        head={head.map((name, i) => (
          <Pressable
            key={i}
            disabled={!card.done}
            onPress={() => press(i)}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={`按${name}排序`}
            style={styles.name}
          >
            <Text style={[TEXT.small, styles.headText, { color: c.textSecondary }]}>{name}</Text>
            {sort?.column === i ? (
              <Icon icon={sort.descending ? G.down : G.up} size={9} color={c.textSecondary} />
            ) : null}
          </Pressable>
        ))}
        rows={shown.map((row) =>
          head.map((_, i) => {
            const text = row[i] ?? ''
            if (kinds[i] === 'state') return <StateCell key={i} text={text} />
            if (kinds[i] !== 'bar') {
              return (
                <CardText
                  key={i}
                  text={text}
                  style={kinds[i] === 'number' ? { ...NUMBERS, textAlign: 'right' } : {}}
                />
              )
            }
            const part = (Math.abs(toNumber(text)) || 0) / tops[i]!
            return (
              <View key={i} style={styles.barCell}>
                <Text style={[TEXT.body, NUMBERS, { color: c.text }]}>{text}</Text>
                <View style={[styles.track, { backgroundColor: c.track }]}>
                  <View
                    style={{
                      height: '100%',
                      borderRadius: 2,
                      width: `${part * 100}%`,
                      backgroundColor: c.tint,
                    }}
                  />
                </View>
              </View>
            )
          }),
        )}
      />
      {card.done ? null : <WaitRows count={2 - rows.length} height={40} />}
      {folds && card.done ? <More more={`另外 ${rows.length - fold} 行`} /> : null}
    </View>
  )
}

/** Options side by side with the suggested one tinted, or a picture before and after. */
export function Compare(props: { card: ReplyCard }) {
  const { card } = props
  const { look } = useCard()
  const { c } = look.t
  const images = listOf(card.set.images)
  if (images.length >= 2) {
    return (
      <View style={styles.pictures}>
        {(['之前', '之后'] as const).map((name, i) => (
          <View key={name} style={styles.picture}>
            <Text style={[TEXT.small, styles.headText, { color: c.textSecondary }]}>{name}</Text>
            <CardPicture href={images[i]!} name={name} />
          </View>
        ))}
      </View>
    )
  }
  if (!card.head) return <WaitRows count={4} height={40} />
  const { head, rows } = card
  const best = head.indexOf(card.set.best ?? '', 1)
  return (
    <View>
      <Grid
        widths={widthsOf(head.length, (i) => [head[i]!, ...rows.map((row) => row[i] ?? '')])}
        best={best}
        head={head.map((name, i) => (
          <View key={i} style={styles.option}>
            {i > 0 ? <CardText text={name} style={TEXT.name} /> : null}
            {i === best ? <Suggested /> : null}
          </View>
        ))}
        rows={rows.map((row) => {
          const wins = winner(row)
          return head.map((_, i) =>
            i === 0 ? (
              <Text key={i} style={[TEXT.detail, { color: c.textSecondary }]}>
                {plainCell(row[0] ?? '')}
              </Text>
            ) : (
              <CompareCell key={i} text={row[i] ?? ''} wins={wins === i - 1} />
            ),
          )
        })}
      />
      {card.done ? null : <WaitRows count={3 - rows.length} height={40} />}
    </View>
  )
}

function CompareCell(props: { text: string; wins: boolean }) {
  const { text } = props
  const { c } = useCard().look.t
  if (YES.test(text)) {
    return (
      <View accessible accessibilityLabel={withoutMark(text) || '有'}>
        <Icon icon={G.check} size={14} color={c.success} weight="semibold" strokeWidth={2.6} />
      </View>
    )
  }
  if (NO.test(text)) {
    return (
      <Text style={[TEXT.body, { color: c.textTertiary }]} accessibilityLabel={text}>
        {NO_MARK.test(text) ? '—' : text}
      </Text>
    )
  }
  if (stateOf(text) !== null && text.length < 14) return <StateCell text={text} />
  return <CardText text={text} style={props.wins ? { fontWeight: '700' } : {}} />
}

const styles = StyleSheet.create({
  bleed: { marginHorizontal: -4 },
  row: { flexDirection: 'row' },
  name: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  headText: { fontWeight: '600' },
  option: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  barCell: { alignSelf: 'stretch', gap: 4 },
  track: { height: 4, borderRadius: 2, overflow: 'hidden' },
  pictures: { gap: 14 },
  picture: { gap: 6 },
})
