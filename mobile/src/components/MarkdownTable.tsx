// A reply's table, which scrolls sideways when it is wider than the reply.

import { useMemo, useState, type ReactNode } from 'react'
import { ScrollView, StyleSheet, View, type TextStyle } from 'react-native'
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg'
import { formulaWidth, mathEm } from '../ui/session/formulaFit'
import { inline, type Block, type Inline } from '../ui/session/markdown'
import type { Look } from '../ui/session/look'
import { drawTex } from '../ui/session/tex'
import { Para } from './MarkdownRuns'

/** A cell's text size. */
const CELL = 14

// A count, an amount or a measure: an optional sign or currency, digits with separators, a
// fraction, and a short unit such as %, ms, KB or x.
const NUMBER = /^[+\-−±~≈]?\s?[$€£¥]?\d[\d,_\u2009 ]*(?:\.\d+)?\s?(?:%|[a-zA-Zµ]{1,3}|×)?$/

/** The columns whose body cells are all numbers, empty ones aside, that the Markdown leaves unaligned. */
function numericColumns(block: Extract<Block, { kind: 'table' }>): Set<number> {
  const numeric = new Set<number>()
  for (let column = 0; column < block.head.length; column++) {
    if (block.align[column]) continue
    const values = block.rows
      .map((row) =>
        (row[column] ?? '')
          .replace(/[*`_~]/g, '')
          .trim()
          .replace(/^\$([^$]+)\$$/, '$1'),
      )
      .filter((value) => value !== '')
    if (values.length > 0 && values.every((value) => NUMBER.test(value))) numeric.add(column)
  }
  return numeric
}

/** A character's worth of a cell's text, in points. */
const UNIT = 7.6

function unitsOf(nodes: readonly Inline[], look: Look): number {
  let units = 0
  for (const node of nodes) {
    if (node.t === 'math') {
      const shape = drawTex(node.v, false)
      units += shape ? formulaWidth(shape, mathEm(CELL, look.scale)) / UNIT : node.v.length
    } else if ('c' in node) units += unitsOf(node.c, look)
    else {
      const text = node.t === 'image' ? `［图片：${node.alt}］` : node.v
      for (const ch of text) units += ch.charCodeAt(0) > 0x2e80 ? 2 : 1
    }
  }
  return units
}

/** A rough width for a column, from its longest cell; wide characters count twice. */
function columnWidth(texts: string[], look: Look): number {
  let longest = 0
  for (const text of texts) longest = Math.max(longest, unitsOf(inline(text), look))
  return Math.min(260, Math.max(64, longest * UNIT + 24))
}

/** How wide the soft edge is that says a wide table goes on past the box. */
const TABLE_FADE = 24

/** A soft edge of the page's color over a table's side, toward the cells cut off there. */
function TableFade(props: { side: 'left' | 'right'; color: string }) {
  const id = `table-fade-${props.side}`
  return (
    <Svg
      pointerEvents="none"
      width={TABLE_FADE}
      height="100%"
      style={[styles.tableFade, props.side === 'left' ? { left: 0 } : { right: 0 }]}
    >
      <Defs>
        <LinearGradient id={id} x1="0" y1="0" x2="1" y2="0">
          <Stop offset="0" stopColor={props.color} stopOpacity={props.side === 'left' ? 1 : 0} />
          <Stop offset="1" stopColor={props.color} stopOpacity={props.side === 'left' ? 0 : 1} />
        </LinearGradient>
      </Defs>
      <Rect width="100%" height="100%" fill={`url(#${id})`} />
    </Svg>
  )
}

/**
 * Rows as wide as the box, which keep their own width and scroll sideways where that is more, with
 * a soft edge of the color under them on the side that has more.
 */
export function SideScroll(props: { fade: string; children: ReactNode }) {
  const [box, setBox] = useState(0)
  const [content, setContent] = useState(0)
  const [edges, setEdges] = useState({ start: true, end: false })
  const scrolls = box > 0 && content > box + 1
  return (
    <View onLayout={(event) => setBox(event.nativeEvent.layout.width)}>
      <ScrollView
        horizontal
        bounces={scrolls}
        showsHorizontalScrollIndicator={scrolls}
        contentContainerStyle={styles.tableContent}
        onContentSizeChange={(width) => setContent(width)}
        scrollEventThrottle={32}
        onScroll={(event) => {
          const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent
          const start = contentOffset.x <= 1
          const end = contentOffset.x + layoutMeasurement.width >= contentSize.width - 1
          setEdges((was) => (was.start === start && was.end === end ? was : { start, end }))
        }}
      >
        <View style={styles.tableContent}>{props.children}</View>
      </ScrollView>
      {scrolls && !edges.start && <TableFade side="left" color={props.fade} />}
      {scrolls && !edges.end && <TableFade side="right" color={props.fade} />}
    </View>
  )
}

/**
 * A table in its rounded box, whose edges always show: a narrow one fills the width, its columns
 * shared out by their contents; a wider one keeps each column wide enough for its cells and
 * scrolls sideways inside the box, with a soft edge on the side that has more.
 */
export function MarkdownTable(props: { block: Extract<Block, { kind: 'table' }>; look: Look }) {
  const { block, look } = props
  const { c } = look.t
  const widths = useMemo(
    () =>
      block.head.map((h, col) => columnWidth([h, ...block.rows.map((r) => r[col] ?? '')], look)),
    [block, look],
  )
  const numeric = useMemo(() => numericColumns(block), [block])
  const cellStyle = (col: number): TextStyle => ({
    flexBasis: widths[col],
    flexGrow: widths[col],
    flexShrink: 0,
    textAlign: block.align[col] ?? (numeric.has(col) ? 'right' : 'left'),
    fontVariant: numeric.has(col) ? ['tabular-nums'] : [],
    fontSize: CELL,
    lineHeight: 20,
    paddingHorizontal: 10,
    paddingVertical: 8,
  })
  return (
    <View style={[styles.table, { borderColor: c.border }]}>
      <SideScroll fade={c.bg}>
        <View style={[styles.tableRow, { backgroundColor: c.fill }]}>
          {block.head.map((cell, col) => (
            <Para
              key={col}
              text={cell}
              single
              look={look}
              style={{ ...cellStyle(col), fontWeight: '600' }}
            />
          ))}
        </View>
        {block.rows.map((row, r) => (
          <View
            key={r}
            style={[
              styles.tableRow,
              { borderTopColor: c.border, borderTopWidth: StyleSheet.hairlineWidth },
            ]}
          >
            {block.head.map((_, col) => (
              <Para key={col} single text={row[col] ?? ''} look={look} style={cellStyle(col)} />
            ))}
          </View>
        ))}
      </SideScroll>
    </View>
  )
}

const styles = StyleSheet.create({
  table: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 10, overflow: 'hidden' },
  tableContent: { flexGrow: 1 },
  tableFade: { position: 'absolute', top: 0, bottom: 0 },
  tableRow: { flexDirection: 'row' },
})
