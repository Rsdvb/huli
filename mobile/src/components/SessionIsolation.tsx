import { useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import { RefreshCw } from 'lucide-react-native'
import { vmReading } from '@shared/isolation-connect'
import type { ConfigOption } from '@shared/thread'
import { useLink } from '../host'
import { hostErrorText } from '../hostErrors'
import { FONT_SCALE, radius, space, type as typeScale } from '../ui/tokens'
import { useSessionTokens } from '../ui/session/palette'
import { IsolationAccess } from './IsolationAccess'
import { environmentId, isVM } from '../isolationDraft'

/** Reads a VM's models again. It says so in words only when it also has to start the VM. */
export function VMRefresh({
  busy,
  disabled,
  wake,
  onPress,
}: {
  busy: boolean
  disabled?: boolean
  wake: boolean
  onPress: () => void
}) {
  const { c } = useSessionTokens()
  const label = wake ? '启动' : '重读模型'
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={wake ? '启动虚拟机并读取模型' : label}
      accessibilityState={{ disabled: disabled || busy, busy }}
      hitSlop={8}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: pressed ? c.fillStrong : c.fill },
        disabled && styles.off,
      ]}
    >
      {busy ? (
        <ActivityIndicator size="small" color={c.textSecondary} />
      ) : (
        <RefreshCw size={15} color={c.text} strokeWidth={1.9} />
      )}
      {wake && !busy && (
        <Text
          maxFontSizeMultiplier={FONT_SCALE.dense}
          style={[typeScale.subhead, { color: c.text }]}
        >
          {label}
        </Text>
      )}
    </Pressable>
  )
}

export function SessionIsolation({
  sessionId,
  config,
  disabled,
}: {
  sessionId: string
  config?: readonly ConfigOption[]
  disabled: boolean
}) {
  const { c } = useSessionTokens()
  const link = useLink()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const vm = config?.find((o) => o.id === environmentId)
  const choice = vm?.value
  const reading = vmReading(config, choice)
  const reload = async () => {
    if (!isVM(choice) || disabled || busy) return
    setBusy(true)
    setError('')
    try {
      await link.request('sessions.isolationConnect', { sessionId, choice })
    } catch (e) {
      setError(hostErrorText(e, '无法读取，请检查电脑端版本和虚拟机状态。'))
    } finally {
      setBusy(false)
    }
  }
  const status = busy ? '正在连接…' : error || (!reading.live && !disabled ? reading.message : '')
  return (
    <View style={styles.bar}>
      <View style={styles.name}>
        <Text numberOfLines={1} style={[typeScale.subhead, { color: c.text }]}>
          {vm?.choices?.find((o) => o.value === choice)?.name ?? '隔离环境'}
        </Text>
        {!!status && (
          <Text
            numberOfLines={2}
            accessibilityLiveRegion="polite"
            style={[typeScale.caption, { color: error && !busy ? c.danger : c.textSecondary }]}
          >
            {status}
          </Text>
        )}
      </View>
      {isVM(choice) && (
        <VMRefresh
          busy={busy}
          disabled={disabled}
          wake={reading.wake}
          onPress={() => void reload()}
        />
      )}
      <IsolationAccess sessionId={sessionId} choice={choice} disabled={disabled || busy} />
    </View>
  )
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: 6,
  },
  name: { flex: 1, gap: 1 },
  off: { opacity: 0.4 },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minWidth: 36,
    minHeight: 36,
    paddingHorizontal: 10,
    borderRadius: radius.pill,
  },
})
