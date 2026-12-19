// Settings › 通知: what each paired computer tells this phone, as Kettu's iOS app sets it per host:
// a switch for each kind, 仅在我离开电脑时, and the sessions muted on it, each unmuted with a tap.
// The choices live on the computer with this phone's registration (notifications.get and .set in
// src/shared/remote/push.ts), so they are read from it and changed there; a computer out of reach
// is set once it can be reached. 额度提醒 and hiding the text stay this phone's own settings.

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Alert, Animated, Linking, Switch, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { SessionSummary } from '@shared/agent-host'
import type { HostLink } from '@shared/remote/link'
import {
  NOTIFICATIONS_GET,
  NOTIFICATIONS_SET,
  PUSH_FEATURE,
  PUSH_VERSION,
  type NotificationChoices,
  type NotificationsState,
} from '@shared/remote/push'
import { fleetLink, useFleet } from '../../fleet'
import { useHost } from '../../host'
import { hostErrorText } from '../../hostErrors'
import { muteSession, mutedIds, onMutedChange } from '../../push/muted'
import { platform } from '../../push/platform'
import { usePushStatus } from '../../push/sync'
import { errorText, sessionTitle } from '../../sessions'
import { computerName } from '../../store'
import { THIS_DEVICE } from '../../system/device'
import { haptic } from '../../ui/haptics'
import { Icon, type IconName } from '../../ui/Icon'
import { ListGroup, ListRow } from '../../ui/ListRow'
import { NavBar } from '../../ui/NavBar'
import { Screen } from '../../ui/Screen'
import { useCollapsingHeader } from '../../ui/ScrollHeader'
import { space, type as typeScale, useTokens } from '../../ui/tokens'

type Kind = 'permission' | 'turnEnded' | 'errors' | 'routines' | 'device'

const KINDS: { key: Kind; title: string; subtitle: string; icon: IconName }[] = [
  { key: 'permission', title: '需要你处理', subtitle: '批准、提问和计划在等你', icon: 'hand' },
  { key: 'turnEnded', title: '回复完成', subtitle: '没人在看的会话这一轮结束了', icon: 'message' },
  { key: 'errors', title: '出错', subtitle: '这一轮失败、会话没能启动', icon: 'warning' },
  { key: 'routines', title: '定时任务', subtitle: '一次运行结束，或临近额度暂停', icon: 'history' },
  { key: 'device', title: '设备', subtitle: '有设备要加入或已加入这台电脑', icon: 'phone' },
]

type Loaded =
  | { kind: 'loading' }
  | { kind: 'unreachable' }
  | { kind: 'unsupported' }
  | { kind: 'failed'; text: string }
  | { kind: 'ready'; state: NotificationsState }

function canNotify(link: HostLink): boolean {
  const state = link.state
  return (
    state.kind === 'connected' &&
    state.welcome.protocol >= PUSH_VERSION &&
    state.welcome.features.includes(PUSH_FEATURE)
  )
}

/** This phone's choices on one computer, read when the page opens and kept as they are changed. */
function useChoices(link: HostLink | null): {
  loaded: Loaded
  set(change: Partial<NotificationChoices>): Promise<void>
  reload(): void
} {
  const [loaded, setLoaded] = useState<Loaded>({ kind: 'loading' })
  const [reads, setReads] = useState(0)
  useEffect(() => {
    if (!link) {
      setLoaded({ kind: 'unreachable' })
      return
    }
    if (!canNotify(link)) {
      setLoaded({ kind: link.state.kind === 'connected' ? 'unsupported' : 'unreachable' })
      return
    }
    let live = true
    setLoaded({ kind: 'loading' })
    ;(link.request(NOTIFICATIONS_GET, undefined) as Promise<NotificationsState>).then(
      (state) => live && setLoaded({ kind: 'ready', state }),
      (failure: unknown) =>
        live && setLoaded({ kind: 'failed', text: hostErrorText(failure, '没能读到通知设置。') }),
    )
    return () => {
      live = false
    }
  }, [link, reads])
  const set = useCallback(
    async (change: Partial<NotificationChoices>) => {
      if (!link) throw new Error('Not connected to the computer')
      // Shown at once; the computer's answer then holds what it kept.
      setLoaded((was) =>
        was.kind === 'ready'
          ? { kind: 'ready', state: { ...was.state, choices: { ...was.state.choices, ...change } } }
          : was,
      )
      try {
        const state = (await link.request(NOTIFICATIONS_SET, {
          choices: change,
        })) as NotificationsState
        setLoaded({ kind: 'ready', state })
      } catch (failure) {
        setReads((n) => n + 1)
        throw failure
      }
    },
    [link],
  )
  return { loaded, set, reload: useCallback(() => setReads((n) => n + 1), []) }
}

