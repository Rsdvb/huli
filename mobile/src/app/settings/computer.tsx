// Settings › 已配对的电脑 › one computer: how the phone reaches it, the way the user picked and the
// addresses it tries, and switching to it, renaming, reconnecting or unpairing. Without an `id`,
// the active computer.

import { Animated, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { router, useLocalSearchParams } from 'expo-router'
import {
  lineColor,
  useComputerActions,
  useComputerLine,
  useReach,
} from '../../components/ComputerSheet'
import { useCloudStatus, useRelayRegions } from '../../cloud'
import { pickedRoute, routeKind, usableAddresses } from '../../connection'
import { rerouteFleet } from '../../fleet'
import { useEntryOn, useHost } from '../../host'
import { hostPort, osName, platformOf, ROUTE_NAMES, ROUTE_PICKS, routesNote } from '../../linkInfo'
import { officialRegions } from '../../relayRegions'
import { regionName } from '../../routeDiag'
import { ago } from '../../sessions'
import { computerName } from '../../store'
import { THIS_DEVICE } from '../../system/device'
import { useCurrentRoute } from '../../system/route'
import { EmptyState } from '../../ui/EmptyState'
import { haptic } from '../../ui/haptics'
import { Icon } from '../../ui/Icon'
import { ListGroup, ListRow } from '../../ui/ListRow'
import { NavBar } from '../../ui/NavBar'
import { OsIcon } from '../../ui/OsIcon'
import { Screen } from '../../ui/Screen'
import { useCollapsingHeader } from '../../ui/ScrollHeader'
import { radius, space, type as typeScale, useTokens } from '../../ui/tokens'

export default function Computer() {
  const { c } = useTokens()
  const host = useHost()
  const params = useLocalSearchParams<{ id?: string }>()
  const header = useCollapsingHeader()
  const insets = useSafeAreaInsets()
  const computer = params.id ? (host.computers.find((h) => h.id === params.id) ?? null) : host.host
  const active = !!computer && computer.id === host.host?.id
  const reach = useReach(!active)
  const line = useComputerLine(reach)
  const actions = useComputerActions()
  const route = useCurrentRoute(!!active, host.state)
  const welcome = active && host.state.kind === 'connected' ? host.state.welcome : null
  const connected = welcome !== null
  const devServers = useEntryOn('phone.devServers')
  // The relay takes the phone's own Kite Cloud sign-in too.
  const regions = useRelayRegions()
  const signedIn = useCloudStatus().state === 'signed-in'

  if (!computer) {
    return (
      <Screen readable>
        <View style={{ paddingTop: header.height }}>
          <EmptyState
            icon="desktop"
            title="这台电脑已解除配对"
            action={{ label: '返回', onPress: () => router.back() }}
          />
        </View>
        <NavBar header={header} title="电脑" titleAlways />
      </Screen>
    )
  }

  const status = line(computer)
  const platform = platformOf(computer, welcome?.host.platform)
  const addresses = usableAddresses(computer.addresses)
  const current = connected && route?.kind === 'direct' ? hostPort(route.address) : null
  const busy = actions.busy.has(computer.id)
  const picked = pickedRoute(computer)
  const choices = officialRegions(regions, computer.relay)
  const preferred = computer.relayRegion ?? null
  const unavailable = preferred && !choices.some((r) => r.id === preferred)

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
        <View style={styles.hero}>
          <View style={[styles.heroIcon, { backgroundColor: c.fill }]}>
            <OsIcon platform={platform} size={30} />
          </View>
          <Text style={[typeScale.title, styles.center, { color: c.text }]} numberOfLines={2}>
            {computerName(computer)}
          </Text>
          <View style={styles.statusLine}>
            <View style={[styles.dot, { backgroundColor: lineColor(c, status.tone) }]} />
            <Text style={[typeScale.subhead, styles.shrink, { color: c.textSecondary }]}>
              {status.text}
            </Text>
          </View>
        </View>

        <ListGroup>
          <ListRow
            title="在手机上的名称"
            value={computerName(computer)}
            chevron
            onPress={() => actions.rename(computer)}
          />
          {computer.label ? <ListRow title="电脑自己的名称" value={computer.name} /> : null}
          <ListRow title="系统" value={osName(platform)} />
          {welcome ? <ListRow title="电脑上的纸鸢" value={welcome.host.version} /> : null}
          <ListRow title={`${THIS_DEVICE}在电脑上叫`} value={computer.deviceName || '—'} />
          {!active ? (
            <ListRow
              title="上次在线"
              value={computer.lastSeen ? ago(computer.lastSeen) : '还没连上过'}
            />
          ) : null}
        </ListGroup>

        {connected && devServers ? (
          <ListGroup footer="电脑上正在运行的开发服务器，点一下就能在手机上预览。">
            <ListRow
              title="开发服务器"
              icon="server"
              chevron
              onPress={() => router.push('/dev-servers')}
            />
          </ListGroup>
        ) : null}

        <ListGroup header="线路">
          {ROUTE_PICKS.map((option) => {
            const offered =
              option.pick === 'relay'
                ? !!computer.relay && signedIn
                : option.pick === 'direct'
                  ? addresses.length > 0
                  : true
            return (
              <ListRow
                key={option.title}
                title={option.title}
                subtitle={
                  offered
                    ? option.subtitle
                    : option.pick === 'direct'
                      ? '电脑没有给出地址'
                      : !computer.relay
                        ? '这台电脑没有登录 Kite Cloud'
                        : '手机还没登录 Kite Cloud'
                }
                disabled={!offered}
                trailing={
                  picked === option.pick ? (
                    <Icon name="check" size={18} color={c.tint} weight="semibold" />
                  ) : undefined
                }
                onPress={() => {
                  if (picked === option.pick) return
                  haptic.select()
                  host.setRoute(computer.id, option.pick)
                  rerouteFleet(computer.id)
                }}
              />
            )
          })}
        </ListGroup>

        {computer.relay ? (
          <ListGroup
            header="首选官方中转区域"
            footer={
              unavailable
                ? '首选区域暂不可用，当前自动择优。区域恢复后会再次优先尝试。'
                : choices.length === 0
                  ? '暂时没有可选的官方区域，仍可自动连接。'
                  : '仅在使用中转时生效。首选节点连不上时，会自动尝试其他节点。'
            }
          >
            {[null, ...choices].map((region) => {
              const id = region?.id ?? null
              const selected = id === preferred
              return (
                <ListRow
                  key={id === null ? 'auto' : 'region:' + id}
                  title={region ? regionName(region) : '自动择优'}
                  subtitle={region ? new URL(region.url).host : undefined}
                  trailing={
                    selected ? (
                      <Icon name="check" size={18} color={c.tint} weight="semibold" />
                    ) : undefined
                  }
                  onPress={() => {
                    if (selected) return
                    haptic.select()
                    host.setRelayRegion(computer.id, id)
                  }}
                />
              )
            })}
          </ListGroup>
        ) : null}

        <ListGroup header="地址" footer={routesNote(!!computer.relay, picked)}>
          {addresses.length === 0 ? (
            <ListRow title="电脑没有给出地址" />
          ) : (
            addresses.map((a) => {
              const text = hostPort(a)
              return (
                <ListRow
                  key={text}
                  title={ROUTE_NAMES[routeKind(a)]}
                  subtitle={text}
                  trailing={
                    text === current ? (
                      <Text style={[typeScale.footnote, { color: c.success }]}>当前线路</Text>
                    ) : undefined
                  }
                />
              )
            })
          )}
          {computer.relay ? (
            <ListRow
              key="relay"
              title="中转"
              subtitle={
                signedIn
                  ? connected && route?.kind === 'relay'
                    ? 'Kite Cloud · ' + (route.region ?? '主站')
                    : 'Kite Cloud'
                  : 'Kite Cloud · 手机没登录，不会走中转'
              }
              trailing={
                connected && route?.kind === 'relay' ? (
                  <Text style={[typeScale.footnote, { color: c.success }]}>当前线路</Text>
                ) : undefined
              }
            />
          ) : null}
        </ListGroup>

        <ListGroup footer="各条线路上次连得怎么样、为什么没走中转，以及测试中转。">
          <ListRow
            title="连接诊断"
            icon="network"
            chevron
            onPress={() =>
              router.push({ pathname: '/settings/connection', params: { id: computer.id } })
            }
          />
        </ListGroup>

        <ListGroup>
          {!active ? (
            <ListRow
              title="切换到这台电脑"
              icon="desktop"
              plainIcon
              action
              disabled={busy}
              onPress={() => actions.switchTo(computer)}
            />
          ) : null}
          {active && !connected ? (
            <ListRow
              title="立即重连"
              icon="refresh"
              plainIcon
              action
              onPress={() => {
                haptic.tap()
                host.retry()
              }}
            />
          ) : null}
          <ListRow
            title={busy ? '正在解除配对…' : '解除配对'}
            destructive
            disabled={busy}
            leading={<Icon name="close" size={18} color={c.danger} />}
            onPress={() =>
              actions.unpair(computer, () => {
                if (router.canGoBack()) router.back()
              })
            }
          />
        </ListGroup>
      </Animated.ScrollView>
      <NavBar header={header} title={computerName(computer)} titleAlways />
      {actions.element}
    </Screen>
  )
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', gap: space.sm, paddingTop: space.md },
  heroIcon: {
    width: 72,
    height: 72,
    borderRadius: radius.xl,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: space.xs,
  },
  center: { textAlign: 'center' },
  statusLine: { flexDirection: 'row', alignItems: 'center', gap: space.sm - 2 },
  shrink: { flexShrink: 1 },
  dot: { width: 8, height: 8, borderRadius: 4 },
})
