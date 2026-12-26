import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { vmReading } from '@shared/isolation-connect'
import type { ConfigOption } from '@shared/thread'
import { useLink } from '../host'
import { hostErrorText } from '../hostErrors'
import { useSessionTokens } from '../ui/session/palette'
import { IsolationAccess } from './IsolationAccess'
import { environmentId, isVM } from '../isolationDraft'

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
  return (
    <View style={{ paddingHorizontal: 10, paddingVertical: 6, gap: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text numberOfLines={1} style={{ flex: 1, color: c.textSecondary }}>
          {vm?.choices?.find((o) => o.value === choice)?.name ?? '隔离环境'}
        </Text>
        {isVM(choice) && (
          <Pressable
            accessibilityRole="button"
            disabled={disabled || busy}
            onPress={reload}
            style={{ padding: 6, opacity: disabled ? 0.5 : 1 }}
          >
            <Text style={{ color: c.tint }}>
              {busy ? '正在连接…' : reading.wake ? '启动并读取' : '重读模型'}
            </Text>
          </Pressable>
        )}
        <IsolationAccess sessionId={sessionId} choice={choice} disabled={disabled || busy} />
      </View>
      {(!reading.live || error) && !busy && !disabled && (
        <Text style={{ fontSize: 12, color: error ? c.danger : c.textSecondary }}>
          {error || reading.message}
        </Text>
      )}
    </View>
  )
}
