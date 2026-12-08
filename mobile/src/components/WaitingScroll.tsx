// The cards that wait for the user above the composer, in a scroll of their own. With the keyboard
// up they take only part of the room left above it, so some of the conversation stays in view and
// can be dragged to put the keyboard away; dragging the cards puts it away too, as does a tap
// beside a field. As the keyboard comes up for a field in a card, that field is scrolled to the top
// of the room once, with what follows it below; nothing moves the cards again while it keeps the
// focus.

import { useCallback, useEffect, useRef, type ComponentRef, type ReactNode } from 'react'
import {
  ScrollView,
  TextInput,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native'
import { useKeyboardState } from 'react-native-keyboard-controller'

const pickKeyboard = (state: { isVisible: boolean; height: number }) =>
  state.isVisible ? state.height : 0

/** Room kept between a revealed field and the scroll's edge. */
const REVEAL_PAD = 12

export function WaitingScroll(props: {
  /** The share of the screen the cards may take, of what is left above the keyboard when up. */
  share: number
  /** What the header covers at the top of the screen. */
  top: number
  style?: StyleProp<ViewStyle>
  contentContainerStyle?: StyleProp<ViewStyle>
  children: ReactNode
}) {
  const window = useWindowDimensions()
  const keyboard = useKeyboardState(pickKeyboard)
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null)
  const content = useRef<ComponentRef<typeof View>>(null)
  const shown = useRef({ offset: 0, height: 0, content: 0 })
  const revealPending = useRef(false)

  const reveal = useCallback(() => {
    if (!revealPending.current) return
    const input = TextInput.State.currentlyFocusedInput()
    const inner = content.current
    if (!input || !inner) return
    revealPending.current = false
    input.measureLayout(
      inner,
      (_x, y, _width, height) => {
        const { offset, height: room, content: size } = shown.current
        // Only a field inside the cards, never the composer below them.
        if (room <= 0 || y < 0 || y + height > size + 1) return
        const start = y - REVEAL_PAD
        const end = y + height + REVEAL_PAD
        if (start >= offset && end <= offset + room) return
        // The field goes to the top, so what follows it in its card, its buttons among them, shows
        // under it as far as the room goes.
        shown.current.offset = Math.max(0, Math.min(start, size - room))
        scroll.current?.scrollTo({ y: shown.current.offset, animated: true })
      },
      () => {},
    )
  }, [])

  // The keyboard came up or changed height: once the scroll has its new height, the field in it.
  useEffect(() => {
    if (keyboard === 0) {
      revealPending.current = false
      return
    }
    revealPending.current = true
    const frame = requestAnimationFrame(reveal)
    return () => cancelAnimationFrame(frame)
  }, [keyboard, reveal])

  const onLayout = useCallback(
    (event: LayoutChangeEvent) => {
      shown.current.height = event.nativeEvent.layout.height
      reveal()
    },
    [reveal],
  )
  const onScrolled = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    shown.current.offset = event.nativeEvent.contentOffset.y
  }, [])

  const room = keyboard > 0 ? Math.max(0, window.height - keyboard - props.top) : window.height
  return (
    <ScrollView
      ref={scroll}
      style={[props.style, { maxHeight: room * props.share }]}
      contentContainerStyle={props.contentContainerStyle}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      onLayout={onLayout}
      onContentSizeChange={(_width, height) => {
        shown.current.content = height
      }}
      onScrollEndDrag={onScrolled}
      onMomentumScrollEnd={onScrolled}
    >
      <View ref={content} collapsable={false}>
        {props.children}
      </View>
    </ScrollView>
  )
}
