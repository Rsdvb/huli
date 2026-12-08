// The session list's notice that Kite Cloud ended this phone's sign-in (signed out elsewhere, or
// the cloud refused its refresh token), so the relay stays unused until it signs in again. It
// stays across launches until the user signs in or closes it.

import { router } from 'expo-router'
import { StyleSheet, Text, View } from 'react-native'
import { dismissSignedOut, useCloudStatus } from '../cloud'
import { Icon } from '../ui/Icon'
import { IconButton } from '../ui/IconButton'
import { Press } from '../ui/Press'
import { radius, space, type as typeScale, useTokens } from '../ui/tokens'

export function CloudSignedOutBanner() {
  const { c } = useTokens()
  const cloud = useCloudStatus()
  if (cloud.state !== 'signed-out' || cloud.reason !== 'revoked') return null

  return (
    <View
      style={[styles.banner, { backgroundColor: c.surface, borderColor: c.border }]}
      accessibilityLiveRegion="polite"
      testID="cloud-signed-out-banner"
    >
      <Press
        onPress={() => router.push('/settings/account')}
        scale={false}
        accessibilityRole="button"
        containerStyle={styles.flex}
        style={styles.text}
      >
        <View
          style={[styles.badge, { backgroundColor: c.fill }]}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <Icon name="person" size={16} color={c.warning} />
        </View>
        <View style={styles.flex}>
          <Text style={[typeScale.subhead, { color: c.text }]}>纸鸢云已退出，请重新登录</Text>
          <Text style={[typeScale.footnote, { color: c.textSecondary }]}>
            重新登录前，不在同一个网络时连不上电脑。点按去登录
          </Text>
        </View>
      </Press>
      <IconButton
        icon="close"
        tone="plain"
        size={32}
        iconSize={14}
        color={c.textTertiary}
        label="关闭退出登录提示"
        onPress={() => void dismissSignedOut()}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    marginTop: space.md,
    paddingLeft: space.md,
    paddingRight: space.xs,
    paddingVertical: space.md,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
  },
  text: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  badge: {
    width: 32,
    height: 32,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
