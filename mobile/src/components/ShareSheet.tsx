// Huli: 共享给访客: each guest of the session's computer, and whether the session is not shared with
// it, to read alone, or to send in as well, as the desktop's share-dialog.tsx. A choice takes effect
// at once.

import { useEffect, useState } from 'react'
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native'
import type { SessionSummary } from '@shared/agent-host'
import type { SessionShare, SharedAccess } from '@shared/remote/guest'
import type { HostLink } from '@shared/remote/link'
import { errorText } from '../sessions'
import { BottomSheet } from '../ui/BottomSheet'
import { haptic } from '../ui/haptics'
import { SegmentedControl, type Segment } from '../ui/SegmentedControl'
import { space, type as typeScale, useTokens } from '../ui/tokens'

type Choice = SharedAccess | 'off'

const CHOICES: readonly Segment<Choice>[] = [
  { key: 'off', label: '不共享' },
  { key: 'view', label: '只能看' },
  { key: 'send', label: '可以发消息' },
]

/** Whether the session is the owner's own top-level one, which alone can be shared. */
export function canShare(s: SessionSummary): boolean {
  return (
    s.origin === 'user' && s.parentId === null && s.archivedAt === null && !s.guest && !s.shared
  )
}

function failure(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code
  if (code === 'unknown_method') return '电脑上的纸鸢还不支持共享对话，请先更新它。'
  if (code === 'forbidden') return '只有这台电脑的主人能共享对话。'
  return errorText(error)
}

export function ShareSheet(props: {
  summary: SessionSummary | null
  linkOf(summary: SessionSummary): HostLink | null
  onClose(): void
}) {
  const { c } = useTokens()
  const { summary, linkOf } = props
  const sessionId = summary?.id ?? null
  const link = summary ? linkOf(summary) : null
  const [guests, setGuests] = useState<SessionShare[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (sessionId === null) return
    setGuests(null)
    setError(null)
    setBusy(false)
    if (!link) {
      setError('现在连不上这个会话所在的电脑。')
      return
    }
    let gone = false
    link.request('sessions.shares', { sessionId }).then(
      (result) => !gone && setGuests((result as { guests: SessionShare[] }).guests),
      (caught: unknown) => !gone && setError(failure(caught)),
    )
    return () => {
      gone = true
    }
  }, [sessionId, link])

  const choose = (guest: SessionShare, choice: Choice) => {
    if (!link || sessionId === null || busy || choice === (guest.access ?? 'off')) return
    setBusy(true)
    setError(null)
    const access = choice === 'off' ? null : choice
    link
      .request('sessions.share', { sessionId, guestId: guest.id, access })
      .then(
        (result) => {
          haptic.success()
          setGuests((result as { guests: SessionShare[] }).guests)
        },
        (caught: unknown) => {
          haptic.warning()
          setError(failure(caught))
        },
      )
      .finally(() => setBusy(false))
  }

  const note = [typeScale.footnote, { color: c.textSecondary }]
  return (
    <BottomSheet visible={summary !== null} onClose={props.onClose} title="共享给访客" solid>
      {guests === null && !error && <ActivityIndicator color={c.textSecondary} />}
      {guests?.length === 0 && (
        <Text style={note}>还没有访客。请先在电脑的 设置 › 远程与电脑 里添加。</Text>
      )}
      {guests?.map((guest) => (
        <View key={guest.id} style={styles.guest}>
          <Text style={[typeScale.body, { color: c.text }]} numberOfLines={1}>
            {guest.name}
          </Text>
          <SegmentedControl<Choice>
            segments={CHOICES}
            value={guest.access ?? 'off'}
            onChange={(choice) => choose(guest, choice)}
          />
        </View>
      ))}
      {guests !== null && guests.length > 0 && (
        <Text style={note}>
          访客会看到整个对话和它的子对话。可以发消息的访客能让智能体按这个对话现有的权限做事，如果是完全访问，就等于能操作这台电脑。授权请求仍由你批准。
        </Text>
      )}
      {error && <Text style={[typeScale.footnote, { color: c.danger }]}>{error}</Text>}
    </BottomSheet>
  )
}

const styles = StyleSheet.create({
  guest: { gap: space.sm },
})
