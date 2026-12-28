// Huli: a session's first message asked of other agents too, as the desktop's dialog asks it
// (entries/also-ask.tsx): each starts a session of its own from the same words and attachments, in
// a worktree of its own where the project has git. This session goes on as it is.

import { useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, Modal, ScrollView, StyleSheet, Switch, Text, View } from 'react-native'
import type { AgentStatus, SessionSummary } from '@shared/agent-host'
import { lacksEnvironment } from '@shared/isolation-connect'
import { useAgentOptions } from '../agentOptions'
import { call } from '../git'
import { hostErrorText } from '../hostErrors'
import { useAgents, useConnected, useLink } from '../host'
import { LockLayer } from '../lock'
import { requestOnce } from '../sendOnce'
import { Press } from '../ui/Press'
import { AgentGlyph, G, Icon } from '../ui/session/icons'
import { radius, space, type as typeScale, useTokens } from '../ui/tokens'
import {
  agentNeed,
  environmentName,
  modelName,
  optionOf,
  shownChoice,
  startConfig,
  startValues,
  usableAgents,
} from './ConfigMenus'

/** As many as the desktop asks at once. */
const MOST = 3

interface Row {
  agent: AgentStatus
  values: Record<string, string | boolean>
  /** The model it would start with, or why it cannot. */
  detail: string
  ready: boolean
}

