// A `mermaid` or `svg` block of a reply as the picture it describes: as wide as the reply, or wider
// and scrolled sideways where its words would grow too small, full screen on a tap, its source a
// button away. One that cannot be drawn shows its source and why.

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native'
import { Image } from 'expo-image'
import { ContextMenu } from '../ui/ContextMenu'
import type { MenuNode } from '../ui/menu'
import { textKey, useDisclosure } from '../ui/session/disclosure'
import {
  draw,
  drawnAlready,
  LEAST_ZOOM,
  type Drawing,
  type DrawingKind,
  type DrawingRequest,
} from '../ui/session/drawings'
import { copyText } from '../ui/session/feedback'
import { useSessionTokens } from '../ui/session/palette'
import { PressScale } from '../ui/session/Press'
import { canShareDrawing, DrawingPage, DrawingViewer, PAPER, shareDrawing } from './DrawingViewer'

const NAMES: Record<DrawingKind, string> = { mermaid: '流程图', svg: '图片' }

type Shown = { drawing: Drawing } | { failed: string } | null

function useDrawing(request: DrawingRequest | null): Shown {
  const { kind, source, dark, fit } = request ?? {}
  const key = request ? `${kind}\n${dark}\n${source}` : null
  const [settled, setSettled] = useState<{ key: string; shown: Shown } | null>(null)
  const known = useMemo(
    () => (request ? drawnAlready(request) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  )
  useEffect(() => {
    if (!key || known) return
    let live = true
    draw({ kind: kind!, source: source!, dark: dark!, fit: fit! }).then(
      (drawing) => live && setSettled({ key, shown: { drawing } }),
      (error: unknown) => {
        const failed = error instanceof Error ? error.message : String(error)
        if (live) setSettled({ key, shown: { failed } })
      },
    )
    return () => {
      live = false
    }
    // The width it is drawn for only sets how sharp it is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, known])
  if (known) return { drawing: known }
  return settled && settled.key === key ? settled.shown : null
}

export function DrawnBlock(props: {
  kind: DrawingKind
  source: string
  /** Still being written, so there is nothing whole to draw yet. */
  open: boolean
  /** The block as code. */
  code: ReactNode
}) {
  const { kind, source, open } = props
  const { scheme, c, s } = useSessionTokens()
  const window = useWindowDimensions()
  const [box, setBox] = useState(0)
  const [asCode, setAsCode] = useDisclosure(`drawn-code:${kind}:${textKey(source)}`, false)
  const [viewing, setViewing] = useState(false)
  const request = useMemo<DrawingRequest | null>(
    () =>
      open || asCode || !source.trim()
        ? null
        : { kind, source, dark: scheme === 'dark', fit: Math.min(window.width, 700) - 40 },
    [open, asCode, kind, source, scheme, window.width],
  )
  const shown = useDrawing(request)
  const name = NAMES[kind]

  const toggle = (label: string) => (
    <PressScale
      onPress={() => setAsCode((was) => !was)}
      hitSlop={10}
      accessibilityRole="button"
      style={styles.toggle}
    >
      <Text style={[styles.toggleText, { color: c.textSecondary }]}>{label}</Text>
    </PressScale>
  )

  if (!source.trim() && !open) return props.code
  if (asCode) {
    return (
      <View style={styles.stack}>
        {props.code}
        {open ? null : toggle(`看${name}`)}
      </View>
    )
  }
  if (shown && 'failed' in shown) {
    return (
      <View style={styles.stack}>
        {props.code}
        <Text style={[styles.toggleText, { color: c.textSecondary }]}>
          {`这张${name}画不出来，显示的是原文。${firstLine(shown.failed)}`}
        </Text>
      </View>
    )
  }
  if (!shown) {
    return (
      <View style={[styles.waiting, { backgroundColor: s.code, borderColor: s.codeBorder }]}>
        <ActivityIndicator size="small" color={c.textSecondary} />
        <Text style={[styles.waitingText, { color: c.textSecondary }]}>{`正在画${name}…`}</Text>
        {toggle('看代码')}
      </View>
    )
  }

  const { drawing } = shown
  const paper = drawing.paper && scheme === 'dark'
  const inset = paper ? 12 : 0
  const room = (box || Math.min(window.width, 700) - 40) - 2 * inset
  const zoom = Math.min(1, Math.max(LEAST_ZOOM, room / drawing.width))
  // A picture smaller than the reply stands as large as it says, one far too wide scrolls.
  const width = drawing.width * zoom
  const height = drawing.height * zoom
  const menu: MenuNode[] = [
    {
      key: 'view',
      label: '放大查看',
      icon: 'arrow.up.left.and.arrow.down.right',
      onPress: () => setViewing(true),
    },
    ...(canShareDrawing(drawing)
      ? [
          {
            key: 'share',
            label: '分享图片',
            icon: 'square.and.arrow.up' as const,
            onPress: () => void shareDrawing(drawing),
          },
        ]
      : []),
    {
      key: 'copy',
      label: '复制代码',
      icon: 'doc.on.doc',
      onPress: () => void copyText(source),
    },
  ]
  return (
    <View style={styles.stack} onLayout={(event) => setBox(event.nativeEvent.layout.width)}>
      <ScrollView
        horizontal
        bounces={false}
        showsHorizontalScrollIndicator={width > room + 1}
        style={paper ? { backgroundColor: PAPER, borderRadius: 12 } : undefined}
        contentContainerStyle={[styles.picture, { padding: inset }]}
      >
        <ContextMenu items={menu}>
          {(longPress) => (
            <Pressable
              onPress={() => setViewing(true)}
              {...(longPress ? { onLongPress: longPress, delayLongPress: 350 } : {})}
              accessibilityRole="imagebutton"
              accessibilityLabel={`${name}，点按放大`}
              style={{ width, height }}
            >
              {drawing.uri ? (
                <Image
                  source={{ uri: drawing.uri }}
                  style={styles.fill}
                  contentFit="contain"
                  cachePolicy="memory"
                  recyclingKey={drawing.uri}
                />
              ) : (
                <View style={styles.fill} pointerEvents="none">
                  <DrawingPage drawing={drawing} background={paper ? PAPER : c.bg} />
                </View>
              )}
            </Pressable>
          )}
        </ContextMenu>
      </ScrollView>
      {toggle('看代码')}
      {viewing && (
        <DrawingViewer drawing={drawing} paper={paper} onClose={() => setViewing(false)} />
      )}
    </View>
  )
}

/** The first line of what went wrong, short enough to stand under the code. */
function firstLine(text: string): string {
  const line = text.split('\n')[0]!.trim()
  return line ? `（${line.length > 80 ? `${line.slice(0, 79)}…` : line}）` : ''
}

const styles = StyleSheet.create({
  stack: { gap: 6 },
  fill: { flex: 1 },
  picture: { flexGrow: 1, justifyContent: 'center' },
  waiting: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  waitingText: { flex: 1, fontSize: 13.5 },
  toggle: { alignSelf: 'flex-start', paddingVertical: 2 },
  toggleText: { fontSize: 12.5, fontWeight: '500' },
})
