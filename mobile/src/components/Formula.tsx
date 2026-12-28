// Formulas in a reply: one in a line of text stands on the text's baseline and breaks with it, one
// on its own is centered, scrolls sideways when it is wider than the reply, and copies its LaTeX.
// TeX that cannot be drawn shows as its source.

import {
  memo,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ComponentRef,
} from 'react'
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native'
import Svg, { Path, Text as SvgText } from 'react-native-svg'
import { ContextMenu } from '../ui/ContextMenu'
import { LongPressView } from '../ui/LongPressView'
import type { MenuNode } from '../ui/menu'
import { copyText } from '../ui/session/feedback'
import { ASCENT, DESCENT, formulaWidth, PAD } from '../ui/session/formulaFit'
import { MONO, useSessionTokens } from '../ui/session/palette'
import { selectText } from '../ui/session/SelectText'
import { drawTex, texTag } from '../ui/session/tex'
import type { TexShape } from '../ui/session/texShape'

/** The drawing alone, `em` points to the em, its baseline `height` from its top. */
const Drawing = memo(function Drawing(props: { shape: TexShape; em: number; color: string }) {
  const { shape, em, color } = props
  const width = shape.width + 2 * PAD
  const height = shape.height + shape.depth + 2 * PAD
  return (
    <Svg
      width={(width * em) / 1000}
      height={(height * em) / 1000}
      viewBox={`${-PAD} ${-shape.height - PAD} ${width} ${height}`}
    >
      {shape.layers.map((layer, i) =>
        layer.stroke === null ? (
          <Path key={i} d={layer.d} fill={layer.color ?? color} />
        ) : (
          <Path
            key={i}
            d={layer.d}
            fill="none"
            stroke={layer.color ?? color}
            strokeWidth={layer.stroke}
          />
        ),
      )}
      {shape.texts.map((text, i) => (
        <SvgText
          key={`t${i}`}
          x={text.x}
          y={text.y}
          fontSize={text.size}
          fill={text.color ?? color}
        >
          {text.text}
        </SvgText>
      ))}
    </Svg>
  )
})

/**
 * How far above the bottom of its line iOS sets a view in text, once one was measured: by the
 * descent of the font it takes the view to have, which is none's or a default one's and never the
 * text's. Read from the first formula drawn, so a system that sets views otherwise is followed.
 */
let drop: number | null = null
const dropChanged = new Set<() => void>()
const onDrop = (listener: () => void) => {
  dropChanged.add(listener)
  return () => dropChanged.delete(listener)
}

/** How far over the place iOS gives it a formula goes to stand on the baseline of its text. */
function useLift(size: number, line: number) {
  const view = useRef<ComponentRef<typeof View>>(null)
  const known = useSyncExternalStore(onDrop, () => drop)
  const asks = Platform.OS === 'ios' && known === null
  useLayoutEffect(() => {
    if (!asks) return
    view.current?.measure((_x, y, _width, height) => {
      const bottom = y + height
      if (drop !== null || !(bottom > 0) || !(line > 0)) return
      const found = Math.ceil((bottom - 0.25) / line) * line - bottom
      drop = found >= 0 && found < line / 3 ? found : 0
      dropChanged.forEach((listener) => listener())
    })
  }, [asks, line])
  if (Platform.OS !== 'ios') return { view, lift: 0 }
  // A line taller than the font has half of what is over below it.
  const baseline = DESCENT * size + (line - (ASCENT + DESCENT) * size) / 2
  return { view, lift: baseline - (known ?? 0) }
}

/**
 * A formula in a line of text. The view stands on the baseline and is as tall as the formula is
 * above it, and what hangs below is drawn past its end, so the line is no taller than it must be.
 */
export function InlineFormula(props: {
  shape: TexShape
  tex: string
  /** Points to the em, and the size and line height of its text, the system's text size counted
   *  in. */
  em: number
  size: number
  line: number
  color: string
}) {
  const { shape, em } = props
  const { view, lift } = useLift(props.size, props.line)
  const above = ((shape.height + PAD) * em) / 1000
  return (
    <View
      ref={view}
      accessible
      accessibilityLabel={`公式 ${props.tex}`}
      style={{ width: formulaWidth(shape, em), height: Math.max(1, above) }}
    >
      <View style={[styles.hang, { top: -lift }]}>
        <Drawing shape={shape} em={em} color={props.color} />
      </View>
    </View>
  )
}

/** A formula on lines of its own. */
export function FormulaBlock(props: {
  tex: string
  /** Still being written, so its source shows. */
  open?: boolean
  em: number
  color: string
}) {
  const { c, s } = useSessionTokens()
  const { tex } = props
  const shape = props.open ? null : drawTex(tex, true)
  const tag = useMemo(() => texTag(tex), [tex])
  const menu = useMemo<MenuNode[]>(
    () => [
      {
        key: 'copy',
        label: '复制 LaTeX',
        icon: 'doc.on.doc',
        onPress: () => void copyText(tex),
      },
      {
        key: 'select',
        label: '选择文本',
        icon: 'character.cursor.ibeam',
        onPress: () => selectText({ text: tex, mono: true }),
      },
    ],
    [tex],
  )
  return (
    <ContextMenu items={menu}>
      {(longPress) => (
        <LongPressView
          onLongPress={longPress}
          delayLongPress={350}
          style={[
            styles.block,
            !shape && [styles.card, { backgroundColor: s.code, borderColor: s.codeBorder }],
          ]}
        >
          <ScrollView
            horizontal
            bounces={false}
            showsHorizontalScrollIndicator={false}
            style={styles.scroll}
            contentContainerStyle={shape ? styles.body : styles.words}
          >
            {shape ? (
              <View accessible accessibilityLabel={`公式 ${tex}`}>
                <Drawing shape={shape} em={props.em} color={props.color} />
              </View>
            ) : (
              <Text style={[styles.source, { color: c.textSecondary }]}>{tex}</Text>
            )}
          </ScrollView>
          {tag && shape ? (
            <Text style={[styles.tag, { color: c.textSecondary }]}>({tag})</Text>
          ) : null}
        </LongPressView>
      )}
    </ContextMenu>
  )
}

const styles = StyleSheet.create({
  hang: { position: 'absolute', left: 0 },
  block: { flexDirection: 'row', alignItems: 'center' },
  card: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  scroll: { flex: 1 },
  body: { flexGrow: 1, justifyContent: 'center', paddingVertical: 4 },
  words: { flexGrow: 1, paddingHorizontal: 12, paddingVertical: 10 },
  source: { fontFamily: MONO, fontSize: 13, lineHeight: 20 },
  tag: { fontSize: 14, paddingLeft: 12, fontVariant: ['tabular-nums'] },
})