export function AlsoAskDialog(props: {
  summary: SessionSummary
  entryId: string
  onClose(): void
  onSent(sessions: SessionSummary[]): void
}) {
  const { c } = useTokens()
  const link = useLink()
  const connected = useConnected()
  const agents = useAgents()
  const options = useAgentOptions(link, true)
  // As it was when the dialog opened: the session may go while it is open.
  const [summary] = useState(props.summary)
  const [picked, setPicked] = useState<readonly string[]>([])
  const [apart, setApart] = useState(true)
  const [base, setBase] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState<SessionSummary[]>([])

  useEffect(() => {
    if (summary.scratch || !connected) return
    let live = true
    call(link, 'git.status', { projectPath: summary.projectPath }).then(
      (status) => live && setBase(status ? (status.head.branch ?? status.head.oid) : null),
      // A project without git has no worktrees.
      () => {},
    )
    return () => {
      live = false
    }
  }, [link, connected, summary])

  const rows = useMemo(
    () =>
      usableAgents(agents).map((agent): Row => {
        const entry = options.options?.find((o) => o.agentId === agent.id)
        const config = entry ? startConfig(entry, {}) : []
        const model = optionOf(config, 'model')
        const choice = model && shownChoice(model)
        const vm = environmentName(config)
        const need = agentNeed(agent)
        const noVm = lacksEnvironment(agent.id, config)
        return {
          agent,
          values: entry ? startValues(entry, {}) : {},
          detail: need
            ? need === 'sign-in'
              ? '需要登录'
              : '还不能用'
            : noVm
              ? '先用它新建一次会话，选好虚拟机'
              : [vm, choice ? modelName(choice.name).replace('（预设）', '') : null]
                  .filter(Boolean)
                  .join(' · ') || '默认模型',
          ready: !need && !noVm,
        }
      }),
    [agents, options.options],
  )

  const toggle = (id: string) =>
    setPicked((all) =>
      all.includes(id) ? all.filter((one) => one !== id) : all.length < MOST ? [...all, id] : all,
    )

  const go = async () => {
    const chosen = rows.filter((row) => row.ready && picked.includes(row.agent.id))
    if (busy || chosen.length === 0) return
    setBusy(true)
    setError(null)
    const { scratch, projectPath, projectOwner, sandbox } = summary
    const results = await Promise.allSettled(
      chosen.map(async ({ agent, values }) => {
        // Its own copy of the attachments, which another session may not share.
        const { content } = await call(link, 'sessions.copyMessage', {
          sessionId: summary.id,
          entryId: props.entryId,
        })
        const created = await requestOnce<SessionSummary>(link, 'sessions.create', {
          agentId: agent.id,
          projectPath: scratch ? null : projectPath,
          ...(projectOwner && !scratch ? { projectOwner } : {}),
          ...(Object.keys(values).length > 0 ? { options: values } : {}),
          prompt: content,
          ...(apart && base !== null ? { worktree: { base } } : {}),
          ...(sandbox ? { sandbox } : {}),
        })
        // Not asked again when another of them fails and the rest are sent once more.
        setPicked((all) => all.filter((one) => one !== agent.id))
        return created
      }),
    )
    const made = [...sent, ...results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))]
    const failed = results.find((r) => r.status === 'rejected')
    if (!failed) return props.onSent(made)
    setSent(made)
    setError(hostErrorText(failed.reason))
    setBusy(false)
  }

  // Those already started are said even when the rest are given up.
  const close = () => (sent.length > 0 ? props.onSent(sent) : props.onClose())
  const count = picked.length

  return (
    <Modal visible transparent animationType="fade" onRequestClose={busy ? () => {} : close}>
      <View style={[styles.backdrop, { backgroundColor: c.scrim }]}>
        <View style={[styles.card, { backgroundColor: c.surfaceRaised, borderColor: c.border }]}>
          <Text style={[typeScale.headline, { color: c.text }]}>把这条消息也发给别的智能体</Text>
          <Text style={[typeScale.footnote, { color: c.textSecondary }]}>
            每个智能体各开一个新会话，从同样的话和附件开始，方便比较结果。这个会话照常进行。最多选{' '}
            {MOST} 个。
          </Text>
          {options.options === null && !options.error ? (
            <View style={styles.loading}>
              <ActivityIndicator color={c.textSecondary} />
            </View>
          ) : (
            <ScrollView style={styles.scroll}>
              {rows.map(({ agent, detail, ready }) => {
                const on = picked.includes(agent.id)
                const off = !ready || busy || (!on && count >= MOST)
                return (
                  <Press
                    key={agent.id}
                    onPress={() => toggle(agent.id)}
                    disabled={off}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: on, disabled: off }}
                    accessibilityLabel={`${agent.name}，${detail}`}
                    style={[styles.row, off && !on && styles.off]}
                  >
                    <AgentGlyph agentId={agent.id} harness={agent.harnessId} size={20} />
                    <View style={styles.flex}>
                      <Text style={[typeScale.body, { color: c.text }]} numberOfLines={1}>
                        {agent.name}
                      </Text>
                      <Text
                        style={[typeScale.caption, { color: c.textSecondary }]}
                        numberOfLines={1}
                      >
                        {detail}
                      </Text>
                    </View>
                    <View style={styles.check}>
                      {on && <Icon icon={G.check} size={17} color={c.tint} weight="semibold" />}
                    </View>
                  </Press>
                )
              })}
            </ScrollView>
          )}
          {base !== null && (
            <Press
              onPress={() => setApart((on) => !on)}
              disabled={busy}
              accessibilityRole="switch"
              accessibilityState={{ checked: apart, disabled: busy }}
              style={styles.toggle}
            >
              <View style={styles.flex}>
                <Text style={[typeScale.body, { color: c.text }]}>各用独立的工作树</Text>
                <Text style={[typeScale.caption, { color: c.textSecondary }]}>
                  {apart
                    ? `从 ${base} 各切一个新分支，互不影响；还没提交的改动不会带过去。`
                    : '都在这个文件夹里改文件，可能互相影响。'}
                </Text>
              </View>
              <Switch
                value={apart}
                disabled={busy}
                onValueChange={setApart}
                accessibilityElementsHidden
                importantForAccessibility="no"
              />
            </Press>
          )}
          {!connected ? (
            <Text style={[typeScale.footnote, { color: c.textSecondary }]}>
              电脑没有连上，连上后才能发送。
            </Text>
          ) : (error ?? options.error) ? (
            <Text style={[typeScale.footnote, { color: c.danger }]}>{error ?? options.error}</Text>
          ) : null}
          <View style={styles.buttons}>
            <Press
              onPress={() => void go()}
              disabled={count === 0 || busy || !connected}
              accessibilityRole="button"
              style={[
                styles.button,
                { backgroundColor: c.accent, opacity: count > 0 && connected ? 1 : 0.5 },
              ]}
            >
              {busy ? (
                <ActivityIndicator color={c.onAccent} />
              ) : (
                <Text style={[typeScale.body, { color: c.onAccent, fontWeight: '600' }]}>
                  {count > 1 ? `发给 ${count} 个智能体` : '发送'}
                </Text>
              )}
            </Press>
            <Press
              onPress={close}
              disabled={busy}
              accessibilityRole="button"
              style={[styles.button, { backgroundColor: c.fill }]}
            >
              <Text style={[typeScale.body, { color: c.text }]}>取消</Text>
            </Press>
          </View>
        </View>
      </View>
      <LockLayer />
    </Modal>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  backdrop: { flex: 1, justifyContent: 'center', padding: space.xxl },
  card: {
    borderRadius: radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
    padding: space.xl,
    gap: space.md,
    maxHeight: '85%',
  },
  loading: { paddingVertical: space.lg, alignItems: 'center' },
  scroll: { flexGrow: 0, flexShrink: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 52 },
  off: { opacity: 0.45 },
  check: { width: 20, alignItems: 'center' },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 36 },
  buttons: { gap: space.sm, marginTop: space.xs },
  button: { height: 46, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
})
