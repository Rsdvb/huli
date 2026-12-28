// The hidden page that draws the diagrams of replies (ui/session/drawings.ts), there only while
// there is something to draw. It stands off the screen rather than hidden: a web view with no room
// lays nothing out, and Mermaid measures its labels.

import { useRef, useSyncExternalStore } from 'react'
import { StyleSheet, View } from 'react-native'
import { WebView } from 'react-native-webview'
import { drawingPage } from '../ui/session/drawings'

function pageHtml(): string {
  // Read with the first drawing: it holds all of Mermaid.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { DRAWING_PAGE } = require('../ui/session/drawing-page.generated') as {
    DRAWING_PAGE: string
  }
  return DRAWING_PAGE
}

export function DrawingHost() {
  const { wanted, round } = useSyncExternalStore(drawingPage.subscribe, drawingPage.state)
  const view = useRef<{ injectJavaScript(script: string): void } | null>(null)
  if (!wanted) return null
  return (
    <View
      style={styles.away}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <WebView
        key={round}
        ref={(web) => {
          view.current = web
        }}
        style={styles.page}
        source={{ html: pageHtml() }}
        originWhitelist={['*']}
        onMessage={(event) =>
          drawingPage.message(event.nativeEvent.data, (script) =>
            view.current?.injectJavaScript(script),
          )
        }
        // The page is all there is: nothing it holds leads anywhere.
        onShouldStartLoadWithRequest={(request) => request.url === 'about:blank'}
        javaScriptEnabled
        incognito
        cacheEnabled={false}
        domStorageEnabled={false}
        allowFileAccess={false}
        allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false}
        setSupportMultipleWindows={false}
        javaScriptCanOpenWindowsAutomatically={false}
        geolocationEnabled={false}
        mediaCapturePermissionGrantType="deny"
        mixedContentMode="never"
        textZoom={100}
        thirdPartyCookiesEnabled={false}
        sharedCookiesEnabled={false}
        webviewDebuggingEnabled={__DEV__}
        onContentProcessDidTerminate={drawingPage.lost}
        onRenderProcessGone={drawingPage.lost}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  away: { position: 'absolute', left: -2000, top: 0, width: 400, height: 400 },
  page: { flex: 1, backgroundColor: 'transparent' },
})
