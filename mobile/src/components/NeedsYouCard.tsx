// Huli: 需要你 on Home as one card, after Kettu's iOS NeedsYouCard: the open session's request with
// its answers, as the session's own dock asks it, and the others as two-line rows under it, a tap
// opening another. Answering one moves on to what waits next. Only the shown computer's requests
// are answered here, as the cards answer over its link; another computer's open the session.
//
// It reads the open session's requests (`sessions.requests`) when it opens and again when what
// the computer counts for it changes, never on a timer.

import { memo, useEffect, useState } from 'react'
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native'
import type { SessionSummary } from '@shared/agent-host'
import type { HostLink } from '@shared/remote/link'
import type { ThreadEntry } from '@shared/thread'
import type { Placed } from '../homeList'
import { hostErrorText } from '../hostErrors'
import { sessionTitle } from '../sessions'
import { AgentAvatar } from '../ui/AgentAvatar'
import { haptic } from '../ui/haptics'
import { Icon } from '../ui/Icon'
import { Press } from '../ui/Press'
import { radius, space, type as typeScale, useTokens } from '../ui/tokens'
import { WaitingCard, waitsForUser } from './entries/Waiting'

/** What the computer counts for a session, whose change means its requests are worth reading. */
function waitKey(s: SessionSummary): string {
  return `${s.permissionCount}:${s.attention}:${s.status}`
}

type Requests =
  { kind: 'loading' } | { kind: 'ready'; entries: ThreadEntry[] } | { kind: 'failed'; text: string }

function useRequests(link: HostLink | null, sessionId: string, key: string): Requests {
  const [state, setState] = useState<Requests>({ kind: 'loading' })
  useEffect(() => {
    if (!link) return
    let live = true
    void (
      link.request('sessions.requests', { sessionId }) as Promise<{ entries: ThreadEntry[] }>
    ).then(
      (answer) => {
        if (live)
          setState({ kind: 'ready', entries: answer.entries.filter((e) => waitsForUser(e)) })
      },
      (failure: unknown) => {
        if (live) setState({ kind: 'failed', text: hostErrorText(failure, '没能读到请求。') })
      },
    )
    return () => {
      live = false
    }
  }, [link, sessionId, key])
  return state
}

export const NeedsYouCard = memo(function NeedsYouCard(props: {
  items: readonly Placed[]
  /** The shown computer, whose requests are answered here. */
  activeId: string | null
  /** Its link while connected, else null. */
  link: HostLink | null
  /** Each computer's name, shown when the list holds more than one. */
  computerName?: (computer: string) => string | null
  agentName(placed: Placed): string | undefined
  /** Opens the session, as its row would. */
  onOpen(placed: Placed): void
}) {
  const { c } = useTokens()
  const [openKey, setOpenKey] = useState<string | null>(null)
  const key = (p: Placed) => `${p.computer}\0${p.session.id}`
  const open = props.items.find((p) => key(p) === openKey) ?? props.items[0]
  return (
    <View
      style={[styles.card, { backgroundColor: c.surface, borderColor: c.border }]}
      testID="needs-you-card"
    >
      {props.items.map((p, index) => {
        const isOpen = open !== undefined && key(p) === key(open)
        return (
          <View key={key(p)}>
            {index > 0 ? <View style={[styles.rule, { backgroundColor: c.border }]} /> : null}
            <NeedHead
              placed={p}
              open={isOpen}
              agentName={props.agentName(p)}
              computer={props.computerName?.(p.computer) ?? null}
              onPress={() => {
                if (isOpen) {
                  props.onOpen(p)
                } else {
                  haptic.select()
                  setOpenKey(key(p))
                }
              }}
            />
            {isOpen ? (
              <NeedBody
                placed={p}
                link={p.computer === props.activeId ? props.link : null}
                here={p.computer === props.activeId}
                onOpen={() => props.onOpen(p)}
              />
            ) : null}
          </View>
        )
      })}
    </View>
  )
})

function NeedHead(props: {
  placed: Placed
  open: boolean
  agentName: string | undefined
  computer: string | null
  onPress(): void
}) {
  const { c } = useTokens()
  const s = props.placed.session
  const count = Math.max(1, s.permissionCount)
  const line = [count > 1 ? `${count} 个请求在等你` : '在等你处理', props.computer]
    .filter(Boolean)
    .join(' · ')
  return (
    <Press
      onPress={props.onPress}
      scale={false}
      accessibilityRole="button"
      accessibilityLabel={`${sessionTitle(s)}，${line}`}
      accessibilityHint={props.open ? '打开会话' : '在这里显示这个请求'}
      style={styles.head}
    >
      <AgentAvatar
        agentId={s.agentId}
        {...(props.agentName ? { name: props.agentName } : {})}
        size={30}
        ring={c.surface}
      />
      <View style={styles.headText}>
        <Text style={[typeScale.subhead, { color: c.text }]} numberOfLines={1}>
          {sessionTitle(s)}
        </Text>
        <Text style={[typeScale.footnote, { color: c.warning }]} numberOfLines={1}>
          {line}
        </Text>
      </View>
      <Icon
        name={props.open ? 'chevronRight' : 'chevronDown'}
        size={13}
        color={c.textTertiary}
        weight="semibold"
      />
    </Press>
  )
}

function NeedBody(props: { placed: Placed; link: HostLink | null; here: boolean; onOpen(): void }) {
  const { c } = useTokens()
  const s = props.placed.session
  const requests = useRequests(props.link, s.id, waitKey(s))
  const toSession = (label: string) => (
    <Press onPress={props.onOpen} scale={false} accessibilityRole="button" style={styles.note}>
      <Text style={[typeScale.footnote, { color: c.textSecondary }]}>{label}</Text>
      <Text style={[typeScale.footnote, { color: c.tint, fontWeight: '600' }]}>打开会话</Text>
    </Press>
  )
  if (!props.here) return toSession('这个会话在另一台电脑上，')
  if (!props.link) return toSession('和电脑断开了，')
  if (requests.kind === 'loading') {
    return (
      <View style={styles.note}>
        <ActivityIndicator size="small" color={c.textTertiary} />
      </View>
    )
  }
  if (requests.kind === 'failed') return toSession(`${requests.text} `)
  const first = requests.entries[0]
  if (!first) return toSession('请求在会话里，')
  return (
    <View style={styles.body}>
      <WaitingCard key={first.id} entry={first} sessionId={s.id} link={props.link} />
      {requests.entries.length > 1 ? (
        <Text style={[typeScale.footnote, styles.more, { color: c.textTertiary }]}>
          答完这个，还有 {requests.entries.length - 1} 个
        </Text>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: space.md,
    marginBottom: space.sm,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  rule: { height: StyleSheet.hairlineWidth, marginLeft: 54 },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm + 2,
  },
  headText: { flex: 1, gap: 1 },
  body: { paddingHorizontal: space.sm, paddingBottom: space.md },
  note: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: space.xs,
    paddingHorizontal: space.md,
    paddingBottom: space.md,
    minHeight: 36,
  },
  more: { textAlign: 'center', marginTop: space.sm },
})
