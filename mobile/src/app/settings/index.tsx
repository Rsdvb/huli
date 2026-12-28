// Settings: the computer's Huli Cloud account, this iPhone's own (账号), this iPhone (its name there, notifications, the app
// lock), appearance, the paired computer and how the phone reaches it, and about.

import { useEffect, useState } from 'react'
import { Alert, Animated, Linking, StyleSheet, Switch, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import * as Application from 'expo-application'
import Constants from 'expo-constants'
import { router } from 'expo-router'
import { GITHUB_URL, PRIVACY_URL } from '../../about'
import type { GuestKind } from '@shared/remote/guest-may'
import { admin } from '../../admin'
import { RenameDialog } from '../../components/RenameDialog'
import { Sheet } from '../../components/Sheet'
import { useUpdateRows } from '../../components/UpdateRows'
import { APP_VERSION, pickedRoute } from '../../connection'
import { useCloudStatus } from '../../cloud'
import { useEntryOn, useGuestKind, useHost, useMay } from '../../host'
import { computerName } from '../../store'
import { ON_DEVICE, THIS_DEVICE } from '../../system/device'
import { useCurrentRoute } from '../../system/route'
import { routeName, routesNote } from '../../linkInfo'
import { LIVE_SUPPORTED, useLiveAllowed } from '../../live/activities'
import { authenticate, useBiometryName } from '../../lock'
import { setPrefs, usePrefs, type ThemePref } from '../../prefs'
import { pushChoicesChanged, usePushStatus, type PushStatus } from '../../push/sync'
import { errorText } from '../../sessions'
import { useRoutineList } from '../../routines'
import { haptic } from '../../ui/haptics'
import { HuliIcon } from '../../ui/HuliMark'
import { Icon } from '../../ui/Icon'
import { ListGroup, ListRow } from '../../ui/ListRow'
import { IsolationSettings } from '../../components/IsolationSettings'
import { NavBar } from '../../ui/NavBar'
import { Press } from '../../ui/Press'
import { Screen } from '../../ui/Screen'
import { useCollapsingHeader } from '../../ui/ScrollHeader'
import { radius, space, type as typeScale, useTokens } from '../../ui/tokens'
import { openUrl } from '../../system/openUrl'

const THEME_TEXT: Record<ThemePref, string> = { system: '跟随系统', light: '浅色', dark: '深色' }

const PUSH_TEXT: Record<PushStatus, string> = {
  pending: '—',
  unsupported: '不可用',
  off: '关闭',
  'signed-out': '暂收不到',
  refused: '被 Apple 拒绝',
  on: '开启',
}

/** Huli: what the computer's owner lets each kind of guest do, as the card at the top says it. */
const GUEST_TEXT: Record<GuestKind, string> = {
  full: '你可以用这台电脑开自己的会话，看不到主人的会话和设置。',
  folder: '你可以在主人指定的一个文件夹里开会话，会话只在虚拟机里运行。',
  watch: '你可以看主人共享给你的会话，不能自己开会话。',
  demo: '这是演示用的电脑，里面的 Agent 按写好的剧本回复，每天晚上会重置。',
}

/** The computer's Huli Cloud account, as far as the phone can learn it. */
type Account = { kind: 'unknown' } | { kind: 'signed-out' } | { kind: 'signed-in'; email: string }

function useAccount(push: PushStatus): Account {
  const host = useHost()
  const [account, setAccount] = useState<Account>({ kind: 'unknown' })
  const connected = host.state.kind === 'connected'
  // Huli: the owner's account is not a guest's to read.
  const mayRead = useMay('sharing.status')
  useEffect(() => {
    if (!connected || !host.link || !mayRead) return
    let live = true
    admin(host.link, 'sharing.status').then(
      (status) => {
        if (!live) return
        const email = status.kettu.account?.email
        setAccount(email ? { kind: 'signed-in', email } : { kind: 'signed-out' })
      },
      () => {},
    )
    return () => {
      live = false
    }
  }, [connected, host.link, mayRead])
  // A computer that cannot say (the daemon) still tells notifications whether it is signed in.
  if (account.kind === 'unknown' && push === 'signed-out') return { kind: 'signed-out' }
  return account
}

export default function Settings() {
  const { c } = useTokens()
  const host = useHost()
  const prefs = usePrefs()
  const header = useCollapsingHeader()
  const insets = useSafeAreaInsets()
  const push = usePushStatus()
  const account = useAccount(push)
  const cloud = useCloudStatus()
  const biometry = useBiometryName()
  const liveAllowed = useLiveAllowed()
  const updateRows = useUpdateRows()
  const routines = useRoutineList()
  const routinesOn = useEntryOn('phone.routines')
  // Huli: on a computer the user is a guest of, the rows of what is its owner's alone go.
  const guest = useGuestKind()
  const mayRoutines = useMay('routines.list')
  const mayLoad = useMay('host.load')
  const mayArchive = useMay('sessions.archive')
  const mayRename = useMay('remote.renameDevice')
  // The route can change under a kept link, as when the phone leaves the Wi-Fi.
  const current = useCurrentRoute(true, host.state)
  const [sheet, setSheet] = useState<'theme' | 'language' | null>(null)
  const [renaming, setRenaming] = useState(false)
  const connected = host.state.kind === 'connected'
  const welcome = host.state.kind === 'connected' ? host.state.welcome : null

  const version =
    Application.nativeApplicationVersion ?? Constants.expoConfig?.version ?? APP_VERSION
  const build = Application.nativeBuildVersion
  const enabledRoutines = routines.data?.routines.filter((r) => r.enabled).length
  const agentList = [...host.agents.values()]
  const updates = agentList.filter((a) => a.isDefault && (a.update || a.cli?.update)).length
  const usable = agentList.filter((a) => a.registered !== false).length
  const agentsLine = !host.loaded ? undefined : updates > 0 ? `${updates} 个可更新` : `${usable} 个`

  const toggleLock = async (on: boolean) => {
    const result = await authenticate(on ? `开启${biometry}锁定` : `关闭${biometry}锁定`)
    if (result.ok) {
      haptic.select()
      setPrefs({ lock: on })
    } else if (result.error === 'passcode_not_set' || result.error === 'not_available') {
      haptic.warning()
      Alert.alert(`${THIS_DEVICE}没有设置密码`, '先在系统设置里设置锁屏密码，才能用它锁定纸鸢。')
    }
  }

  const accountCard = (() => {
    if (account.kind === 'signed-in') {
      return { title: account.email, body: `电脑已登录 Kite Cloud，通知经它送到${THIS_DEVICE}。` }
    }
    if (account.kind === 'signed-out') {
      return {
        title: '未登录 Kite Cloud',
        body: `在电脑上的纸鸢里登录 Kite Cloud 后，${THIS_DEVICE}才能收到通知。`,
      }
    }
    if (guest !== null) {
      const name = computerName(host.host)
      return {
        title: guest === 'demo' ? name : `「${name}」的访客`,
        body: GUEST_TEXT[guest],
      }
    }
    return { title: '纸鸢', body: `${ON_DEVICE}看你电脑上的 Agent 在做什么，随时接着聊。` }
  })()

  const route = connected ? (current ? routeName(current) : '已连接') : '未连接'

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
        <View
          style={[styles.hero, { backgroundColor: c.surface, borderColor: c.border }]}
          accessible
          accessibilityLabel={`${accountCard.title}。${accountCard.body}`}
        >
          <HuliIcon size={56} />
          <View style={styles.flex}>
            <Text
              style={[
                typeScale.headline,
                { color: account.kind === 'signed-out' ? c.tint : c.text },
              ]}
              numberOfLines={1}
            >
              {accountCard.title}
            </Text>
            <Text style={[typeScale.footnote, { color: c.textSecondary }]}>{accountCard.body}</Text>
          </View>
        </View>

        <ListGroup header="账号">
          <ListRow
            title="Kite Cloud 账号"
            icon="person"
            plainIcon
            value={cloud.state === 'signed-in' ? cloud.account.email : '未登录'}
            chevron
            onPress={() => router.push('/settings/account')}
          />
        </ListGroup>

        <ListGroup
          header={THIS_DEVICE}
          footer={
            prefs.lock
              ? `离开纸鸢后它会锁定，再打开时需要${biometry}。`
              : `开启后，离开纸鸢一段时间它就会锁定，再打开时需要${biometry}。`
          }
        >
          <ListRow
            title="名称"
            icon="phone"
            plainIcon
            value={host.host?.deviceName ?? '—'}
            {...(mayRename
              ? {
                  chevron: connected,
                  disabled: !connected,
                  onPress: () => setRenaming(true),
                }
              : {})}
          />
          <ListRow
            title="通知"
            icon="bell"
            plainIcon
            value={PUSH_TEXT[push]}
            chevron
            onPress={() => router.push('/settings/notifications')}
          />
          <ListRow
            title="额度提醒"
            subtitle="套餐限额用到 90% 或用完时提醒，每个周期一次"
            icon="chart"
            plainIcon
            trailing={
              <Switch
                value={prefs.limitAlerts}
                onValueChange={(on) => {
                  haptic.select()
                  setPrefs({ limitAlerts: on })
                  void pushChoicesChanged(host.link).catch((failure: unknown) =>
                    Alert.alert('没能更新额度提醒', errorText(failure)),
                  )
                }}
                trackColor={{ true: c.success }}
                accessibilityLabel="额度提醒"
              />
            }
          />
          {LIVE_SUPPORTED ? (
            <ListRow
              title="实时活动"
              subtitle="在锁屏和灵动岛上显示会话进度"
              icon="timer"
              plainIcon
              {...(liveAllowed
                ? {
                    trailing: (
                      <Switch
                        value={prefs.liveActivities}
                        onValueChange={(on) => {
                          haptic.select()
                          setPrefs({ liveActivities: on })
                        }}
                        trackColor={{ true: c.success }}
                        accessibilityLabel="实时活动"
                      />
                    ),
                  }
                : {
                    value: '已在系统设置中关闭',
                    chevron: true,
                    onPress: () => void Linking.openSettings(),
                  })}
            />
          ) : null}
          <ListRow
            title={`需要${biometry}`}
            icon="faceId"
            plainIcon
            trailing={
              <Switch
                value={prefs.lock}
                onValueChange={(on) => void toggleLock(on)}
                trackColor={{ true: c.success }}
                accessibilityLabel={`需要${biometry}`}
              />
            }
          />
          <ListRow
            title={`${biometry}与锁定`}
            icon="lock"
            plainIcon
            chevron
            onPress={() => router.push('/settings/lock')}
          />
        </ListGroup>

        <ListGroup header="外观">
          <ListRow
            title="主题"
            icon="theme"
            plainIcon
            value={THEME_TEXT[prefs.theme]}
            trailing={<Icon name="upDown" size={14} color={c.textTertiary} weight="semibold" />}
            onPress={() => setSheet('theme')}
          />
          <ListRow
            title="语言"
            icon="language"
            plainIcon
            value="简体中文"
            chevron
            onPress={() => setSheet('language')}
          />
        </ListGroup>

        <ListGroup
          header="电脑"
          footer={
            mayRoutines
              ? `定时任务按计划在你的电脑上运行，无论${THIS_DEVICE}是否连得上。`
              : undefined
          }
        >
          <ListRow
            title="已配对的电脑"
            icon="desktop"
            plainIcon
            value={
              host.computers.length > 1
                ? `${host.computers.length} 台 · 正在用 ${computerName(host.host)}`
                : computerName(host.host)
            }
            chevron
            onPress={() => router.push('/settings/computers')}
          />
          {mayLoad ? (
            <ListRow
              title="电脑负载"
              icon="chart"
              plainIcon
              chevron
              disabled={!connected}
              onPress={() => router.push('/settings/load')}
            />
          ) : null}
          {routinesOn && mayRoutines ? (
            <ListRow
              title="定时任务"
              icon="history"
              plainIcon
              value={enabledRoutines === undefined ? '—' : `${enabledRoutines} 个开着`}
              chevron
              onPress={() => router.navigate('/routines')}
            />
          ) : null}
          {mayArchive ? (
            <ListRow
              title="已归档的会话"
              icon="archive"
              plainIcon
              chevron
              onPress={() => router.push('/archived')}
            />
          ) : null}
          {guest === null ? (
            <ListRow
              title="回收站"
              icon="trash"
              plainIcon
              chevron
              onPress={() => router.push('/recycle-bin')}
            />
          ) : null}
        </ListGroup>

        {guest === null || guest === 'full' ? <IsolationSettings key={host.host?.id} /> : null}
        {guest === null ? (
          <ListGroup
            header="电脑上的纸鸢"
            footer="这些都存在电脑上，在这里改和在电脑上改一样，对所有配对的设备都生效。"
          >
            <ListRow
              title="Agent"
              icon="sparkles"
              plainIcon
              value={agentsLine}
              chevron
              onPress={() => router.push('/settings/agents')}
            />
            <ListRow
              title="插件市场"
              icon="store"
              plainIcon
              chevron
              onPress={() => router.push('/settings/market')}
            />
            <ListRow
              title="MCP 服务器"
              icon="server"
              plainIcon
              chevron
              onPress={() => router.push('/settings/mcp')}
            />
            <ListRow
              title="记忆"
              icon="brain"
              plainIcon
              chevron
              onPress={() => router.push('/settings/memory')}
            />
            <ListRow
              title="项目"
              icon="folder"
              plainIcon
              value={host.loaded ? `${host.projects.length} 个` : undefined}
              chevron
              onPress={() => router.push('/settings/projects')}
            />
            <ListRow
              title="Agent 网络"
              icon="globe"
              plainIcon
              chevron
              onPress={() => router.push('/settings/network')}
            />
          </ListGroup>
        ) : null}

        {guest === null ? (
          <ListGroup header="权限与数据">
            <ListRow
              title="产物权限"
              icon="shield"
              plainIcon
              chevron
              onPress={() => router.push('/settings/artifacts')}
            />
            <ListRow
              title="设备"
              icon="phone"
              plainIcon
              chevron
              onPress={() => router.push('/settings/devices')}
            />
            <ListRow
              title="用量记录"
              icon="chart"
              plainIcon
              chevron
              onPress={() => router.push('/settings/usage')}
            />
          </ListGroup>
        ) : null}

        <ListGroup
          header="连接"
          footer={routesNote(!!host.host?.relay, host.host ? pickedRoute(host.host) : null)}
        >
          <ListRow
            title="线路"
            icon="network"
            plainIcon
            value={route}
            chevron
            onPress={() => router.push('/settings/computer')}
          />
        </ListGroup>

        <ListGroup header="关于">
          <ListRow
            title="版本"
            icon="info"
            plainIcon
            value={build ? `${version} (${build})` : version}
          />
          {updateRows}
          <ListRow
            title="GitHub"
            icon="code"
            plainIcon
            external
            onPress={() => openUrl(GITHUB_URL)}
          />
          <ListRow
            title="隐私"
            icon="hand"
            plainIcon
            external
            onPress={() => openUrl(PRIVACY_URL)}
          />
          <ListRow
            title="致谢"
            icon="doc"
            plainIcon
            chevron
            onPress={() => router.push('/settings/licenses')}
          />
        </ListGroup>

        <Press
          onPress={() => openUrl(GITHUB_URL)}
          scale={false}
          accessibilityRole="link"
          style={styles.footer}
        >
          <Text style={[typeScale.caption, { color: c.textTertiary }]}>
            {/* eslint-disable-next-line kettu/no-upstream-name -- the license's attribution */}
            纸鸢 {version} · 基于 Kettu，AGPL-3.0
          </Text>
        </Press>
      </Animated.ScrollView>
      <NavBar header={header} title="设置" titleAlways />

      <Sheet
        visible={sheet === 'theme'}
        title="主题"
        items={(Object.keys(THEME_TEXT) as ThemePref[]).map((key) => ({
          key,
          label: THEME_TEXT[key],
          checked: prefs.theme === key,
          testID: `theme-${key}`,
          onPress: () => {
            haptic.select()
            setPrefs({ theme: key })
          },
        }))}
        onClose={() => setSheet(null)}
      />
      <Sheet
        visible={sheet === 'language'}
        title="语言"
        message="纸鸢目前只有简体中文。"
        items={[{ key: 'zh', label: '简体中文', checked: true, onPress: () => {} }]}
        onClose={() => setSheet(null)}
      />
      <RenameDialog
        visible={renaming}
        heading={`${THIS_DEVICE}的名称`}
        placeholder="名称"
        noReset
        maxLength={64}
        title={host.host?.deviceName ?? ''}
        onClose={() => setRenaming(false)}
        onSave={async (name) => {
          if (!name || !host.link || !welcome) throw new Error('名称不能为空。')
          const answer = await admin(host.link, 'remote.renameDevice', {
            id: welcome.device.id,
            name,
          })
          if (answer === 'not_renamed') throw new Error('电脑没有接受这个名称。')
          host.renamedDevice(name)
        }}
      />
    </Screen>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, gap: 2 },
  hero: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.lg,
    padding: space.lg,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
  },
  footer: { alignItems: 'center', paddingVertical: space.sm },
})
