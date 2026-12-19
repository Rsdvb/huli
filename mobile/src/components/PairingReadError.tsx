import { useHostActions } from '../host'
import { EmptyState } from '../ui/EmptyState'

export function PairingReadError({ message }: { message: string }) {
  const { retryRead } = useHostActions()
  return (
    <EmptyState
      icon="warning"
      tone="error"
      title="无法读取已配对电脑"
      message={message}
      action={{ label: '重试读取', onPress: retryRead }}
    />
  )
}
