// A diagram or an SVG picture over the whole screen, sharp at every size: a page that holds nothing
// but the picture, with no scripts, which two fingers zoom.

import { useMemo } from 'react'
import { Modal, Platform, Pressable, Share, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { File } from 'expo-file-system'
import { WebView } from 'react-native-webview'
import { HuliShare } from '../../modules/huli-system'
import { LockLayer } from '../lock'
import { showNotice } from '../ui/NoticeBar'
import type { Drawing } from '../ui/session/drawings'
import { G, Icon } from '../ui/session/icons'
import { useSessionTokens } from '../ui/session/palette'

/** A page that shows the picture alone; as an image, nothing in it runs or loads. */
function picturePage(drawing: Drawing, background: string, zooms: boolean): string {
  const source = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(drawing.xml)}`
    .replace(/'/g, '%27')
    .replace(/"/g, '%22')
  const viewport = zooms
    ? 'width=device-width,initial-scale=1,minimum-scale=1,maximum-scale=12,user-scalable=yes'
    : 'width=device-width,initial-scale=1,user-scalable=no'
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="${viewport}"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><style>html,body{margin:0;height:100%;background:${background}}body{display:flex;align-items:center;justify-content:center}img{display:block;max-width:100%;max-height:100%;width:${zooms ? '100%' : `${drawing.width}px`};height:${zooms ? '100%' : 'auto'};object-fit:contain}</style></head><body><img src="${source}" alt=""></body></html>`
}

/** The page of a picture, in place or filling the screen. */
export function DrawingPage(props: { drawing: Drawing; background: string; zooms?: boolean }) {
  const { drawing, background, zooms = false } = props
  const html = useMemo(() => picturePage(drawing, background, zooms), [drawing, background, zooms])
  return (
    <WebView
      style={[styles.fill, { backgroundColor: background }]}
      source={{ html }}
      originWhitelist={['*']}
      onShouldStartLoadWithRequest={(request) => request.url === 'about:blank'}
      javaScriptEnabled={false}
      scrollEnabled={zooms}
      incognito
      cacheEnabled={false}
      domStorageEnabled={false}
      allowFileAccess={false}
      setSupportMultipleWindows={false}
      setBuiltInZoomControls={zooms}
      setDisplayZoomControls={false}
      allowsLinkPreview={false}
      textZoom={100}
      automaticallyAdjustContentInsets={false}
      contentInsetAdjustmentBehavior="never"
      showsHorizontalScrollIndicator={false}
      showsVerticalScrollIndicator={false}
    />
  )
}

/** Hands the picture, as a PNG, to another app. */
export async function shareDrawing(drawing: Drawing): Promise<void> {
  if (!drawing.uri?.startsWith('file:')) return
  try {
    if (Platform.OS === 'ios') await Share.share({ url: drawing.uri })
    else if (HuliShare) {
      await HuliShare.share(new File(drawing.uri).contentUri, 'image/png', '图.png')
    }
  } catch {
    showNotice({ text: '没能交给其他 App', tone: 'warning' })
  }
}

/** Whether shareDrawing has a way to share it here. */
export const canShareDrawing = (drawing: Drawing): boolean =>
  !!drawing.uri?.startsWith('file:') && (Platform.OS === 'ios' || !!HuliShare)

export function DrawingViewer(props: { drawing: Drawing; paper: boolean; onClose(): void }) {
  const { drawing, onClose } = props
  const { c, s } = useSessionTokens()
  const insets = useSafeAreaInsets()
  const background = props.paper ? PAPER : c.bg
  const button = (side: 'left' | 'right') => [
    styles.button,
    { top: insets.top + 10, [side]: 16, backgroundColor: s.dockCard, borderColor: c.border },
  ]
  return (
    <Modal
      visible
      animationType="fade"
      onRequestClose={onClose}
      supportedOrientations={['portrait', 'landscape']}
    >
      <View style={[styles.fill, { backgroundColor: background }]}>
        <DrawingPage drawing={drawing} background={background} zooms />
        <Pressable
          onPress={onClose}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="关闭"
          style={button('right')}
        >
          <Icon icon={G.close} size={18} color={c.text} weight="semibold" />
        </Pressable>
        {canShareDrawing(drawing) && (
          <Pressable
            onPress={() => void shareDrawing(drawing)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="分享图片"
            style={button('left')}
          >
            <Icon icon={G.share} size={17} color={c.text} weight="semibold" />
          </Pressable>
        )}
      </View>
      <LockLayer />
    </Modal>
  )
}

/** The light sheet under a picture of dark lines. */
export const PAPER = '#ffffff'

const styles = StyleSheet.create({
  fill: { flex: 1 },
  button: {
    position: 'absolute',
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
