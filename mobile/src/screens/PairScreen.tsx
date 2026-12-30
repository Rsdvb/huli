// Pairing: scan the code the computer shows in Settings › Remote access, or paste its link; the
// owner then allows the phone on the computer. Or sign in to Huli Cloud and pick a computer of the
// account, which the owner allows the same way, comparing a code instead of scanning one.

import { useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Platform,
  ScrollView,
  Settings,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import { Image } from 'expo-image'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { CameraView, useCameraPermissions } from 'expo-camera'
import type { KeyPair } from '@shared/remote/noise'
import type { Paired, PairFailure } from '@shared/remote/pair'
import type { PairingPayload } from '@shared/remote/pairing'
import { PRIVACY_URL } from '../about'
import { SIGN_IN_FAILURES, signIn, useCloudStatus } from '../cloud'
import { AccountComputers } from '../components/AccountComputers'
import { pairWith, parseScanned } from '../connection'
import { ROUTE_NAMES } from '../linkInfo'
import { failureText, type RouteAttempt } from '../routeDiag'
import { offerPairing, onPairing, takePairing } from '../pairLink'
import type { SavedHost } from '../store'
import { openUrl } from '../system/openUrl'
import { GlassBackdrop } from '../ui/Glass'
import { haptic } from '../ui/haptics'
import { Icon } from '../ui/Icon'
import { Press } from '../ui/Press'
import { Screen } from '../ui/Screen'
import { radius, size as sizes, space, type as typeScale, useTokens } from '../ui/tokens'

const FAILURES: Record<PairFailure, string> = {
  void: '这个配对码已经失效或用过了，请在电脑上重新显示二维码。',
  rejected: '电脑上拒绝了这台手机。',
  unreachable: '连不上电脑。请确认电脑已开启远程访问，并检查下方的直连和中转测试结果。',
  update_client: '这个 App 版本太旧，电脑上的纸鸢不支持，请更新 App。',
  update_host: '电脑上的纸鸢版本太旧，请先更新电脑端。',
  relay_off: '这个配对码需要中转。请在电脑上检查中转设置，或使用直连配对码。',
  wrong_account: '这个配对码属于另一个账号。',
  other_account:
    '这个码只给电脑主人自己的设备用，而这台手机登录的是另一个账号。请主人在电脑的「设置 › 远程与电脑 › 访客」里点「添加访客」，按你的 Kite Cloud 用户名添加，或者用那里生成的码。',
  host_offline: '电脑现在不在线。',
  own_relay: '请检查电脑提供的自建中转地址和证书，或使用直连配对码。',
  other_relay: '这个配对码不经过这台中继。请在电脑上重新显示二维码。',
}

const STEPS = [
  '在电脑上的纸鸢里打开「设置 › 远程与电脑」并开启。',
  '手机和电脑连同一个网络，或者都开着 Tailscale。',
  '扫描电脑上显示的二维码，再在电脑上点「允许」。',
]

type Step =
  { kind: 'start'; error: string | null } | { kind: 'scan' } | { kind: 'working'; text: string }

export function PairScreen(props: {
  notice: string | null
  onPaired(host: SavedHost, key: KeyPair, paired: Paired): void
  /** Pairing one more computer, from a sheet that can be closed. */
  onCancel?: () => void
}) {
  const { c } = useTokens()
  const insets = useSafeAreaInsets()
  const [permission, requestPermission] = useCameraPermissions()
  const [step, setStep] = useState<Step>({ kind: 'start', error: props.notice })
  const [pasting, setPasting] = useState(false)
  const [link, setLink] = useState('')
  // Each route the code names and how its last try went, shown while pairing and after it failed.
  const [routes, setRoutes] = useState<RouteAttempt[]>([])
  const scanned = useRef(false)

  const run = async (payload: PairingPayload | null) => {
    if (!payload) {
      haptic.warning()
      setStep({ kind: 'start', error: '这不是纸鸢的配对码。' })
      return
    }
    setStep({ kind: 'working', text: '正在同时试局域网、Tailscale 和中转…' })
    setRoutes([])
    let failure: PairFailure | null = null
    const note = (attempt: RouteAttempt) =>
      setRoutes((now) => [...now.filter((known) => known.key !== attempt.key), attempt])
    try {
      const result = await pairWith(
        payload,
        (progress) => {
          if (progress.state === 'connecting') setStep({ kind: 'working', text: '正在连接电脑…' })
          if (progress.state === 'waiting') {
            // Both sides derive the code from the handshake; only a newer computer shows it.
            const code = progress.code
              ? `\n电脑上若显示验证码，应为 ${progress.code.slice(0, 3)} ${progress.code.slice(3)}。`
              : ''
            setStep({ kind: 'working', text: `请在电脑上点「允许」，让这台手机连接。${code}` })
          }
          if (progress.state === 'failed') failure = progress.reason
        },
        note,
      )
      if (result) {
        haptic.success()
        return props.onPaired(result.host, result.key, result.paired)
      }
      haptic.warning()
      setStep({ kind: 'start', error: FAILURES[failure ?? 'unreachable'] })
    } catch (error) {
      haptic.warning()
      setStep({ kind: 'start', error: `配对失败：${(error as Error).message}` })
    }
  }

  // A huli://pair link starts pairing at once, whether it opened the app or came while it showed.
  const runRef = useRef(run)
  runRef.current = run
  useEffect(() => {
    // `-huliPair <link>` among the launch arguments (simctl launch, Xcode) pairs too: iOS asks
    // before it opens a huli:// link, and a simulator has no camera.
    const launched = Platform.OS === 'ios' ? Settings.get('huliPair') : null
    if (typeof launched === 'string' && launched) offerPairing(launched)
    const waiting = takePairing()
    if (waiting) void runRef.current(parseScanned(waiting))
    return onPairing(() => {
      const text = takePairing()
      if (text) void runRef.current(parseScanned(text))
    })
  }, [])

  const scan = async () => {
    const granted = permission?.granted || (await requestPermission()).granted
    if (!granted) {
      setStep({
        kind: 'start',
        error: '没有相机权限。可以在系统设置里允许纸鸢使用相机，或者粘贴配对链接。',
      })
      return
    }
    scanned.current = false
    setStep({ kind: 'scan' })
  }

  if (step.kind === 'scan') {
    return (
      <View style={[styles.flex, { backgroundColor: c.shadow }]}>
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={({ data }) => {
            // The camera reports the code on every frame it sees it; the first one counts.
            if (scanned.current) return
            scanned.current = true
            haptic.tap()
            void run(parseScanned(data))
          }}
        />
        <View style={styles.viewfinderWrap} pointerEvents="none">
          <View style={[styles.viewfinder, { borderColor: c.onAccent }]} />
        </View>
        <View style={[styles.scanBar, { paddingBottom: insets.bottom + space.xl }]}>
          <Text style={[typeScale.callout, styles.center, { color: c.onAccent }]}>
            对准电脑上「设置 › 远程与电脑 › 添加设备」里的二维码
          </Text>
          <Press
            onPress={() => setStep({ kind: 'start', error: null })}
            accessibilityRole="button"
            style={styles.scanCancel}
          >
            <GlassBackdrop shape="capsule" borderless={false} />
            <Text style={[typeScale.body, { color: c.text, fontWeight: '600' }]}>取消</Text>
          </Press>
        </View>
      </View>
    )
  }

  return (
    <Screen edges={['top']}>
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <ScrollView
          contentContainerStyle={[styles.page, { paddingBottom: insets.bottom + space.xl }]}
          keyboardShouldPersistTaps="handled"
        >
          {props.onCancel ? (
            <Press
              onPress={props.onCancel}
              accessibilityRole="button"
              hitSlop={10}
              style={styles.cancel}
            >
              <Text style={[typeScale.body, { color: c.tint }]}>取消</Text>
            </Press>
          ) : null}
          <Image
            source={require('../../assets/icon.png')}
            style={styles.appIcon}
            accessibilityIgnoresInvertColors
          />
          <Text style={[typeScale.hero, { color: c.text }]}>
            {props.onCancel ? '添加一台电脑' : '连接你的电脑'}
          </Text>
          <Text style={[typeScale.body, { color: c.textSecondary }]}>
            {props.onCancel
              ? '已配对的电脑都会留着，随时在顶部的电脑标记里切换。'
              : '纸鸢在手机上看着、指挥电脑上的 Agent。配对一次，之后打开就连上。'}
          </Text>

          <View style={[styles.steps, { backgroundColor: c.surface, borderColor: c.border }]}>
            {STEPS.map((text, i) => (
              <View key={text} style={styles.stepRow}>
                <View style={[styles.stepNumber, { backgroundColor: c.tintSoft }]}>
                  <Text style={[typeScale.subhead, { color: c.tint, fontWeight: '700' }]}>
                    {i + 1}
                  </Text>
                </View>
                <Text style={[typeScale.callout, styles.flex, { color: c.text }]}>{text}</Text>
              </View>
            ))}
          </View>

          {routes.length > 0 ? <RouteLines routes={routes} /> : null}

          {step.kind === 'working' ? (
            <View style={[styles.working, { backgroundColor: c.fill }]}>
              <ActivityIndicator color={c.textSecondary} />
              <Text style={[typeScale.callout, styles.flex, { color: c.text }]}>{step.text}</Text>
            </View>
          ) : (
            <>
              {step.error ? (
                <View style={[styles.error, { backgroundColor: c.removedBg }]}>
                  <Icon name="warning" size={18} color={c.danger} />
                  <Text style={[typeScale.callout, styles.flex, { color: c.text }]}>
                    {step.error}
                  </Text>
                </View>
              ) : null}

              <Press
                onPress={() => void scan()}
                accessibilityRole="button"
                style={[styles.primary, { backgroundColor: c.accent }]}
              >
                <Icon name="scan" size={20} color={c.onAccent} weight="semibold" />
                <Text style={[typeScale.headline, { color: c.onAccent }]}>扫描二维码</Text>
              </Press>

              {pasting ? (
                <View style={styles.paste}>
                  <TextInput
                    value={link}
                    onChangeText={setLink}
                    autoFocus
                    placeholder="https://…/pair#…"
                    placeholderTextColor={c.textTertiary}
                    autoCapitalize="none"
                    autoCorrect={false}
                    returnKeyType="go"
                    onSubmitEditing={() => link.trim() && void run(parseScanned(link))}
                    style={[
                      typeScale.body,
                      styles.input,
                      { color: c.text, backgroundColor: c.fill },
                    ]}
                  />
                  <Press
                    disabled={!link.trim()}
                    onPress={() => void run(parseScanned(link))}
                    accessibilityRole="button"
                    style={[styles.secondary, { backgroundColor: c.fillStrong }]}
                  >
                    <Text style={[typeScale.headline, { color: c.text }]}>用链接配对</Text>
                  </Press>
                </View>
              ) : (
                <Press
                  onPress={() => setPasting(true)}
                  accessibilityRole="button"
                  style={styles.linkButton}
                >
                  <Icon name="link" size={16} color={c.tint} />
                  <Text style={[typeScale.callout, { color: c.tint }]}>改用配对链接</Text>
                </Press>
              )}
              <AccountOption />
              {/* Huli: what Apple asks of an app whose words reach an AI provider: said before. */}
              <Text style={[typeScale.footnote, { color: c.textTertiary }]}>
                {
                  '你发给 Agent 的消息、图片和它读取的文件，会由你电脑上的 AI 工具（如 Claude Code、Codex）发给它们的服务商处理。配对即表示同意。'
                }
                <Text
                  accessibilityRole="link"
                  onPress={() => openUrl(PRIVACY_URL)}
                  style={{ color: c.tint }}
                >
                  隐私政策
                </Text>
              </Text>
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  )
}

/** Pairing through the phone's Huli Cloud account: signing in, then the account's computers. */
function AccountOption() {
  const { c } = useTokens()
  const cloud = useCloudStatus()
  const [error, setError] = useState<string | null>(null)
  if (cloud.state === 'signed-in') {
    return (
      <AccountComputers
        header="Kite Cloud 账号里的电脑"
        footer="点一台电脑，在电脑上核对数字并同意，就配对好了。别人共享给你的电脑不用在那边同意。"
        unpairedOnly
      />
    )
  }
  const start = async (mode?: 'register') => {
    setError(null)
    const result = await signIn(mode)
    if (result === 'signed-in' || result === 'cancelled') return
    haptic.warning()
    setError(SIGN_IN_FAILURES[result])
  }
  return (
    <View style={styles.paste}>
      {error ? <Text style={[typeScale.footnote, { color: c.danger }]}>{error}</Text> : null}
      <Press
        disabled={cloud.state === 'signing-in'}
        onPress={() => void start()}
        accessibilityRole="button"
        style={[styles.secondary, styles.row, { backgroundColor: c.fillStrong }]}
      >
        {cloud.state === 'signing-in' ? (
          <ActivityIndicator color={c.textSecondary} />
        ) : (
          <Icon name="person" size={18} color={c.text} />
        )}
        <Text style={[typeScale.headline, { color: c.text }]}>用 Kite Cloud 账号登录</Text>
      </Press>
      {/* Huli: the cloud's invite sign-up, which ends signed in like the button above. */}
      <Press
        disabled={cloud.state === 'signing-in'}
        onPress={() => void start('register')}
        accessibilityRole="button"
        style={styles.linkButton}
      >
        <Text style={[typeScale.callout, { color: c.tint }]}>用邀请码注册</Text>
      </Press>
      <Text style={[typeScale.footnote, { color: c.textTertiary }]}>
        登录后，账号里的电脑会列在这里，不用扫码；不在同一个网络也能经中转连接。
      </Text>
    </View>
  )
}

/** A route in the phone's words: its kind, its address, and how its last try went. */
function routeLine(attempt: RouteAttempt): string {
  const name =
    attempt.kind === 'relay'
      ? '中转'
      : ROUTE_NAMES[
          attempt.kind === 'direct' ? 'other' : attempt.kind === 'tailscale' ? 'tailscale' : 'lan'
        ]
  const where = attempt.kind === 'relay' ? '' : ` ${attempt.key}`
  if (attempt.ok) return `${name}${where}：成功`
  // A school or lab network that keeps devices apart lets the address time out.
  const why =
    attempt.kind === 'lan' && (attempt.failure === 'timeout' || attempt.failure === 'network')
      ? '连不上（可能校园网禁止设备互连）'
      : failureText(attempt.failure ?? 'error', attempt.status, attempt.reason)
  return `${name}${where}：${why}`
}

function RouteLines({ routes }: { routes: RouteAttempt[] }) {
  const { c } = useTokens()
  return (
    <View style={[styles.routes, { backgroundColor: c.surface, borderColor: c.border }]}>
      {routes.map((attempt) => (
        <View key={attempt.key} style={styles.row}>
          <Icon
            name={attempt.ok ? 'check' : 'warning'}
            size={14}
            color={attempt.ok ? c.success : c.danger}
          />
          <Text style={[typeScale.footnote, styles.flex, { color: c.text }]}>
            {routeLine(attempt)}
          </Text>
        </View>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', gap: space.sm },
  center: { textAlign: 'center' },
  page: { paddingHorizontal: space.xl + 4, paddingTop: space.xxxl, gap: space.lg },
  appIcon: { width: 72, height: 72, borderRadius: 18, marginBottom: space.sm },
  cancel: { alignSelf: 'flex-end', minHeight: sizes.hit, justifyContent: 'center' },
  steps: {
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    padding: space.lg,
    gap: space.lg,
    marginTop: space.sm,
  },
  stepRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  stepNumber: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  working: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.lg,
    borderRadius: radius.lg,
  },
  routes: {
    gap: space.xs + 2,
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  error: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.sm + 2,
    padding: space.md + 2,
    borderRadius: radius.md,
  },
  primary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    height: 54,
    borderRadius: radius.pill,
    marginTop: space.sm,
  },
  paste: { gap: space.sm + 2 },
  input: { borderRadius: radius.md, paddingHorizontal: space.lg, height: 50 },
  secondary: {
    alignItems: 'center',
    justifyContent: 'center',
    height: 50,
    borderRadius: radius.pill,
  },
  linkButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm - 2,
    minHeight: sizes.hit,
  },
  viewfinderWrap: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  viewfinder: { width: 240, height: 240, borderRadius: radius.xl, borderWidth: 2, opacity: 0.85 },
  scanBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: space.xl,
    alignItems: 'center',
    gap: space.lg,
  },
  scanCancel: {
    paddingHorizontal: space.xxl,
    height: 48,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
})
