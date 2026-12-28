// A page an agent wrote for its reply, in a web view of its own that opens at a tap. The page runs
// in a sandboxed frame without an origin or the network, as the desktop's does; the web view's own
// document around it hands on what the page asks, and only a tap inside the page speaks for the
// user.

import { useEffect, useMemo, useRef, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { WebView, type WebViewMessageEvent } from 'react-native-webview'
import {
  buildGenUiSandboxedSrcDoc,
  GENUI_LIMITS,
  GENUI_SANDBOX_CSP,
  validateGenUiHtml,
  type GenUiHostTheme,
} from '@shared/genui'
import type { ReplyCard } from '@shared/reply-cards'
import { useDisclosure, textKey } from '../../ui/session/disclosure'
import { G, Icon } from '../../ui/session/icons'
import type { SessionTokens } from '../../ui/session/palette'
import { PressScale } from '../../ui/session/Press'
import { TEXT, useCard, WaitRows } from './parts'

/** The desktop's names for the colors a page may take, in the phone's palette. */
function themeOf({ c, s, scheme }: SessionTokens): GenUiHostTheme {
  return {
    mode: scheme,
    vars: {
      '--bg-app': c.bg,
      '--bg-surface': c.surface,
      '--bg-subtle': c.fill,
      '--bg-code-block': s.code,
      '--bg-hover': c.fill,
      '--bg-raised': c.surfaceRaised,
      '--border-default': c.border,
      '--border-subtle': c.border,
      '--border-strong': c.borderStrong,
      '--text-primary': c.text,
      '--text-secondary': c.textSecondary,
      '--text-tertiary': c.textTertiary,
      '--link': c.tint,
      '--link-hover': c.tint,
      '--focus': c.tint,
      '--primary-from': c.accent,
      '--primary-hover-from': c.accent,
      '--primary-foreground': c.onAccent,
      '--success': c.success,
      '--success-tint': s.successSoft,
      '--warning': c.warning,
      '--warning-tint': s.warningSoft,
      '--danger': c.danger,
      '--danger-tint': s.dangerSoft,
      '--danger-border': s.dangerSoft,
      '--attention': c.warning,
      '--attention-dot': c.warning,
      '--merged': s.merged,
      '--agent-teal': c.success,
    },
  }
}

function randomToken(): string {
  const values = crypto.getRandomValues(new Uint8Array(24))
  return Array.from(values, (value) => value.toString(16).padStart(2, '0')).join('')
}

const inScript = (value: unknown): string => JSON.stringify(value).replace(/</g, '\\u003c')

/**
 * The web view's own document. It alone knows the nonce, so nothing the page posts to the app by
 * itself is heard. A page that sends without a tap, as it loads or on a timer, could keep a
 * conversation going without the user, so what it asks goes on only while the tap is fresh.
 */
function shell(page: string, token: string, nonce: string): string {
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${GENUI_SANDBOX_CSP.replace("frame-src 'none'", 'frame-src about:')}">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<style>html,body{margin:0;padding:0;height:100%;background:transparent;overflow:hidden}iframe{border:0;display:block;width:100%;height:100%;background:transparent}</style>
</head><body><iframe id="page" sandbox="allow-scripts" allow="" referrerpolicy="no-referrer"></iframe><script>(()=>{
const TOKEN=${inScript(token)},NONCE=${inScript(nonce)},frame=document.getElementById('page');
const say=(m)=>window.ReactNativeWebView.postMessage(JSON.stringify({n:NONCE,...m}));
addEventListener('message',(e)=>{
if(e.source!==frame.contentWindow)return;const d=e.data;
if(!d||d.channel!=='kettu-genui'||d.token!==TOKEN)return;
if(d.type==='resize'&&Number.isFinite(d.height))say({height:d.height});
else if(d.type==='submit'&&navigator.userActivation&&navigator.userActivation.isActive){
const said=[d.summary,d.label,d.action].find((x)=>typeof x==='string'&&x.trim());
if(said)say({said:said.trim().slice(0,2000)})}});
frame.srcdoc=${inScript(page)}})()</script></body></html>`
}

export function Page(props: { card: ReplyCard }) {
  const { card } = props
  const { look } = useCard()
  const { c } = look.t
  const html = (card.raw ?? '').trim()
  const [open, setOpen] = useDisclosure(`card-page:${textKey(html)}`, false)
  const checked = useMemo(() => (card.done ? validateGenUiHtml(html) : null), [card.done, html])
  if (!checked) {
    return (
      <View>
        <Text style={[TEXT.detail, { color: c.textSecondary }]}>正在画…</Text>
        <WaitRows count={2} />
      </View>
    )
  }
  if (!checked.ok) {
    return (
      <Text style={[TEXT.body, { color: c.textSecondary }]}>
        这个小程序在手机上没法显示，请在电脑上看。
      </Text>
    )
  }
  if (!open) {
    return (
      <PressScale
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        style={[styles.start, { backgroundColor: c.fill }]}
      >
        <Icon icon={G.artifact} size={15} color={c.accent} />
        <Text style={[TEXT.name, { color: c.text }]}>打开小程序</Text>
      </PressScale>
    )
  }
  return <Frame html={checked.value} height={Number(card.set.height) || 0} />
}

function Frame(props: { html: string; height: number }) {
  const { look, send } = useCard()
  const tokens = look.t
  const readOnly = send === null
  const clamp = (height: number) =>
    Math.max(GENUI_LIMITS.minHeightPx, Math.min(GENUI_LIMITS.maxHeightPx, Math.ceil(height)))
  const [height, setHeight] = useState(clamp(props.height || GENUI_LIMITS.defaultHeightPx))
  const [round, setRound] = useState(0)
  const [nonce] = useState(randomToken)
  const latest = useRef(send)
  useEffect(() => {
    latest.current = send
  })
  const source = useMemo(() => {
    const token = randomToken()
    const page = buildGenUiSandboxedSrcDoc(props.html, token, {}, readOnly, themeOf(tokens))
    return { html: shell(page, token, nonce) }
    // The page is built anew only for another page or another theme, which would lose its state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.html, readOnly, tokens.scheme, nonce])
  const onMessage = (event: WebViewMessageEvent) => {
    let data: { n?: unknown; height?: unknown; said?: unknown }
    try {
      data = JSON.parse(event.nativeEvent.data) as typeof data
    } catch {
      return
    }
    if (typeof data !== 'object' || data === null || data.n !== nonce) return
    if (typeof data.height === 'number' && Number.isFinite(data.height)) {
      setHeight(clamp(data.height))
    } else if (typeof data.said === 'string') latest.current?.(data.said, data.said)
  }
  return (
    <WebView
      key={round}
      source={source}
      style={[styles.page, { height }]}
      originWhitelist={['*']}
      onMessage={onMessage}
      // The page is all there is: nothing in it leads anywhere.
      onShouldStartLoadWithRequest={(request) => /^about:(?:blank|srcdoc)$/.test(request.url)}
      javaScriptEnabled
      incognito
      cacheEnabled={false}
      domStorageEnabled={false}
      allowFileAccess={false}
      allowFileAccessFromFileURLs={false}
      allowUniversalAccessFromFileURLs={false}
      setSupportMultipleWindows={false}
      javaScriptCanOpenWindowsAutomatically={false}
      geolocationEnabled={false}
      mediaCapturePermissionGrantType="deny"
      mixedContentMode="never"
      thirdPartyCookiesEnabled={false}
      sharedCookiesEnabled={false}
      nestedScrollEnabled
      webviewDebuggingEnabled={__DEV__}
      onContentProcessDidTerminate={() => setRound((n) => n + 1)}
      onRenderProcessGone={() => setRound((n) => n + 1)}
    />
  )
}

const styles = StyleSheet.create({
  start: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    minHeight: 44,
    borderRadius: 12,
  },
  page: { backgroundColor: 'transparent', borderRadius: 10 },
})
