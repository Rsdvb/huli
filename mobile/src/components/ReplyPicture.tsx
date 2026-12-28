// A picture a reply shows in place: one written into it, or a file of the session's folder, read
// from the computer as the reply comes into view (preview/pictures.ts). A tap shows it full screen.

import { useMemo, useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import { Image, type ImageSource } from 'expo-image'
import { File } from 'expo-file-system'
import { usePicture } from '../preview/pictures'
import type { PreviewTarget } from '../preview/preview'
import { cacheFor } from '../ui/memory'
import { baseName, extensionOf } from '../ui/session/format'
import { G, Icon } from '../ui/session/icons'
import type { PictureSource } from '../ui/session/pictureSource'
import { MONO, useSessionTokens } from '../ui/session/palette'
import { DrawnBlock } from './DrawnBlock'
import { PictureViewer } from './Pictures'

/** A picture is no taller than this, whatever its shape; the whole of it is a tap away. */
const TALLEST = 460

export function ReplyPicture(props: { source: PictureSource; alt: string }) {
  const { source, alt } = props
  if ('uri' in source) return <Shown uri={source.uri} alt={alt} />
  return <FilePicture target={source} alt={alt} />
}

function FilePicture(props: { target: PreviewTarget; alt: string }) {
  const { c, s } = useSessionTokens()
  const { target } = props
  const [state, again] = usePicture(target)
  const name = props.alt || baseName(target.path)
  if (state.kind === 'shown') {
    return extensionOf(target.path) === 'svg' ? (
      <VectorPicture key={state.version} uri={state.uri} name={name} />
    ) : (
      <Shown uri={state.uri} version={state.version} alt={name} />
    )
  }
  const loading = state.kind === 'loading'
  return (
    <Pressable
      onPress={loading ? undefined : again}
      accessibilityRole={loading ? undefined : 'button'}
      style={[styles.box, { backgroundColor: s.code, borderColor: s.codeBorder }]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={c.textSecondary} />
      ) : (
        <Icon icon={G.photo} size={18} color={c.textSecondary} />
      )}
      <View style={styles.words}>
        <Text style={[styles.name, { color: c.text }]} numberOfLines={1} ellipsizeMode="middle">
          {name}
        </Text>
        <Text style={[styles.note, { color: c.textSecondary }]}>
          {loading ? '正在从电脑读取…' : state.text}
        </Text>
      </View>
    </Pressable>
  )
}

/** An SVG file is often long; its start tells what it is. */
const SOURCE_SHOWN = 4000

/** An SVG file, drawn as an `svg` block is. */
function VectorPicture(props: { uri: string; name: string }) {
  const { c } = useSessionTokens()
  const source = useMemo(() => {
    try {
      return new File(props.uri).textSync()
    } catch {
      return ''
    }
  }, [props.uri])
  return (
    <DrawnBlock
      kind="svg"
      source={source}
      open={false}
      code={
        <Text style={{ color: c.textSecondary, fontFamily: MONO, fontSize: 12.5, lineHeight: 18 }}>
          {source.slice(0, SOURCE_SHOWN) || `［图片：${props.name}］`}
        </Text>
      }
    />
  )
}

function Shown(props: { uri: string; version?: string; alt: string }) {
  const { uri, version } = props
  const { c } = useSessionTokens()
  const [ratio, setRatio] = useState<number | null>(null)
  const [width, setWidth] = useState(0)
  const [open, setOpen] = useState(false)
  const [failed, setFailed] = useState(false)
  // A copy read again keeps its address, so what is kept in memory goes by its version too.
  const source = useMemo<ImageSource>(
    () => ({ uri, ...(version ? { cacheKey: `${uri}#${version}` } : {}) }),
    [uri, version],
  )
  if (failed) {
    return <Text style={{ color: c.textSecondary }}>{`［图片：${props.alt || '无法显示'}］`}</Text>
  }
  const shape = ratio ?? 16 / 9
  const height = width ? Math.min(TALLEST, width / shape) : undefined
  return (
    <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="imagebutton"
        accessibilityLabel={props.alt ? `图片：${props.alt}` : '图片'}
        style={height ? { height, width: Math.min(width, height * shape) } : { aspectRatio: shape }}
      >
        <Image
          source={source}
          accessibilityIgnoresInvertColors
          contentFit="contain"
          cachePolicy={cacheFor(uri)}
          transition={120}
          onLoad={(event) => {
            const { width: wide, height: high } = event.source
            if (wide > 0 && high > 0) setRatio(wide / high)
          }}
          onError={() => setFailed(true)}
          style={[styles.picture, { backgroundColor: ratio ? undefined : c.fill }]}
        />
      </Pressable>
      {open && (
        <PictureViewer picture={{ thumb: null, full: { uri } }} onClose={() => setOpen(false)} />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  words: { flex: 1, minWidth: 0, gap: 2 },
  name: { fontSize: 14, fontWeight: '500' },
  note: { fontSize: 12.5 },
  picture: { flex: 1, borderRadius: 10 },
})
