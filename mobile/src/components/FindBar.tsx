// The find bar under the session's header, as Kettu's iOS app has it: the words, which match of how
// many, older and newer, and close. It asks once the typing pauses, starts at the newest match, and
// hands each match to the conversation, which jumps to it and marks it.

import { useEffect, useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import type { HostLink } from '@shared/remote/link'
import type { ThreadState } from '@shared/thread'
import type { Store } from '../select'
import { GlassCapsule } from '../ui/Glass'
import { haptic } from '../ui/session/feedback'
import { FIND_MIN, findInSession, type FindJumpStore, type FindResult } from '../ui/session/find'
import { G, Icon, type IconSpec } from '../ui/session/icons'
import { useSessionTokens } from '../ui/session/palette'

/** The bar's height and the room under it, which the conversation leaves above a match. */
export const FIND_BAR_HEIGHT = 42
export const FIND_BAR_ROOM = FIND_BAR_HEIGHT + 10

const PAUSE_MS = 250

export function FindBar(props: {
  top: number
  link: HostLink | null
  sessionId: string
  /** The thread the phone holds, searched when the computer cannot be. */
  thread: Store<ThreadState | null>
  jump: FindJumpStore
  onClose(): void
}) {
  const { c } = useSessionTokens()
  const { link, sessionId, thread, jump } = props
  const [query, setQuery] = useState('')
  const [result, setResult] = useState<FindResult | null>(null)
  const [searching, setSearching] = useState(false)
  // The match shown, counted from the newest.
  const [index, setIndex] = useState(0)

  useEffect(() => {
    const words = query.trim()
    let active = true
    if (words.length < FIND_MIN) {
      setResult(null)
      setSearching(false)
      jump.set(null)
      return
    }
    setSearching(true)
    const timer = setTimeout(() => {
      void findInSession(link, sessionId, words, thread.get()).then((found) => {
        if (!active) return
        setSearching(false)
        setResult(found)
        setIndex(0)
        const newest = found.matches[found.matches.length - 1]
        jump.set(newest ? { ...newest } : null)
      })
    }, PAUSE_MS)
    return () => {
      // The host may answer after closing the bar or changing the query.
      active = false
      clearTimeout(timer)
    }
  }, [query, link, sessionId, thread, jump])

  useEffect(() => () => jump.set(null), [jump])

  const matches = result?.matches ?? []
  const step = (by: number) => {
    if (matches.length === 0) return
    const next = Math.max(0, Math.min(matches.length - 1, index + by))
    if (next === index) return
    haptic.tap()
    setIndex(next)
    jump.set({ ...matches[matches.length - 1 - next]! })
  }

  const typed = query.trim().length >= FIND_MIN
  const count =
    matches.length === 0
      ? '0'
      : `${matches.length - index} / ${matches.length}${result?.capped ? '+' : ''}`

  return (
    <View style={[styles.wrap, { top: props.top }]} pointerEvents="box-none">
      <GlassCapsule height={FIND_BAR_HEIGHT} elevated style={styles.bar}>
        <Icon icon={G.search} size={15} color={c.textTertiary} />
        <TextInput
          autoFocus
          value={query}
          onChangeText={setQuery}
          onSubmitEditing={() => step(1)}
          submitBehavior="submit"
          placeholder="在会话中查找"
          placeholderTextColor={c.textTertiary}
          returnKeyType="search"
          autoCorrect={false}
          autoCapitalize="none"
          style={[styles.input, { color: c.text }]}
          accessibilityLabel="在会话中查找"
          testID="find-input"
        />
        {typed ? (
          searching ? (
            <ActivityIndicator size="small" color={c.textTertiary} />
          ) : (
            <Text
              style={[styles.count, { color: c.textTertiary }]}
              accessibilityLabel={
                matches.length === 0
                  ? '没有找到'
                  : `第 ${matches.length - index} 条，共 ${matches.length} 条${result?.local ? '，只查了手机上已有的内容' : ''}`
              }
              accessibilityLiveRegion="polite"
              testID="find-count"
            >
              {count}
            </Text>
          )
        ) : null}
        <BarButton
          icon={G.up}
          label="上一条"
          disabled={index >= matches.length - 1}
          onPress={() => step(1)}
          testID="find-older"
        />
        <BarButton
          icon={G.down}
          label="下一条"
          disabled={index === 0}
          onPress={() => step(-1)}
          testID="find-newer"
        />
        <BarButton icon={G.close} label="关闭查找" onPress={props.onClose} testID="find-close" />
      </GlassCapsule>
      {result?.local && typed && !searching ? (
        <Text style={[styles.note, { color: c.textTertiary }]} numberOfLines={1}>
          连不上电脑，只查了手机上已有的内容
        </Text>
      ) : null}
    </View>
  )
}

function BarButton(props: {
  icon: IconSpec
  label: string
  disabled?: boolean
  onPress(): void
  testID: string
}) {
  const { c } = useSessionTokens()
  return (
    <Pressable
      onPress={props.onPress}
      disabled={props.disabled}
      hitSlop={4}
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: !!props.disabled }}
      testID={props.testID}
      style={({ pressed }) => [styles.button, pressed && { opacity: 0.5 }]}
    >
      <Icon
        icon={props.icon}
        size={16}
        color={props.disabled ? c.textTertiary : c.textSecondary}
        weight="semibold"
      />
    </Pressable>
  )
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, paddingHorizontal: 12, zIndex: 30 },
  bar: { paddingLeft: 14, paddingRight: 4, gap: 4 },
  input: { flex: 1, fontSize: 15, paddingVertical: 0, minWidth: 0 },
  count: { fontSize: 13, fontVariant: ['tabular-nums'], marginHorizontal: 4 },
  button: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  note: { fontSize: 12, textAlign: 'center', marginTop: 4 },
})