/** The phone's own list of muted sessions, kept current. */
function usePhoneMuted(): ReadonlySet<string> {
  const [ids, setIds] = useState<ReadonlySet<string>>(() => new Set(mutedIds()))
  useEffect(() => onMutedChange(() => setIds(new Set(mutedIds()))), [])
  return ids
}

export default function NotificationSettings() {
  const { c } = useTokens()
  const host = useHost()
  const fleet = useFleet()
  const header = useCollapsingHeader()
  const insets = useSafeAreaInsets()
  const push = usePushStatus()
  const activeId = host.host?.id ?? null
  const [chosen, setChosen] = useState<string | null>(null)
  const computer = chosen ?? activeId
  const active = computer === activeId
  const link =
    computer === null
      ? null
      : active
        ? host.state.kind === 'connected'
          ? host.link
          : null
        : fleetLink(computer)
  const { loaded, set, reload } = useChoices(platform.supported ? link : null)
  const phoneMuted = usePhoneMuted()
  const sessions: ReadonlyMap<string, SessionSummary> | undefined = active
    ? host.sessions
    : computer
      ? fleet.get(computer)?.sessions
      : undefined
  const choices = loaded.kind === 'ready' ? loaded.state.choices : null

  // Muted here: by the computer for every device, on this phone's own list, or in this phone's
  // registration on the computer.
  const muted = useMemo(() => {
    const out: { id: string; summary: SessionSummary | undefined; where: 'session' | 'phone' }[] =
      []
    if (!sessions) return out
    for (const summary of sessions.values()) {
      if (summary.muted === true) out.push({ id: summary.id, summary, where: 'session' })
      else if (phoneMuted.has(summary.id)) out.push({ id: summary.id, summary, where: 'phone' })
    }
    return out.sort((a, b) => (b.summary?.updatedAt ?? 0) - (a.summary?.updatedAt ?? 0))
  }, [sessions, phoneMuted])
  const registered = (choices?.muted ?? []).filter((id) => !muted.some((m) => m.id === id))

  const change = (patch: Partial<NotificationChoices>, label: string) => {
    haptic.select()
    void set(patch).catch((failure: unknown) =>
      Alert.alert(`没能更改「${label}」`, errorText(failure)),
    )
  }

  const unmute = (entry: (typeof muted)[number]) => {
    haptic.select()
    const summary = entry.summary ?? { id: entry.id }
    void muteSession(link, summary, false).catch((failure: unknown) =>
      Alert.alert('没能取消静音', errorText(failure)),
    )
  }

  const off = !platform.supported || !choices || !link
  const blocked = push === 'off'

  return (
    <Screen readable>
      <Animated.ScrollView
        {...header.scrollProps}
        contentContainerStyle={{
          paddingTop: header.contentTop + space.md,
          paddingHorizontal: space.lg,
          paddingBottom: insets.bottom + space.xxxl,
          gap: space.xxl,
        }}
      >
        {!platform.supported ? (
          <Text style={[typeScale.callout, { color: c.text }]}>
            Android 后台推送将在后续版本支持，当前仅在打开应用时同步状态。
          </Text>
        ) : (
          <ListGroup
            footer={
              blocked
                ? `通知在系统设置里关着，打开后${THIS_DEVICE}才能收到下面这些。`
                : '这些设置存在各台电脑上，只管这台手机收到什么。'
            }
          >
            <ListRow
              title="系统通知权限"
              icon="bell"
              plainIcon
              value={blocked ? '已关闭' : push === 'on' ? '已开启' : undefined}
              external
              onPress={() => void Linking.openSettings()}
            />
          </ListGroup>
        )}

        {host.computers.length > 1 ? (
          <ListGroup header="电脑">
            {host.computers.map((h) => (
              <ListRow
                key={h.id}
                title={computerName(h)}
                icon="desktop"
                plainIcon
                {...(h.id === activeId ? { value: '正在用' } : {})}
                trailing={
                  h.id === computer ? (
                    <Icon name="check" size={18} color={c.tint} weight="semibold" />
                  ) : undefined
                }
                onPress={() => {
                  haptic.select()
                  setChosen(h.id)
                }}
              />
            ))}
          </ListGroup>
        ) : null}

        {platform.supported && loaded.kind !== 'ready' ? (
          <ListGroup>
            <ListRow
              title={
                loaded.kind === 'loading'
                  ? '正在读取…'
                  : loaded.kind === 'unsupported'
                    ? '这台电脑上的纸鸢还不能发通知，请更新它'
                    : loaded.kind === 'failed'
                      ? loaded.text
                      : active
                        ? '连上电脑后才能改'
                        : '连不上这台电脑。在主页选「全部电脑」或切换到它后再改'
              }
              {...(loaded.kind === 'failed' ? { action: true, onPress: reload } : {})}
              {...(loaded.kind === 'unreachable' && !active && computer
                ? { action: true, onPress: () => host.switchTo(computer) }
                : {})}
            />
          </ListGroup>
        ) : null}

        <ListGroup
          header="通知我"
          footer={platform.supported ? '关掉的这类事，这台电脑就不再推送到这台手机。' : undefined}
        >
          {KINDS.map((kind) => (
            <ListRow
              key={kind.key}
              title={kind.title}
              subtitle={kind.subtitle}
              icon={kind.icon}
              plainIcon
              disabled={off}
              trailing={
                <Switch
                  value={choices?.[kind.key] ?? false}
                  disabled={off}
                  onValueChange={(on) => change({ [kind.key]: on }, kind.title)}
                  trackColor={{ true: c.success }}
                  accessibilityLabel={kind.title}
                  testID={`notify-${kind.key}`}
                />
              }
            />
          ))}
        </ListGroup>

        <ListGroup
          footer={
            platform.supported
              ? '开启后，你正在电脑前用纸鸢时，手机不再响；离开电脑一会儿后才推送。'
              : undefined
          }
        >
          <ListRow
            title="仅在我离开电脑时"
            icon="clock"
            plainIcon
            disabled={off}
            trailing={
              <Switch
                value={choices?.onlyAway ?? platform.supported}
                disabled={off}
                onValueChange={(on) => change({ onlyAway: on }, '仅在我离开电脑时')}
                trackColor={{ true: c.success }}
                accessibilityLabel="仅在我离开电脑时"
                testID="notify-only-away"
              />
            }
          />
        </ListGroup>

        <ListGroup
          header="已静音的会话"
          footer={
            muted.length + registered.length === 0
              ? '在会话的菜单里选「静音通知」，它就会列在这里。'
              : '静音的会话不再提醒回复完成和 Agent 通知，批准和提问照常提醒。'
          }
        >
          {muted.length + registered.length === 0 ? (
            <View style={{ paddingVertical: space.md, alignItems: 'center' }}>
              <Text style={[typeScale.footnote, { color: c.textTertiary }]}>没有静音的会话</Text>
            </View>
          ) : null}
          {muted.map((entry) => (
            <ListRow
              key={entry.id}
              title={sessionTitle(entry.summary)}
              {...(entry.where === 'phone' ? { subtitle: '只在这台手机上静音' } : {})}
              icon="bell"
              plainIcon
              iconTint={c.textTertiary}
              trailing={
                <Text
                  style={[typeScale.subhead, { color: c.tint }]}
                  onPress={() => unmute(entry)}
                  accessibilityRole="button"
                  accessibilityLabel={`取消静音 ${sessionTitle(entry.summary)}`}
                >
                  取消静音
                </Text>
              }
            />
          ))}
          {registered.map((id) => (
            <ListRow
              key={id}
              title={sessionTitle(sessions?.get(id))}
              subtitle="已不在会话列表里"
              icon="bell"
              plainIcon
              iconTint={c.textTertiary}
              disabled={off}
              trailing={
                <Text
                  style={[typeScale.subhead, { color: c.tint }]}
                  onPress={() =>
                    change(
                      { muted: (choices?.muted ?? []).filter((other) => other !== id) },
                      '取消静音',
                    )
                  }
                  accessibilityRole="button"
                >
                  取消静音
                </Text>
              }
            />
          ))}
        </ListGroup>
      </Animated.ScrollView>
      <NavBar header={header} title="通知" titleAlways />
    </Screen>
  )
}
