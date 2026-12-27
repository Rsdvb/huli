// Huli: in place of the composer of a session the computer's owner shared with this phone's user to
// read alone, as the desktop's shared-bar.tsx.

import { StyleSheet, Text, View } from 'react-native'
import { useSessionTokens } from '../ui/session/palette'
import { composerBottom } from './Composer'

export function SharedBar(props: { bottomInset: number }) {
  const { c, s } = useSessionTokens()
  return (
    <View style={[styles.outer, { paddingBottom: composerBottom(props.bottomInset) }]}>
      <View style={[styles.card, { backgroundColor: s.dockCard, borderColor: c.border }]}>
        <Text style={[styles.text, { color: c.textSecondary }]}>
          电脑主人共享给你的对话，只能看，不能发消息。
        </Text>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  outer: { paddingHorizontal: 10, paddingTop: 6 },
  card: {
    borderRadius: 26,
    borderWidth: StyleSheet.hairlineWidth,
    minHeight: 56,
    justifyContent: 'center',
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  text: { fontSize: 15, lineHeight: 21 },
})
