import { useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import { ChevronDown, RefreshCw } from 'lucide-react-native'
import { vmReading } from '@shared/isolation-connect'
import type { ConfigOption } from '@shared/thread'
import { useLink, useMaySession } from '../host'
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
  onPick,
}: {
  sessionId: string
  config?: readonly ConfigOption[]
  disabled: boolean
  /** Opens the VMs, where the chat has not begun in one. */
  onPick: (() => void) | null
}) {
  const { c } = useSessionTokens()
  const link = useLink()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const vm = config?.find((o) => o.id === environmentId)
  const choice = vm?.value
  const reading = vmReading(config, choice)
  // Huli: a guest held to a folder leaves the VM and what it reaches to the owner.
  const mayConnect = useMaySession(sessionId, 'sessions.isolationConnect')
  const mayGrant = useMaySession(sessionId, 'sessions.isolationAccess')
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
        <Pressable
          accessibilityRole={onPick ? 'button' : 'text'}
          accessibilityHint={onPick ? '选择这个对话用的虚拟机' : undefined}
          disabled={!onPick || disabled || busy}
          hitSlop={8}
          onPress={onPick ?? undefined}
          style={({ pressed }) => [styles.pick, pressed && styles.off]}
        >
          <Text
            numberOfLines={1}
            style={[
              typeScale.subhead,
              styles.pickText,
              { color: onPick && !isVM(choice) ? c.accent : c.text },
            ]}
          >
            {(isVM(choice) && vm?.choices?.find((o) => o.value === choice)?.name) ||
              (onPick ? '选择虚拟机' : '隔离环境')}
          </Text>
          {onPick && <ChevronDown size={14} color={c.textTertiary} strokeWidth={2} />}
        </Pressable>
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
      {isVM(choice) && mayConnect && (
        <VMRefresh
          busy={busy}
          disabled={disabled}
          wake={reading.wake}
          onPress={() => void reload()}
        />
      )}
      {mayGrant && (
        <IsolationAccess sessionId={sessionId} choice={choice} disabled={disabled || busy} />
      )}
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
  pick: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 4 },
  pickText: { flexShrink: 1 },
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
