// Settings › 电脑负载: the shown computer's CPU, memory, disk, network and power, as Kettu's iOS
// HostLoadPage shows them. The computer reads its load only while a client watches
// (`host.load.watch`, a lease of LOAD_LEASE_MS) and sends `host.load` every LOAD_READ_MS; this page
// watches while it is in front and the app is, renews the lease meanwhile, and lets go on leaving,
// so nothing runs on either side otherwise.

import { useEffect, useState } from 'react'
import { Animated, AppState, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useIsFocused } from 'expo-router'
import Svg, { Polyline } from 'react-native-svg'
import {
  BATTERY_CRITICAL_PERCENT,
  BATTERY_WARN_PERCENT,
  DISK_CRITICAL_BYTES,
  DISK_WARN_BYTES,
  LOAD_LEASE_MS,
  primaryPowerReading,
  type HostLoad,
  type HostLoadWatch,
} from '@shared/host-load'
import type { HostLink } from '@shared/remote/link'
import { formatBytes } from '../../attachments'
import { useHost } from '../../host'
import { hostErrorText } from '../../hostErrors'
import { computerName } from '../../store'
import { Ring } from '../../ui/charts'
import { ListGroup, ListRow } from '../../ui/ListRow'
import { NavBar } from '../../ui/NavBar'
import { Screen } from '../../ui/Screen'
import { useCollapsingHeader } from '../../ui/ScrollHeader'
import { radius, space, type as typeScale, useTokens } from '../../ui/tokens'

/** Readings kept for the curves: two minutes at one every two seconds. */
const KEPT = 60
/** Renewed well before the lease runs out. */
const RENEW_MS = LOAD_LEASE_MS * 0.6

type Watch =
  { kind: 'idle' } | { kind: 'failed'; text: string } | { kind: 'live'; history: HostLoad[] }

function useLoad(link: HostLink | null, on: boolean): Watch {
  const [watch, setWatch] = useState<Watch>({ kind: 'idle' })
  useEffect(() => {
    if (!link || !on) return
    let live = true
    const take = (load: HostLoad) =>
      setWatch((was) => ({
        kind: 'live',
        history: [...(was.kind === 'live' ? was.history : []), load].slice(-KEPT),
      }))
    const ask = () =>
      (link.request('host.load.watch', undefined) as Promise<HostLoadWatch>).then(
        (answer) => live && take(answer.load),
        (failure: unknown) =>
          live &&
          setWatch({ kind: 'failed', text: hostErrorText(failure, '没能读到电脑的负载。') }),
      )
    const off = link.onMessage((message) => {
      if (live && message.type === 'host.load') take((message as { load: HostLoad }).load)
    })
    void ask()
    const renew = setInterval(() => void ask(), RENEW_MS)
    return () => {
      live = false
      off()
      clearInterval(renew)
      void link.request('host.load.unwatch', undefined).catch(() => {})
    }
  }, [link, on])
  return watch
}

function useAppActive(): boolean {
  const [active, setActive] = useState(AppState.currentState === 'active')
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => setActive(next === 'active'))
    return () => subscription.remove()
  }, [])
  return active
}

const MEMORY_TEXT = { plenty: '充足', tight: '偏紧', critical: '紧张', unknown: '' } as const

function rate(bytesPerSecond: number): string {
  return `${formatBytes(Math.round(bytesPerSecond))}/s`
}

/** A small curve of the last readings, from 0 to `max`. */
function Curve(props: { values: number[]; max: number; color: string }) {
  const width = 120
  const height = 36
  if (props.values.length < 2) return <View style={{ width, height }} />
  const step = width / (KEPT - 1)
  const start = width - step * (props.values.length - 1)
  const points = props.values
    .map((v, i) => {
      const y = height - (Math.min(v, props.max) / (props.max || 1)) * (height - 2) - 1
      return `${(start + i * step).toFixed(1)},${y.toFixed(1)}`
    })
    .join(' ')
  return (
    <Svg width={width} height={height}>
      <Polyline
        points={points}
        fill="none"
        stroke={props.color}
        strokeWidth={2}
        strokeLinejoin="round"
      />
    </Svg>
  )
}

