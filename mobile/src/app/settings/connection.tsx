// Settings › 已配对的电脑 › one computer › 连接诊断: whether the phone knows the computer's relay
// and would dial it, how the last try of each route went and why it failed, and 测试中转, which
// dials each relay endpoint separately and says how each went. Lets the owner see
// in seconds why the phone never connects through the relay.

import { useState, useSyncExternalStore } from 'react'
import { ActivityIndicator, Animated } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { router, useLocalSearchParams } from 'expo-router'
import { RELAY_URL } from '@shared/remote/relay'
import { useCloudStatus, useRelayRegions } from '../../cloud'
import { routeDiagnostics, routeKind, testRelayOf, usableAddresses } from '../../connection'
import { useHost } from '../../host'
import { hostPort, ROUTE_NAMES } from '../../linkInfo'
import type { RelayTest } from '../../relay'
import {
  failureText,
  relayReadiness,
  relayRuleHosts,
  type RelayReadiness,
  type RouteAttempt,
} from '../../routeDiag'
import { ago } from '../../sessions'
import { EmptyState } from '../../ui/EmptyState'
import { haptic } from '../../ui/haptics'
import { ListGroup, ListRow } from '../../ui/ListRow'
import { NavBar } from '../../ui/NavBar'
import { Screen } from '../../ui/Screen'
import { useCollapsingHeader } from '../../ui/ScrollHeader'
import { space, useTokens } from '../../ui/tokens'

const READINESS: Record<RelayReadiness, string> = {
  ready: '会：Tailscale 和局域网都连不上时走中转',
  none_known: '不会：电脑没告诉手机中转。在电脑上登录 Kite Cloud 并打开中转，再让手机连上一次',
  signed_out: '不会：手机没登录 Kite Cloud，拿不到中转令牌',
  direct_only: '不会：这台电脑选了「只走直连」',
}

const RELAY_HOST = new URL(RELAY_URL).host

function outcomeText(outcome: {
  ok: boolean
  failure?: RouteAttempt['failure']
  status?: number
  reason?: string
  detail?: string
}): string {
  if (outcome.ok) return '成功'
  const text = failureText(outcome.failure ?? 'error', outcome.status, outcome.reason)
  return outcome.detail ? `${text}（${outcome.detail}）` : text
}

function attemptText(attempt: RouteAttempt | undefined): string {
  if (!attempt) return '这次打开 App 后还没试过'
  const when = `${ago(attempt.at)} · ${attempt.ms} ms`
  if (attempt.entries?.[0]?.cancelled && attempt.key !== 'relay')
    return '其他节点已连上，已停止尝试 · ' + when
  return outcomeText(attempt) + ' · ' + when
}

function testText(test: RelayTest): { title: string; subtitle: string }[] {
  if (test.token !== 'ok') {
    return [
      {
        title: '中转令牌',
        subtitle: failureText(test.token === 'no_token' ? 'no_token' : 'signed_out'),
      },
    ]
  }
  return [
    { title: '中转令牌', subtitle: '拿到了' },
    ...test.entries.map((attempt) => {
      return {
        title: attempt.label ?? new URL(attempt.key).host,
        subtitle: `${outcomeText(attempt)} · ${attempt.ms} ms`,
      }
    }),
  ]
}

export default function ConnectionDiagnostics() {
  const { c } = useTokens()
  const host = useHost()
  const params = useLocalSearchParams<{ id?: string }>()
  const header = useCollapsingHeader()
  const insets = useSafeAreaInsets()
  const regions = useRelayRegions()
  const signedIn = useCloudStatus().state === 'signed-in'
  const computer = params.id ? (host.computers.find((h) => h.id === params.id) ?? null) : host.host
  const diagnostics = useSyncExternalStore(
    (listener) => routeDiagnostics.subscribe(listener),
    () => routeDiagnostics.get(computer?.id ?? ''),
  )
  const [testing, setTesting] = useState(false)
  const [test, setTest] = useState<RelayTest | null>(null)

  if (!computer) {
    return (
      <Screen readable>
        <Animated.View style={{ paddingTop: header.height }}>
          <EmptyState
            icon="desktop"
            title="这台电脑已解除配对"
            action={{ label: '返回', onPress: () => router.back() }}
          />
        </Animated.View>
        <NavBar header={header} title="连接诊断" titleAlways />
      </Screen>
    )
  }

  const readiness = relayReadiness(computer, signedIn)
  const addresses = usableAddresses(computer.addresses)
  const runTest = () => {
    if (testing) return
    const started = testRelayOf(computer)
    if (!started) return
    haptic.tap()
    setTesting(true)
    setTest(null)
    void started
      .then(setTest, () => setTest({ token: 'ok', entries: [] }))
      .finally(() => setTesting(false))
  }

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
        <ListGroup header="中转">
          <ListRow
            title="手机登录 Kite Cloud"
            value={signedIn ? '已登录' : '未登录'}
            chevron={!signedIn}
            {...(!signedIn ? { onPress: () => router.push('/settings/account') } : {})}
          />
          <ListRow
            title="电脑给的中转"
            value={computer.relay ? '知道' : '不知道'}
            {...(computer.relay ? { subtitle: computer.relay.urls.join('、') || RELAY_HOST } : {})}
          />
          <ListRow title="会不会走中转" subtitle={READINESS[readiness]} />
        </ListGroup>

        <ListGroup
          header="各线路上次尝试"
          footer="只记这次打开 App 之后的。失败原因也会在连上电脑后写进电脑的日志。"
        >
          {addresses.map((address) => {
            const key = `${address.host}:${address.port}`
            return (
              <ListRow
                key={key}
                title={`${ROUTE_NAMES[routeKind(address)]} ${hostPort(address)}`}
                subtitle={attemptText(diagnostics.attempts.get(key))}
              />
            )
          })}
          <ListRow
            title="中转"
            subtitle={
              computer.relay || diagnostics.attempts.get('relay')
                ? attemptText(diagnostics.attempts.get('relay'))
                : failureText('none_known')
            }
          />
          {[...diagnostics.attempts.values()].map((attempt) =>
            attempt.kind === 'relay' && attempt.key !== 'relay' && attempt.label ? (
              <ListRow key={attempt.key} title={attempt.label} subtitle={attemptText(attempt)} />
            ) : null,
          )}
        </ListGroup>

        <ListGroup
          header="测试中转"
          footer="分别测试各区域节点和主站入口，连上后立即断开，不影响当前连接。"
        >
          <ListRow
            title={testing ? '正在测试…' : '测试中转'}
            action
            disabled={testing || !computer.relay}
            {...(!computer.relay ? { subtitle: failureText('none_known') } : {})}
            trailing={
              testing ? <ActivityIndicator size="small" color={c.textSecondary} /> : undefined
            }
            onPress={runTest}
          />
          {test
            ? testText(test).map((row) => (
                <ListRow key={row.title} title={row.title} subtitle={row.subtitle} />
              ))
            : null}
        </ListGroup>
        <ListGroup
          header="代理直连规则"
          footer="使用 Karing、Stash 等代理 App 时，请将这些域名和 IP 设为直连。使用假 IP（fake-ip）时，还需让这些域名使用真实解析。"
        >
          {relayRuleHosts(regions).map((hostname) => (
            <ListRow key={hostname} title={hostname} />
          ))}
        </ListGroup>
      </Animated.ScrollView>
      <NavBar header={header} title="连接诊断" titleAlways />
    </Screen>
  )
}
