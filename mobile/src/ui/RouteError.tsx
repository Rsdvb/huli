// What a screen shows when drawing it threw, in place of the whole app going down: Expo Router
// renders a route's exported `ErrorBoundary` instead of the route. A newer computer can send what
// this phone does not expect; one screen failing must leave the rest of the app usable.

import { Component, useEffect, type ReactNode } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { router, type ErrorBoundaryProps } from 'expo-router'
import { EmptyState } from './EmptyState'
import { useTokens } from './tokens'

export function RouteError({ error, retry }: ErrorBoundaryProps) {
  const { c } = useTokens()
  useEffect(() => console.warn('A screen failed to draw', error), [error])
  return (
    <View style={[styles.fill, { backgroundColor: c.bg }]}>
      <EmptyState
        icon="warning"
        tone="error"
        title="这个页面出错了"
        message="可以重试，或者返回上一页。如果一直这样，可能要把电脑和手机上的纸鸢都更新一下。"
        action={{
          label: router.canGoBack() ? '返回' : '重试',
          onPress: () => (router.canGoBack() ? router.back() : void retry()),
        }}
      />
      {router.canGoBack() ? (
        <Text
          onPress={() => void retry()}
          accessibilityRole="button"
          style={[styles.retry, { color: c.tint }]}
        >
          重试
        </Text>
      ) : null}
    </View>
  )
}

/**
 * One row of a list that failed to draw: it says so in its place, and the rows around it, and the
 * screen, stay. `resetKey` draws the row again once its data changes.
 */
export class RowBoundary extends Component<
  { resetKey: unknown; fallback: ReactNode; children: ReactNode },
  { seenKey: unknown; failed: boolean }
> {
  state = { seenKey: this.props.resetKey, failed: false }

  static getDerivedStateFromProps(
    props: { resetKey: unknown },
    state: { seenKey: unknown; failed: boolean },
  ) {
    return state.seenKey === props.resetKey ? null : { seenKey: props.resetKey, failed: false }
  }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: unknown) {
    console.warn('A row failed to draw', error)
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

const styles = StyleSheet.create({
  fill: { flex: 1, justifyContent: 'center' },
  retry: { alignSelf: 'center', fontSize: 15, fontWeight: '600', padding: 12 },
})
