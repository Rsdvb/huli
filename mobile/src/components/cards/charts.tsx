// The cards of figures: tiles with their trend, and charts. A chart carries its numbers beside its
// marks; a tap on a line, a column or a dot shows the numbers of that point instead.

import { useId, useState, type ReactNode } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import Svg, {
  Circle,
  Defs,
  G,
  Line,
  LinearGradient,
  Path,
  Rect,
  Stop,
  Text as Label,
} from 'react-native-svg'
import { markOf, toNumber, type ReplyCard } from '@shared/reply-cards'
import { figureOf, toneOf, trendOf } from '@shared/reply-cards/read-figures'
import {
  changeOf,
  column,
  curve,
  focusOf,
  namesOfRows,
  one,
  seriesOf,
  showNumber,
  ticks,
  type Point,
  type Series,
} from '@shared/reply-cards/series'
import { haptic } from '../../ui/session/feedback'
import {
  blend,
  CardText,
  Legend,
  NUMBERS,
  rampColor,
  seriesColor,
  stateColor,
  TEXT,
  textWidth,
  useCard,
  WaitRows,
} from './parts'

/** Two to four figures, a tile each; one with a trend carries it along its foot. */
export function Stats(props: { card: ReplyCard }) {
  const { card } = props
  const { look, width } = useCard()
  const { c } = look.t
  const waiting = card.done ? 0 : Math.max(0, 3 - card.rows.length)
  const across = width > 520 ? Math.min(4, Math.max(2, card.rows.length)) : 2
  const gap = 8
  const alone = card.rows.length === 1 && card.done
  const tile = alone ? width : Math.floor((width - gap * (across - 1)) / across)
  const box = {
    minWidth: tile,
    flexGrow: 1,
    flexBasis: tile,
    borderColor: c.border,
    backgroundColor: c.surface,
  }
  return (
    <View style={[styles.tiles, { gap }]}>
      {card.rows.map((row, i) => {
        const { before, figure, after } = figureOf(row[1] ?? '')
        const change = row[2] ?? ''
        const tone = toneOf(change)
        const trend = trendOf(row[3])
        return (
          <View key={i} style={[styles.tile, box]}>
            <Text style={[TEXT.small, { color: c.textSecondary }]} numberOfLines={2}>
              {row[0]}
            </Text>
            <Text
              style={[styles.figure, NUMBERS, { color: c.text }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.6}
            >
              {before ? <Text style={styles.unit}>{before}</Text> : null}
              {figure}
              {after ? <Text style={styles.unit}>{` ${after}`}</Text> : null}
            </Text>
            {change ? (
              <CardText
                text={change}
                quiet
                style={{
                  ...TEXT.small,
                  ...(tone ? { color: stateColor(tone, look.t), fontWeight: '500' } : {}),
                }}
              />
            ) : null}
            {trend.length > 0 ? <Trend values={trend} loud={tone !== undefined} /> : null}
          </View>
        )
      })}
      {Array.from({ length: waiting }, (_, i) => (
        <View key={`wait-${i}`} style={[styles.tile, box]}>
          <WaitRows count={2} height={22} />
        </View>
      ))}
    </View>
  )
}

function Trend(props: { values: readonly number[]; loud: boolean }) {
  const { c } = useCard().look.t
  const { values } = props
  const id = useId()
  const [low, high] = [Math.min(...values), Math.max(...values)]
  // Small changes stay small: only a real one fills the height.
  const flat = high - low < Math.abs(high) * 0.2
  const line = curve(
    values.map((value, i) => [
      (i * 200) / (values.length - 1),
      flat ? 20 - ((value - low) / (high || 1)) * 24 : 34 - ((value - low) / (high - low)) * 28,
    ]),
  )
  const color = props.loud ? c.tint : c.textTertiary
  return (
    <View style={styles.trend}>
      <Svg width="100%" height={34} viewBox="0 0 200 40" preserveAspectRatio="none">
        <Defs>
          <LinearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={color} stopOpacity={0.22} />
            <Stop offset="1" stopColor={color} stopOpacity={0} />
          </LinearGradient>
        </Defs>
        <Path d={`${line}L200 40L0 40Z`} fill={`url(#${id})`} />
        <Path
          d={line}
          fill="none"
          stroke={color}
          strokeWidth={1.75}
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      </Svg>
    </View>
  )
}

export function Chart(props: { card: ReplyCard }) {
  const { card } = props
  switch (card.set.kind) {
    case 'line':
    case 'area':
      return <Lines card={card} />
    case 'column':
    case 'stacked':
      return <Columns card={card} />
    case 'share':
    case 'pie':
    case 'donut':
      return <Share card={card} />
    case 'scatter':
      return <Scatter card={card} />
    default:
      return card.head || card.done ? <Bars card={card} /> : <WaitRows count={3} />
  }
}

/** Values side by side as bars that lie, each name over its bar so long ones have room. */
function Bars(props: { card: ReplyCard }) {
  const { card } = props
  const { look } = useCard()
  const { c } = look.t
  const series = seriesOf(card)
  const names = namesOfRows(card)
  const show = showNumber(card)
  const all = series.flatMap(({ values }) => values.filter(Number.isFinite).map(Math.abs))
  const top = Math.max(1e-9, ...all)
  const part = (value: number) => (Number.isFinite(value) ? Math.abs(value) / top : 0)
  const focus = focusOf(card, names)
  const before = series.length === 2 ? series.find(({ name }) => name === card.set.base) : undefined
  const waiting = card.done ? null : <WaitRows count={3 - card.rows.length} />

  if (before) {
    return (
      <BeforeAfter
        card={card}
        before={before}
        after={series.find((one) => one !== before)!}
        names={names}
        part={part}
      >
        {waiting}
      </BeforeAfter>
    )
  }
  if (series.length < 2) {
    const values = series[0]?.values ?? []
    return (
      <View style={styles.bars}>
        {names.map((name, i) => {
          const quiet = focus !== null && focus !== name
          return (
            <View key={i} style={styles.bar}>
              <View style={styles.barHead}>
                <Text style={[TEXT.detail, styles.fill, { color: c.text }]}>{name}</Text>
                <Text style={[TEXT.detail, NUMBERS, styles.strong, { color: c.text }]}>
                  {show(values[i]!)}
                </Text>
              </View>
              <Track part={part(values[i]!)} color={quiet ? c.fillStrong : c.series[0]!} />
            </View>
          )
        })}
        {waiting}
      </View>
    )
  }
  return (
    <View>
      <Legend
        items={series.map(({ name }, i) => ({
          name,
          color: seriesColor(i, series.length, look.t),
        }))}
      />
      <View style={styles.bars}>
        {names.map((name, i) => (
          <View key={i} style={styles.bar}>
            <Text style={[TEXT.detail, styles.strong, { color: c.text }]}>{name}</Text>
            {series.map(({ name: of, values }, k) => (
              <View key={of} style={styles.many}>
                <View style={styles.fill}>
                  <Track part={part(values[i]!)} color={seriesColor(k, series.length, look.t)} />
                </View>
                <Text style={[TEXT.small, NUMBERS, styles.manyValue, { color: c.textSecondary }]}>
                  {show(values[i]!)}
                </Text>
              </View>
            ))}
          </View>
        ))}
        {waiting}
      </View>
    </View>
  )
}

function Track(props: { part: number; color: string }) {
  const { c } = useCard().look.t
  return (
    <View style={[styles.track, { backgroundColor: c.fill }]}>
      <View
        style={[
          styles.trackBar,
          {
            width: `${(props.part * 100).toFixed(2)}%` as `${number}%`,
            backgroundColor: props.color,
          },
        ]}
      />
    </View>
  )
}

/** One track for each name: the pale bar is what it was, the blue one what it is now. */
function BeforeAfter(props: {
  card: ReplyCard
  before: Series
  after: Series
  names: readonly string[]
  part: (value: number) => number
  children: ReactNode
}) {
  const { card, before, after, names, part } = props
  const { look } = useCard()
  const { c } = look.t
  const show = showNumber(card)
  const pale = c.fillStrong
  return (
    <View>
      <Legend
        items={[
          { name: before.name, color: pale },
          { name: after.name, color: c.series[0]! },
        ]}
      />
      <View style={styles.bars}>
        {names.map((name, i) => {
          const change = changeOf(before.values[i]!, after.values[i]!, card.set.unit)
          return (
            <View key={i} style={styles.bar}>
              <View style={styles.barHead}>
                <Text style={[TEXT.detail, styles.fill, { color: c.text }]}>{name}</Text>
                <Text style={[TEXT.detail, NUMBERS, { color: c.textTertiary }]}>
                  {`${show(before.values[i]!)} → `}
                  <Text style={[styles.strong, { color: c.text }]}>{show(after.values[i]!)}</Text>
                </Text>
                {change ? (
                  <Text
                    style={[
                      TEXT.small,
                      NUMBERS,
                      {
                        color: change.tone ? stateColor(change.tone, look.t) : c.textSecondary,
                        fontWeight: '600',
                      },
                    ]}
                  >
                    {change.text || '持平'}
                  </Text>
                ) : null}
              </View>
              <View style={styles.pair}>
                <Track part={part(before.values[i]!)} color={pale} />
                <Track part={part(after.values[i]!)} color={c.series[0]!} />
              </View>
            </View>
          )
        })}
        {props.children}
      </View>
    </View>
  )
}

const REST = /^(?:其他|其它|其余|その他|기타|other|rest|remaining|misc)/i
const DEEP = [1, 0.72, 0.52, 0.36, 0.22]

/** One whole split into parts: deeper the larger, with what is left over in gray. */
function Share(props: { card: ReplyCard }) {
  const { card } = props
  const { c } = useCard().look.t
  const show = showNumber(card)
  const names = namesOfRows(card)
  const values = card.rows.map((row) => Math.max(0, toNumber(row[1]) || 0))
  const sum = values.reduce((total, value) => total + value, 0) || 1
  const ranked = values
    .map((_, i) => i)
    .filter((i) => !REST.test(names[i]!))
    .sort((a, b) => values[b]! - values[a]!)
  const color = (i: number) => {
    const deep = DEEP[ranked.indexOf(i)]
    return deep === undefined ? c.fillStrong : blend(c.series[0]!, c.surface, deep)
  }
  const percent = (i: number) => {
    const exact = (values[i]! / sum) * 100
    return exact > 0 && exact < 1 ? '<1%' : `${Math.round(exact)}%`
  }
  return (
    <View style={styles.shares}>
      <View style={styles.whole}>
        {values.map((value, i) => (
          <View key={i} style={{ flexGrow: value, flexBasis: 0, backgroundColor: color(i) }} />
        ))}
      </View>
      {names.map((name, i) => (
        <View key={i} style={styles.share}>
          <View style={[styles.shareMark, { backgroundColor: color(i) }]} />
          <Text style={[TEXT.body, styles.fill, { color: c.text }]}>{name}</Text>
          <Text style={[TEXT.detail, NUMBERS, { color: c.textSecondary }]}>{show(values[i]!)}</Text>
          <Text style={[TEXT.body, NUMBERS, styles.percent, { color: c.text }]}>{percent(i)}</Text>
        </View>
      ))}
      {card.done ? null : <WaitRows count={3 - card.rows.length} />}
    </View>
  )
}

const HEIGHT = 190
const heightOf = (card: ReplyCard, usual: number): number =>
  Math.min(360, Number(card.set.height) || usual)
const TICK = 10.5

/** The plot itself, which answers a tap with the place across it. */
function Plot(props: {
  width: number
  height: number
  label: string
  onAt: (x: number, y: number) => void
  children: ReactNode
}) {
  return (
    <Pressable
      onPress={(event) => {
        haptic.pick()
        props.onAt(event.nativeEvent.locationX, event.nativeEvent.locationY)
      }}
      accessibilityRole="image"
      accessibilityLabel={props.label}
    >
      <Svg width={props.width} height={props.height} pointerEvents="none">
        {props.children}
      </Svg>
    </Pressable>
  )
}

/** A chart's title and its numbers, for a reader that cannot see it. */
function spoken(card: ReplyCard, names: readonly string[], series: readonly Series[]): string {
  const show = showNumber(card)
  const said = series.map(
    ({ name, values }) =>
      `${series.length > 1 ? `${name}：` : ''}${names
        .map((at, i) => `${at} ${show(values[i]!)}`)
        .slice(0, 24)
        .join('，')}`,
  )
  return [card.set.title ?? '图表', ...said].join('。')
}

/** Lines across the plot, each with its number standing on it at the left edge. */
function Grid(props: {
  marks: readonly number[]
  y: (value: number) => number
  width: number
  show: (value: number) => string
}) {
  const { c } = useCard().look.t
  return props.marks.map((mark) => {
    const y = props.y(mark)
    return (
      <G key={mark}>
        <Line
          x1={0}
          x2={props.width}
          y1={y}
          y2={y}
          stroke={mark === 0 ? c.borderStrong : c.border}
          strokeWidth={mark === 0 ? 1 : StyleSheet.hairlineWidth}
        />
        {mark !== 0 ? (
          <Label x={0} y={y - 4} fontSize={TICK} fill={c.textTertiary}>
            {props.show(mark)}
          </Label>
        ) : null}
      </G>
    )
  })
}

/** The names under a plot, as many as fit, always with the last one. */
function Names(props: {
  names: readonly string[]
  x: (index: number) => number
  right: number
  y: number
  at: number | null
}) {
  const { c } = useCard().look.t
  const { names, x, right, at } = props
  const n = names.length
  const widest = Math.max(...names.map((name) => textWidth(name, TICK))) + 14
  const span = Math.abs(x(n - 1) - x(0)) || 1
  const step = Math.max(1, Math.ceil((n - 1) / Math.max(1, Math.floor(span / widest))))
  return names.map((name, i) => {
    const half = textWidth(name, TICK) / 2
    // The point tapped shows its own name, and the ones it would run into make room.
    if (at !== null ? i !== at && Math.abs(x(i) - x(at)) < widest : false) return null
    if (i !== at && (n - 1 - i) % step !== 0) return null
    return (
      <Label
        key={i}
        x={Math.max(half, Math.min(right - half, x(i)))}
        y={props.y}
        fontSize={TICK}
        textAnchor="middle"
        fill={i === at ? c.text : c.textTertiary}
        fontWeight={i === at ? '600' : '400'}
      >
        {name}
      </Label>
    )
  })
}

function Lines(props: { card: ReplyCard }) {
  const { card } = props
  const { look, width } = useCard()
  const { c } = look.t
  const id = useId()
  const [at, setAt] = useState<number | null>(null)
  const names = namesOfRows(card)
  const series = seriesOf(card)
  const mark = markOf(card.set, names)
  const height = heightOf(card, HEIGHT + (mark ? 14 : 0))
  if (!card.done || names.length === 0 || series.length === 0) return <WaitRows count={4} />

  const show = showNumber(card)
  const n = names.length
  const several = series.length > 1
  const focus = several
    ? focusOf(
        card,
        series.map(({ name }) => name),
      )
    : null
  const drawn = series.map(({ name, values }, i) => {
    const main = focus !== null ? name === focus : !several
    const color =
      focus !== null && !main
        ? c.textTertiary
        : !several || focus !== null
          ? c.series[0]!
          : seriesColor(i, series.length, look.t)
    return { name, values, main, color }
  })
  const limit = card.set.ref
    ? { value: toNumber(card.set.ref), name: card.set.ref.replace(/^\S+\s*/, '') }
    : null
  const all = series.flatMap(({ values }) => values).filter(Number.isFinite)
  const marks = ticks(Math.min(0, ...all), Math.max(...all, limit?.value || 0), 3.6)
  const [low, high] = [marks[0]!, marks.at(-1)!]
  const top = mark ? 34 : 18
  const left =
    Math.max(0, ...marks.filter(Boolean).map((value) => textWidth(show(value), TICK))) + 10
  const right = several ? 10 : textWidth(show(all.at(-1) ?? 0), 12) + 14
  const end = width - right
  const plotHeight = height - top - 24
  const bottom = top + plotHeight
  const y = (value: number) => bottom - ((value - low) / (high - low || 1)) * plotHeight
  const x = (i: number) => left + (n > 1 ? ((end - left) * i) / (n - 1) : (end - left) / 2)
  const points = (values: readonly number[]): Point[] =>
    values.flatMap((value, i) => (Number.isFinite(value) ? [[x(i), y(value)] as const] : []))
  const washed =
    card.set.kind === 'area' || !several || focus !== null
      ? (drawn.find(({ main }) => main) ?? drawn[0]!)
      : null
  const area = washed ? points(washed.values) : []
  // The lines the card is not about lie under the one it is about.
  const layers = [...drawn].sort((a, b) => Number(a.main) - Number(b.main))
  const markAt = mark ? names.indexOf(mark[0]) : -1
  const markWidth = mark ? textWidth(mark[1], 11.5) + 14 : 0
  const lastOf = (values: readonly number[]) => values.findLastIndex(Number.isFinite)
  const nearest = (place: number) =>
    names.reduce((best, _, i) => (Math.abs(x(i) - place) < Math.abs(x(best) - place) ? i : best), 0)
  const only = drawn[0]!
  const onlyAt = at ?? lastOf(only.values)

  return (
    <View>
      {several ? (
        <Legend
          items={drawn.map(({ name, values, color }) => ({
            name,
            color,
            value: show(values[at ?? lastOf(values)] ?? Number.NaN),
          }))}
          {...(at !== null ? { at: names[at]! } : {})}
        />
      ) : null}
      <Plot
        width={width}
        height={height}
        label={spoken(card, names, series)}
        onAt={(place) => {
          const next = nearest(place)
          setAt(next === at ? null : next)
        }}
      >
        <Defs>
          <LinearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={c.series[0]!} stopOpacity={0.2} />
            <Stop offset="1" stopColor={c.series[0]!} stopOpacity={0.02} />
          </LinearGradient>
        </Defs>
        <Grid marks={marks} y={y} width={end} show={show} />
        <Names names={names} x={x} right={width} y={height - 5} at={at} />
        {limit && Number.isFinite(limit.value) ? (
          <>
            <Line
              x1={0}
              x2={end}
              y1={y(limit.value)}
              y2={y(limit.value)}
              stroke={c.danger}
              strokeWidth={1}
              strokeDasharray="4 4"
            />
            <Label x={end} y={y(limit.value) - 5} fontSize={11} textAnchor="end" fill={c.danger}>
              {`${limit.name} ${show(limit.value)}`.trim()}
            </Label>
          </>
        ) : null}
        {mark && markAt >= 0 ? (
          <Marked
            x={x(markAt)}
            end={end}
            bottom={bottom}
            name={mark[1]}
            width={markWidth}
            right={width}
          />
        ) : null}
        {area.length > 1 ? (
          <Path
            d={`${curve(area)}L${one(area.at(-1)![0])} ${one(y(low))}L${one(area[0]![0])} ${one(y(low))}Z`}
            fill={`url(#${id})`}
          />
        ) : null}
        {layers.map(({ name, values, main, color }) => (
          <Path
            key={name}
            d={curve(points(values))}
            fill="none"
            stroke={color}
            strokeWidth={main ? 2.25 : focus !== null ? 1.5 : 2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ))}
        {at !== null ? (
          <Line
            x1={x(at)}
            x2={x(at)}
            y1={top - 8}
            y2={bottom}
            stroke={c.borderStrong}
            strokeWidth={1}
          />
        ) : null}
        {layers.map(({ name, values, color }) => {
          const i = at ?? lastOf(values)
          const value = values[i]
          if (value === undefined || !Number.isFinite(value)) return null
          return <Circle key={name} cx={x(i)} cy={y(value)} r={4} fill={color} />
        })}
        {!several && Number.isFinite(only.values[onlyAt]) ? (
          <PointValue
            text={show(only.values[onlyAt]!)}
            x={x(onlyAt)}
            y={y(only.values[onlyAt]!)}
            right={width}
          />
        ) : null}
      </Plot>
    </View>
  )
}

/** A point's number beside it, on the side that has room. */
function PointValue(props: { text: string; x: number; y: number; right: number }) {
  const { c } = useCard().look.t
  const room = textWidth(props.text, 12) + 10
  const flip = props.x + room > props.right
  return (
    <Label
      x={props.x + (flip ? -9 : 9)}
      y={Math.max(12, flip ? props.y - 8 : props.y + 4)}
      fontSize={12}
      fontWeight="600"
      textAnchor={flip ? 'end' : 'start'}
      fill={c.text}
    >
      {props.text}
    </Label>
  )
}

/** What happened at a point, and the time after it a little darker. */
function Marked(props: {
  x: number
  end: number
  bottom: number
  name: string
  width: number
  right: number
}) {
  const { c } = useCard().look.t
  const { x, end, bottom, name, width, right } = props
  const from = Math.min(Math.max(x - width / 2, 0), right - width)
  return (
    <>
      <Rect x={x} y={22} width={Math.max(0, end - x)} height={bottom - 22} fill={c.fill} />
      <Line x1={x} x2={x} y1={22} y2={bottom} stroke={c.textTertiary} strokeWidth={1} />
      {name !== '' ? (
        <>
          <Rect x={from} y={1} width={width} height={21} rx={6.5} fill={c.fillStrong} />
          <Label
            x={from + width / 2}
            y={15.5}
            fontSize={11.5}
            fontWeight="500"
            textAnchor="middle"
            fill={c.text}
          >
            {name}
          </Label>
        </>
      ) : null}
    </>
  )
}

/** Columns: a few carry their numbers on their heads and need no axis, many go back to one. */
function Columns(props: { card: ReplyCard }) {
  const { card } = props
  const { look, width } = useCard()
  const { c } = look.t
  const [at, setAt] = useState<number | null>(null)
  const height = heightOf(card, HEIGHT)
  const names = namesOfRows(card)
  const series = seriesOf(card)
  if (!card.done || names.length === 0 || series.length === 0) return <WaitRows count={4} />

  const show = showNumber(card)
  const n = names.length
  const stacked = card.set.kind === 'stacked' && series.length > 1
  const value = (s: number, i: number) => {
    const number = series[s]!.values[i]!
    return Number.isFinite(number) ? number : 0
  }
  const sums = names.map((_, i) =>
    stacked
      ? series.reduce((sum, _s, s) => sum + Math.max(0, value(s, i)), 0)
      : Math.max(...series.map((_s, s) => value(s, i))),
  )
  const heads = sums.map((sum) => show(sum).replace(/\s.*$/, ''))
  // A few whose numbers have room over them.
  const few =
    (stacked || series.length === 1) &&
    n * (Math.max(...heads.map((head) => textWidth(head, 11.5))) + 5) < width
  const lowest = stacked
    ? 0
    : Math.min(0, ...series.flatMap((_s, s) => names.map((_, i) => value(s, i))))
  const marks = ticks(lowest, Math.max(0, ...sums), 3.6)
  const [low, high] = few
    ? [lowest, Math.max(...sums, lowest === 0 ? 1e-9 : 0)]
    : [marks[0]!, marks.at(-1)!]
  const focus = focusOf(card, series.length === 1 ? names : series.map(({ name }) => name))
  // The part the card is about, else the one that ends largest, lies at the bottom of the ramp.
  const order = series
    .map((_, s) => s)
    .sort(
      (a, b) =>
        Number(series[b]!.name === focus) - Number(series[a]!.name === focus) ||
        value(b, n - 1) - value(a, n - 1),
    )
  const color = (s: number) =>
    stacked ? rampColor(order.indexOf(s), look.t) : seriesColor(s, series.length, look.t)
  const left = few
    ? 0
    : Math.max(0, ...marks.filter(Boolean).map((mark) => textWidth(show(mark), TICK))) + 12
  const top = few ? 24 : 18
  const plotHeight = height - top - 25 - (lowest < 0 && few ? 16 : 0)
  const band = (width - left) / n
  const x = (i: number) => left + band * (i + 0.5)
  const y = (v: number) => top + plotHeight - ((v - low) / (high - low || 1)) * plotHeight
  const bar = Math.min(46, band * 0.56)
  const group = Math.min(band * 0.86, Math.max(bar, 12 * series.length))
  const each =
    stacked || series.length === 1 ? bar : (group - 2 * (series.length - 1)) / series.length

  return (
    <View>
      {series.length > 1 ? (
        <Legend
          items={series.map(({ name, values }, s) => ({
            name,
            color: color(s),
            value: show(values[at ?? n - 1]!),
          }))}
          at={names[at ?? n - 1]!}
        />
      ) : null}
      <Plot
        width={width}
        height={height}
        label={spoken(card, names, series)}
        onAt={(place) => {
          const next = Math.max(0, Math.min(n - 1, Math.floor((place - left) / band)))
          setAt(next === at ? null : next)
        }}
      >
        {few ? (
          <Line x1={0} x2={width} y1={y(0)} y2={y(0)} stroke={c.borderStrong} strokeWidth={1} />
        ) : (
          <Grid marks={marks} y={y} width={width} show={show} />
        )}
        {names.map((name, i) => {
          let below = 0
          const topmost = series.findLastIndex((_, s) => value(s, i) > 0)
          return (
            <G key={i} opacity={at !== null && at !== i ? 0.45 : 1}>
              {series.map((_, s) => {
                if (stacked) {
                  const base = y(below)
                  below += Math.max(0, value(s, i))
                  const d = column(
                    x(i) - bar / 2,
                    base - (s > 0 ? 2 : 0),
                    y(below),
                    bar,
                    s === topmost ? 6 : 0,
                  )
                  return d ? <Path key={s} d={d} fill={color(s)} /> : null
                }
                const from =
                  series.length === 1 ? x(i) - bar / 2 : x(i) - group / 2 + s * (each + 2)
                const quiet = series.length === 1 && focus !== null && focus !== name
                const d = column(
                  from,
                  y(0),
                  y(value(s, i)),
                  Math.max(2, each),
                  series.length > 1 ? 4 : 6,
                )
                return d ? <Path key={s} d={d} fill={quiet ? c.fillStrong : color(s)} /> : null
              })}
              {few || (series.length === 1 && at === i) ? (
                <Label
                  x={x(i)}
                  y={sums[i]! < 0 ? y(sums[i]!) + 15 : y(sums[i]!) - 7}
                  fontSize={11.5}
                  fontWeight="600"
                  textAnchor="middle"
                  fill={c.text}
                >
                  {heads[i]!}
                </Label>
              ) : null}
            </G>
          )
        })}
        <Names names={names} x={x} right={width} y={height - 5} at={at} />
      </Plot>
    </View>
  )
}

/** Each row as a dot at its two numbers; the one tapped shows its name. */
function Scatter(props: { card: ReplyCard }) {
  const { card } = props
  const { look, width } = useCard()
  const { c } = look.t
  const [at, setAt] = useState<number | null>(null)
  const height = heightOf(card, 226)
  const dots = card.rows
    .map((row) => ({
      name: (row[0] ?? '').replaceAll('`', ''),
      x: toNumber(row[1]),
      y: toNumber(row[2]),
    }))
    .filter((dot) => Number.isFinite(dot.x) && Number.isFinite(dot.y))
  if (!card.done || dots.length === 0) return <WaitRows count={4} />

  const show = showNumber(card)
  const [xs, ys] = [dots.map((dot) => dot.x), dots.map((dot) => dot.y)]
  const across = ticks(Math.min(0, ...xs), Math.max(...xs), 3)
  const up = ticks(Math.min(0, ...ys), Math.max(...ys), 3.6)
  const left = Math.max(0, ...up.filter(Boolean).map((mark) => textWidth(show(mark), TICK))) + 14
  const plotHeight = height - 18 - 42
  const placeOf = (marks: readonly number[], value: number) =>
    (value - marks[0]!) / (marks.at(-1)! - marks[0]! || 1)
  const x = (value: number) => left + placeOf(across, value) * (width - left - 14)
  const y = (value: number) => 18 + plotHeight - placeOf(up, value) * plotHeight
  const focus = focusOf(
    card,
    dots.map(({ name }) => name),
  )
  const shown = at ?? dots.findIndex(({ name }) => name === focus)
  return (
    <Plot
      width={width}
      height={height}
      label={`${card.set.title ?? '图表'}。${dots
        .slice(0, 24)
        .map((dot) => `${dot.name} ${dot.x}、${show(dot.y)}`)
        .join('，')}`}
      onAt={(px, py) => {
        const far = (i: number) => Math.hypot(x(dots[i]!.x) - px, y(dots[i]!.y) - py)
        const next = dots.reduce((best, _, i) => (far(i) < far(best) ? i : best), 0)
        setAt(far(next) > 44 || next === at ? null : next)
      }}
    >
      <Grid marks={up} y={y} width={width} show={show} />
      {across.map((mark) => (
        <Label
          key={mark}
          x={x(mark)}
          y={height - 24}
          fontSize={TICK}
          textAnchor="middle"
          fill={c.textTertiary}
        >
          {mark.toLocaleString('en-US')}
        </Label>
      ))}
      <Label x={width} y={height - 4} fontSize={TICK} textAnchor="end" fill={c.textTertiary}>
        {`${card.head?.[1] ?? ''} →`}
      </Label>
      {dots.map((dot, i) => {
        const loud = shown === i
        const flip = x(dot.x) > width * 0.6
        return (
          <G key={i}>
            {loud ? (
              <Circle cx={x(dot.x)} cy={y(dot.y)} r={10} fill={c.series[0]!} opacity={0.18} />
            ) : null}
            <Circle
              cx={x(dot.x)}
              cy={y(dot.y)}
              r={5}
              fill={c.series[0]!}
              opacity={loud || shown < 0 ? 1 : 0.45}
            />
            {loud ? (
              <Label
                x={x(dot.x) + (flip ? -13 : 13)}
                y={y(dot.y) + 4}
                fontSize={12}
                fontWeight="600"
                textAnchor={flip ? 'end' : 'start'}
                fill={c.text}
              >
                {`${dot.name}  ${show(dot.y)}`}
              </Label>
            ) : null}
          </G>
        )
      })}
    </Plot>
  )
}

const styles = StyleSheet.create({
  tiles: { flexDirection: 'row', flexWrap: 'wrap' },
  tile: {
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 11,
    gap: 3,
    overflow: 'hidden',
  },
  figure: { fontSize: 23, lineHeight: 30, fontWeight: '700' },
  unit: { fontSize: 13, fontWeight: '500' },
  trend: { marginTop: 4, marginHorizontal: -12, marginBottom: -11 },
  fill: { flex: 1, minWidth: 0 },
  strong: { fontWeight: '600' },
  bars: { gap: 12 },
  bar: { gap: 5 },
  barHead: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  track: { height: 10, borderRadius: 5, overflow: 'hidden' },
  trackBar: { height: '100%', borderRadius: 5, minWidth: 2 },
  pair: { gap: 3 },
  many: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  manyValue: { minWidth: 52, textAlign: 'right' },
  shares: { gap: 9 },
  whole: {
    flexDirection: 'row',
    gap: 2,
    height: 22,
    borderRadius: 7,
    overflow: 'hidden',
    marginBottom: 4,
  },
  share: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  shareMark: { width: 10, height: 10, borderRadius: 3 },
  percent: { minWidth: 42, textAlign: 'right', fontWeight: '600' },
})
