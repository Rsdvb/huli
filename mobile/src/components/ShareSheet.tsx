// Huli: 共享给访客: each guest of the session's computer, and whether the session is not shared with
// it, to read alone, or to send in as well, as the desktop's share-dialog.tsx; one a guest started
// is that guest's whole until the owner says less here. A choice takes effect at once.

import { useEffect, useState } from 'react'
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native'
import type { SessionSummary } from '@shared/agent-host'
import type { GuestAccess, SessionShare, SessionShares } from '@shared/remote/guest'
import type { HostLink } from '@shared/remote/link'
import { errorText } from '../sessions'
import { BottomSheet } from '../ui/BottomSheet'
import { haptic } from '../ui/haptics'
import { SegmentedControl, type Segment } from '../ui/SegmentedControl'
import { space, type as typeScale, useTokens } from '../ui/tokens'

type Choice = GuestAccess | 'off'
type Scope = 'one' | 'all'

/** What the owner picks from for a guest: sending not for one who may only watch. */
function choices(guest: SessionShare): Segment<Choice>[] {
  return [
    { key: 'off', label: '不共享' },
    { key: 'view', label: '只能看' },
    ...(guest.watch ? [] : [{ key: 'send' as const, label: '能发消息' }]),
    ...((guest.approves && !guest.whole) || guest.access === 'approve'
      ? [{ key: 'approve' as const, label: '能批准' }]
      : []),
    ...(guest.whole ? [{ key: 'own' as const, label: '完整操作' }] : []),
  ]
}

/** Whether the session is a top-level one of the owner's or a guest's, which alone can be shared. */
export function canShare(s: SessionSummary): boolean {
  return s.origin === 'user' && s.parentId === null && s.archivedAt === null && !s.shared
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
  const ofGuest = summary?.guest !== undefined
  const [shares, setShares] = useState<SessionShares | null>(null)
  const [scope, setScope] = useState<Scope>('one')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // iOS's control shows what was touched: one whose choice was not taken is drawn again as it was.
  const [failures, setFailures] = useState(0)
  const guests = shares?.guests ?? null
  const creator = shares?.creator

  useEffect(() => {
    setShares(null)
    setScope('one')
  }, [sessionId])

  useEffect(() => {
    if (sessionId === null) return
    setError(null)
    setBusy(false)
    if (!link) {
      setError('现在连不上这个会话所在的电脑。')
      return
    }
    let gone = false
    link.request('sessions.shares', { sessionId, ...(scope === 'all' ? { all: true } : {}) }).then(
      (result) => {
        if (gone) return
        const answer = result as SessionShares
        // A host from before a guest's own sessions could be shared does not say who started it.
        if (ofGuest && answer.creator === undefined) {
          setError('电脑上的纸鸢还不能调整访客创建的对话，请先更新它。')
        } else setShares(answer)
      },
      (caught: unknown) => !gone && setError(failure(caught)),
    )
    return () => {
      gone = true
    }
  }, [sessionId, link, scope, ofGuest])

  const choose = (guest: SessionShare, choice: Choice) => {
    if (!link || sessionId === null) return
    if (busy) return setFailures((n) => n + 1)
    setBusy(true)
    setError(null)
    const access = choice === 'off' ? null : choice
    link
      .request('sessions.share', {
        sessionId,
        guestId: guest.id,
        access,
        ...(scope === 'all' ? { all: true } : {}),
      })
      .then(
        (result) => {
          haptic.success()
          setShares(result as SessionShares)
        },
        (caught: unknown) => {
          haptic.warning()
          setFailures((n) => n + 1)
          setError(failure(caught))
        },
      )
      .finally(() => setBusy(false))
  }

  const note = [typeScale.footnote, { color: c.textSecondary }]
  return (
    <BottomSheet visible={summary !== null} onClose={props.onClose} title="共享给访客" solid>
      {guests === null && !error && <ActivityIndicator color={c.textSecondary} />}
      {creator && (
        <Text style={note}>
          {creator.here
            ? `这个对话是访客 ${creator.name} 创建的。可以调整对方的权限，也可以让其他访客一起用。`
            : `这个对话是 ${creator.name} 创建的，对方已经不是这台电脑的访客。可以交给现在的访客接着用。`}
        </Text>
      )}
      {creator && creator.sessions > 1 && guests !== null && guests.length > 0 && (
        <SegmentedControl<Scope>
          segments={[
            { key: 'one', label: '只改这个对话' },
            { key: 'all', label: `对方的全部 ${creator.sessions} 个` },
          ]}
          value={scope}
          onChange={setScope}
        />
      )}
      {guests?.length === 0 && (
        <Text style={note}>还没有访客。请先在电脑的 设置 › 远程与电脑 里添加。</Text>
      )}
      {guests?.map((guest) => (
        <View key={guest.id} style={styles.guest}>
          <Text style={[typeScale.body, { color: c.text }]} numberOfLines={1}>
            {guest.name}
            {(guest.creator || guest.mixed) && (
              <Text style={note}>{guest.mixed ? '  各个对话不一样' : '  创建者'}</Text>
            )}
          </Text>
          <SegmentedControl<Choice>
            key={failures}
            segments={choices(guest)}
            value={guest.mixed ? null : (guest.access ?? 'off')}
            onChange={(choice) => choose(guest, choice)}
          />
        </View>
      ))}
      {guests?.some((guest) => guest.whole) && (
        <Text style={note}>
          「完整操作」和创建者一样：能批准授权、换模型和权限、改名、归档和删除。
        </Text>
      )}
      {guests?.some((guest) => guest.approves && !guest.whole) && (
        <Text style={note}>
          「能批准」除了发消息，还能对授权请求点「允许一次」或「拒绝」，包括高风险的命令。始终允许、计划和表单仍由你处理。
        </Text>
      )}
      {guests !== null && guests.length > 0 && (
        <Text style={note}>
          访客会看到整个对话和它的子对话。能发消息的访客能让智能体按这个对话现有的权限做事，如果是完全访问，就等于能操作这台电脑。选「能发消息」时，遇到授权请求仍由你批准。
        </Text>
      )}
      {error && <Text style={[typeScale.footnote, { color: c.danger }]}>{error}</Text>}
    </BottomSheet>
  )
}

const styles = StyleSheet.create({
  guest: { gap: space.sm },
})