export default function LoadSettings() {
  const { c } = useTokens()
  const host = useHost()
  const header = useCollapsingHeader()
  const insets = useSafeAreaInsets()
  const focused = useIsFocused()
  const active = useAppActive()
  const connected = host.state.kind === 'connected'
  const watch = useLoad(connected ? host.link : null, focused && active)
  const history = watch.kind === 'live' ? watch.history : []
  const load = history[history.length - 1]

  const tone = (level: 'ok' | 'warn' | 'critical') =>
    level === 'critical' ? c.danger : level === 'warn' ? c.warning : c.success
  const memoryShare = load ? load.memory.used / Math.max(1, load.memory.total) : 0
  const memoryTone = tone(
    load?.memory.state === 'critical' ? 'critical' : load?.memory.state === 'tight' ? 'warn' : 'ok',
  )
  const cpuTone = tone(
    (load?.cpu.percent ?? 0) >= 90 ? 'critical' : (load?.cpu.percent ?? 0) >= 70 ? 'warn' : 'ok',
  )
  const power = primaryPowerReading(load?.power)
  const battery = load?.battery
  const disk = load?.disk

  const status = !connected
    ? '连上电脑后才能看负载。'
    : watch.kind === 'failed'
      ? watch.text
      : !load
        ? '正在读取…'
        : null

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
        {status ? (
          <Text style={[typeScale.callout, styles.status, { color: c.textSecondary }]}>
            {status}
          </Text>
        ) : null}
        {load ? (
          <>
            <View style={styles.tiles}>
              <View style={[styles.tile, { backgroundColor: c.surface, borderColor: c.border }]}>
                <View style={styles.tileHead}>
                  <Ring size={44} progress={load.cpu.percent / 100} color={cpuTone}>
                    <Text style={[typeScale.caption, { color: c.text }]}>
                      {Math.round(load.cpu.percent)}
                    </Text>
                  </Ring>
                  <View style={styles.flex}>
                    <Text style={[typeScale.subhead, { color: c.text }]}>CPU</Text>
                    <Text style={[typeScale.footnote, { color: c.textSecondary }]}>
                      {`${Math.round(load.cpu.percent)}% · ${load.cpu.cores} 核`}
                    </Text>
                  </View>
                </View>
                <Curve values={history.map((l) => l.cpu.percent)} max={100} color={cpuTone} />
              </View>
              <View style={[styles.tile, { backgroundColor: c.surface, borderColor: c.border }]}>
                <View style={styles.tileHead}>
                  <Ring size={44} progress={memoryShare} color={memoryTone}>
                    <Text style={[typeScale.caption, { color: c.text }]}>
                      {Math.round(memoryShare * 100)}
                    </Text>
                  </Ring>
                  <View style={styles.flex}>
                    <Text style={[typeScale.subhead, { color: c.text }]}>内存</Text>
                    <Text style={[typeScale.footnote, { color: c.textSecondary }]}>
                      {[
                        `${formatBytes(load.memory.used)} / ${formatBytes(load.memory.total)}`,
                        MEMORY_TEXT[load.memory.state],
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </Text>
                  </View>
                </View>
                <Curve
                  values={history.map((l) => l.memory.used)}
                  max={load.memory.total}
                  color={memoryTone}
                />
              </View>
            </View>

            <ListGroup
              header={computerName(host.host)}
              footer={
                load.container
                  ? '在容器里运行：CPU 和内存是容器的限额，磁盘和网络是它自己的。'
                  : '每 2 秒更新一次，只在这页打开时读取。'
              }
            >
              {disk ? (
                <ListRow
                  title="磁盘"
                  icon="box"
                  plainIcon
                  {...(disk.free < DISK_WARN_BYTES
                    ? { iconTint: disk.free < DISK_CRITICAL_BYTES ? c.danger : c.warning }
                    : {})}
                  value={`剩 ${formatBytes(disk.free)} / ${formatBytes(disk.total)}`}
                />
              ) : null}
              {load.io ? (
                <ListRow
                  title="磁盘读写"
                  icon="upDown"
                  plainIcon
                  value={`读 ${rate(load.io.readPerSecond)} · 写 ${rate(load.io.writePerSecond)}`}
                />
              ) : null}
              {load.network ? (
                <ListRow
                  title="网络"
                  icon="network"
                  plainIcon
                  value={`↓ ${rate(load.network.receivePerSecond)} · ↑ ${rate(load.network.sendPerSecond)}`}
                />
              ) : null}
              {battery ? (
                <ListRow
                  title="电池"
                  icon="timer"
                  plainIcon
                  {...(battery.onBattery &&
                  battery.percent !== undefined &&
                  battery.percent <= BATTERY_WARN_PERCENT
                    ? {
                        iconTint:
                          battery.percent <= BATTERY_CRITICAL_PERCENT ? c.danger : c.warning,
                      }
                    : {})}
                  value={[
                    battery.percent !== undefined ? `${Math.round(battery.percent)}%` : null,
                    battery.charging ? '充电中' : battery.onBattery ? '使用电池' : '接通电源',
                    battery.minutesLeft !== undefined
                      ? `${battery.charging ? '充满还要' : '还能用'} ${Math.floor(battery.minutesLeft / 60)} 小时 ${Math.round(battery.minutesLeft % 60)} 分`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                />
              ) : null}
              {power ? (
                <ListRow
                  title={power.kind === 'system' ? '整机功耗' : 'CPU 功耗'}
                  icon="sparkles"
                  plainIcon
                  value={`${power.watts.toFixed(1)} W`}
                />
              ) : null}
            </ListGroup>
          </>
        ) : null}
      </Animated.ScrollView>
      <NavBar header={header} title="电脑负载" titleAlways />
    </Screen>
  )
}

const styles = StyleSheet.create({
  status: { textAlign: 'center', paddingVertical: space.xl },
  tiles: { gap: space.md },
  tile: {
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    padding: space.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
  },
  tileHead: { flexDirection: 'row', alignItems: 'center', gap: space.md, flex: 1 },
  flex: { flex: 1, gap: 2 },
})
