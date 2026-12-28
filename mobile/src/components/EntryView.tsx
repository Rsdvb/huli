// One row of a session's conversation: the user's bubble, the agent's reply in full width with what
// it carried, its work folded into runs of quiet lines that open, an answered request as one line,
// a plan's answer, the turn's changes and footer, and the host's own records as small notes.

import { memo, useMemo, useRef, type ReactNode } from 'react'
import { Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native'
import type { ArtifactAction, ThreadEntry, ToolEntry } from '@shared/thread'
import { openArtifact } from '../artifacts'
import { reading, toggleReadAloud } from '../readAloud'
import { useSelector } from '../select'
import { countRender } from '../ui/renders'
import { useSessionRows } from '../ui/session/context'
import { useDisclosure } from '../ui/session/disclosure'
import { useFindMarked } from '../ui/session/find'
import { ContextMenu } from '../ui/ContextMenu'
import { LongPressView } from '../ui/LongPressView'
import { joinGroups, type MenuNode } from '../ui/menu'
import { copyText } from '../ui/session/feedback'
import { plainText } from '../ui/session/plainText'
import { G, Icon, type IconSpec } from '../ui/session/icons'
import { partGap } from '../ui/session/look'
import { useSessionTokens } from '../ui/session/palette'
import { RunRow } from '../ui/session/RunRow'
import { selectText } from '../ui/session/SelectText'
import { answerWords, ThoughtRow, ToolRow } from '../ui/session/ToolRow'
import { TurnChanges } from '../ui/session/TurnChanges'
import { TurnFooter } from '../ui/session/TurnFooter'
import type { ReplyPart } from '../ui/session/markdown'
import { sameRow, type Row } from '../ui/session/turns'
import { CarriedRefs } from './CarriedRefs'
import {
  useAgentName,
  BrowserOriginEntry,
  ComputerAppEntry,
  ComputerSetupEntry,
  ControlAskEntry,
  DeviceAccessEntry,
  MemoryEntry,
  ProblemReportEntry,
  ProjectHooksEntry,
  ProjectMcpEntry,
} from './entries/AccessEntries'
import { ElicitationSettled } from './entries/ElicitationCard'
import { QuietLine, WaitingLine } from './entries/kit'
import { PlanSettled, PlanWaitingLine } from './entries/PlanCards'
import { MarketPublishEntry } from './entries/MarketPublishEntry'
import { SecretRequestEntry } from './entries/SecretRequestEntry'
import { ThemeChangeEntry } from './entries/ThemeChangeEntry'
import {
  McpChangeEntry,
  RoutineChangeEntry,
  SettingsChangeEntry,
  SurfaceAccessEntry,
} from './entries/ChangeEntries'
import { ComputerOnlyEntry } from './entries/ComputerOnlyEntry'
import { GenUiEntry } from './entries/GenUiEntry'
import {
  ChildEntry,
  ControlNoteEntry,
  RecallEntry,
  ReportLine,
  SessionMessageEntry,
  TakeoverEntry,
  TurnEndEntry,
} from './entries/NoteEntries'
import { NoticeEntry } from './entries/TurnEnd'
import { workflowCardOf, WorkflowToolCard } from './entries/WorkflowCards'
import { Markdown } from './Markdown'
import { UserMessage } from './UserMessage'
import { openUrl } from '../system/openUrl'

type Of<K extends ThreadEntry['kind']> = Extract<ThreadEntry, { kind: K }>

const NO_MENU: MenuNode[] = []

/**
 * A reply, or one part of a long one, which the conversation draws as rows of their own. Each part
 * opens the reply's menu; the last carries what the reply carried, and while the reply is written,
 * its caret.
 */
function Reply(props: { entry: Of<'agent'>; writing: boolean; part?: ReplyPart }) {
  const { entry, writing } = props
  const part = props.part
  const text = part ? part.text : entry.markdown
  const last = part ? part.last : true
  const { fork, forkAtMessage, sessionId } = useSessionRows((r) => ({
    fork: r.fork,
    forkAtMessage: r.forkAtMessage,
    sessionId: r.sessionId,
  }))
  // A reply still being written has no menu yet; its text is not done. Built once per text, so
  // a redraw of the row hands the system's menu the same items.
  const markdown = entry.markdown
  const entryId = entry.id
  const spoken = useSelector(reading, (now) => now?.entryId === entryId)
  const menu = useMemo<MenuNode[]>(
    () =>
      markdown && !writing
        ? joinGroups([
            [
              {
                key: 'copy',
                label: '复制',
                icon: 'doc.on.doc',
                onPress: () => void copyText(plainText(markdown)),
              },
              {
                key: 'select',
                label: '选择文本',
                icon: 'character.cursor.ibeam',
                onPress: () => selectText({ text: plainText(markdown) }),
              },
              {
                key: 'markdown',
                label: '复制为 Markdown',
                icon: 'doc.plaintext',
                onPress: () => void copyText(markdown),
              },
              {
                key: 'read-aloud',
                label: spoken ? '停止朗读' : '朗读',
                icon: spoken ? 'stop.circle' : 'speaker.wave.2',
                onPress: () => void toggleReadAloud(sessionId, entryId, markdown),
              },
            ],
            fork
              ? [
                  {
                    key: 'fork',
                    label: '从这里分叉',
                    icon: 'arrow.triangle.branch',
                    onPress: () => fork(forkAtMessage ? entryId : null),
                  },
                ]
              : [],
          ])
        : NO_MENU,
    [markdown, writing, fork, forkAtMessage, entryId, sessionId, spoken],
  )
  if (!entry.markdown && !writing && entry.attachments.length === 0) return null
  return (
    <View style={{ gap: 8 }}>
      {text || (writing && last) ? (
        <ContextMenu items={menu}>
          {(longPress) => (
            <LongPressView onLongPress={longPress} delayLongPress={400}>
              <Markdown
                markdown={text}
                anchors={entryId}
                streaming={writing && last}
                {...(part && part.index > 0 ? { continues: true } : {})}
              />
            </LongPressView>
          )}
        </ContextMenu>
      ) : null}
      {last && entry.attachments.length > 0 && <CarriedRefs refs={entry.attachments} />}
    </View>
  )
}

/**
 * A tool call that asked for permission, once answered: one line of what was chosen and what
 * follows from it, then an allowed call's own line, as the desktop's folded card.
 */
function AnsweredTool(props: { entry: ToolEntry }) {
  const { entry } = props
  const { sessionId } = useSessionRows((r) => ({ sessionId: r.sessionId }))
  const agent = useAgentName(sessionId)
  const words = answerWords(entry, agent)
  if (!words) return <ToolRow entry={entry} />
  const questions =
    typeof entry.permissionResult === 'object' ? (entry.permissionResult?.questions ?? []) : []
  return (
    <View style={{ gap: 2 }}>
      <QuietLine
        icon={words.allowed ? G.shieldCheck : questions.length > 0 ? G.hand : G.shield}
        tone={words.allowed ? 'done' : 'other'}
        text={
          questions.length > 0 && entry.question
            ? `${entry.question} · ${words.headline}`
            : words.headline
        }
        detail={words.note || null}
      />
      {questions.map((q, i) => (
        <QuietLine
          key={i}
          icon={G.right}
          text={q.question}
          detail={q.answered ? (q.answer ?? '已回答') : '已跳过'}
        />
      ))}
      {words.allowed && questions.length === 0 && entry.question === undefined && (
        <ToolRow entry={entry} />
      )}
    </View>
  )
}

/** A question of the agent's that waits, by its words or the agent's name. */
function AskingLine(props: { question: string | undefined }) {
  const { sessionId } = useSessionRows((r) => ({ sessionId: r.sessionId }))
  const agent = useAgentName(sessionId)
  return <WaitingLine icon={G.hand} text={props.question ?? `${agent} 在问你`} />
}

/** A small line of the host's own record, with an icon and, when it leads somewhere, a chevron. */
function Note(props: {
  icon: IconSpec
  text: string
  detail?: string
  onPress?: () => void
  busy?: boolean
}) {
  const { c } = useSessionTokens()
  return (
    <Pressable
      onPress={props.onPress}
      disabled={!props.onPress}
      {...(props.onPress ? { accessibilityRole: 'button' as const, hitSlop: NOTE_SLOP } : {})}
      style={({ pressed }) => [styles.quiet, { opacity: pressed ? 0.55 : 1 }]}
    >
      <Icon icon={props.icon} size={14} color={c.textTertiary} />
      <Text style={[styles.quietText, { color: c.textSecondary, flexShrink: 1 }]} numberOfLines={1}>
        {props.text}
        {props.detail ? <Text style={{ color: c.textTertiary }}> {props.detail}</Text> : null}
        {props.busy ? '…' : ''}
      </Text>
      {props.onPress && <Icon icon={G.right} size={10} color={c.textTertiary} weight="semibold" />}
    </Pressable>
  )
}

/** A compaction divides the thread: rules on both sides of its words, which open the summary. */
function Compaction(props: { entry: Of<'compaction'> }) {
  const { c } = useSessionTokens()
  const [open, setOpen] = useDisclosure(`compaction:${props.entry.id}`)
  const busy = props.entry.status === 'in_progress'
  const text =
    props.entry.status === 'failed'
      ? '无法压缩上下文'
      : props.entry.status === 'cancelled'
        ? '已取消压缩'
        : busy
          ? '正在压缩上下文…'
          : '上下文已压缩'
  const expandable = !busy && !!props.entry.summary
  return (
    <View>
      <Pressable
        onPress={() => {
          setOpen((v) => !v)
        }}
        disabled={!expandable}
        accessibilityRole={expandable ? 'button' : undefined}
        accessibilityState={expandable ? { expanded: open } : undefined}
        style={({ pressed }) => [styles.divider, { opacity: pressed ? 0.6 : 1 }]}
      >
        <View style={[styles.rule, { backgroundColor: c.border }]} />
        <Icon icon={G.compact} size={13} color={c.textTertiary} />
        <Text style={[styles.dividerText, { color: c.textTertiary }]}>{text}</Text>
        {expandable && (
          <View style={{ transform: [{ rotate: open ? '90deg' : '0deg' }] }}>
            <Icon icon={G.right} size={9} color={c.textTertiary} weight="semibold" />
          </View>
        )}
        <View style={[styles.rule, { backgroundColor: c.border }]} />
      </Pressable>
      {open && expandable && (
        <View style={[styles.summary, { backgroundColor: c.fill }]}>
          <Text style={[styles.summaryLabel, { color: c.textTertiary }]}>摘要</Text>
          <Markdown markdown={props.entry.summary} size="compact" color={c.textSecondary} />
        </View>
      )}
    </View>
  )
}

export const EntryView = memo(function EntryView(props: {
  entry: ThreadEntry
  /** The reply the agent is still writing, which alone ends in a caret. */
  writing?: boolean
}) {
  const { entry } = props
  const { sessionId } = useSessionRows((r) => ({ sessionId: r.sessionId }))
  // The host's own requests: a line while their card waits above the composer, then the answer.
  const request = { sessionId, place: 'thread' as const }
  switch (entry.kind) {
    case 'user':
      if (entry.approval) return null
      // Kettu's report of a turn another session ended is an event, not a message.
      if (entry.from?.ended) return <ReportLine from={entry.from} />
      return (
        <UserMessage
          id={entry.id}
          content={entry.content}
          {...(entry.at !== undefined ? { at: entry.at } : {})}
          {...(entry.steered ? { steered: true } : {})}
          {...(entry.device ? { device: entry.device } : {})}
          {...(entry.from ? { from: entry.from } : {})}
        />
      )
    case 'agent':
      return <Reply entry={entry} writing={!!props.writing} />
    case 'thought':
      return <ThoughtRow entry={entry} />
    case 'tool': {
      const waiting = !!entry.permission && !entry.permissionResult
      if (waiting && entry.permission?.plan) return <PlanWaitingLine entry={entry} />
      if (waiting && (entry.permission?.questions?.length || entry.question !== undefined)) {
        return <AskingLine question={entry.question} />
      }
      if (waiting) return <ToolRow entry={entry} />
      if (workflowCardOf(entry)) return <WorkflowToolCard entry={entry} />
      if (entry.elicitation) return <ElicitationSettled entry={entry} />
      if (entry.planVersion !== undefined) return <PlanSettled entry={entry} />
      if (entry.permissionResult) return <AnsweredTool entry={entry} />
      return <ToolRow entry={entry} />
    }
    case 'plan':
      return null
    case 'recall':
      return <RecallEntry entry={entry} />
    case 'notice':
      return <NoticeEntry entry={entry} />
    case 'compaction':
      return <Compaction entry={entry} />
    case 'subagent':
    case 'session_started':
      return <ChildEntry entry={entry} />
    case 'session_message':
      return <SessionMessageEntry entry={entry} />
    case 'turn_end':
      return <TurnEndEntry entry={entry} />
    case 'takeover':
      return <TakeoverEntry entry={entry} />
    case 'control_note':
      return <ControlNoteEntry entry={entry} sessionId={sessionId} />
    case 'browser_origin':
      return <BrowserOriginEntry entry={entry} {...request} />
    case 'computer_app':
      return <ComputerAppEntry entry={entry} {...request} />
    case 'computer_setup':
      return <ComputerSetupEntry entry={entry} {...request} />
    case 'control_ask':
      return <ControlAskEntry entry={entry} {...request} />
    case 'device_access':
      return <DeviceAccessEntry entry={entry} {...request} />
    case 'project_mcp':
      return <ProjectMcpEntry entry={entry} {...request} />
    case 'project_hooks':
      return <ProjectHooksEntry entry={entry} {...request} />
    case 'problem_report':
      return <ProblemReportEntry entry={entry} {...request} />
    case 'memory':
      return <MemoryEntry entry={entry} {...request} />
    case 'market_publish':
      return <MarketPublishEntry entry={entry} {...request} />
    case 'secret_request':
      return <SecretRequestEntry entry={entry} {...request} />
    case 'theme_change':
      return <ThemeChangeEntry entry={entry} {...request} />
    case 'routine_change':
      return <RoutineChangeEntry entry={entry} {...request} />
    case 'settings_change':
      return <SettingsChangeEntry entry={entry} {...request} />
    case 'mcp_change':
      return <McpChangeEntry entry={entry} {...request} />
    case 'surface_access':
      return <SurfaceAccessEntry entry={entry} {...request} />
    case 'genui':
      return <GenUiEntry entry={entry} {...request} />
    // Answered on the computer for now; their card says so and names it.
    case 'bot_change':
    case 'bot_channel_reply':
    case 'bot_delivery':
    case 'bot_dispatch':
    case 'bot_event':
    case 'bot_handoff':
    case 'bot_notice':
    case 'bot_receipt':
    case 'bot_ssh_access':
    case 'bot_target_access':
    case 'bot_work_request':
    case 'task_delivery':
    case 'remote_delegation':
    case 'plugin_denial':
    case 'ssh_access':
    case 'ssh_exec':
    case 'ssh_alert':
    case 'decision':
    case 'file_access':
    case 'extension_change':
      return <ComputerOnlyEntry entry={entry} place="thread" />
    case 'plugin_approval':
      return (
        <Note
          icon={G.shieldCheck}
          text={`${entry.plugin} 已按规则批准操作`}
          detail={entry.request}
        />
      )
    case 'git':
      // In the desktop's words: 已提交, 已推送, 已切换到, 已创建 PR.
      if (entry.event === 'commit') {
        const count = entry.commits.length + entry.more
        const first = entry.commits[0]
        const detail = first
          ? count > 1
            ? first.subject
            : `${first.oid.slice(0, 7)} ${first.subject}`
          : null
        return (
          <Note
            icon={G.commit}
            text={count > 1 ? `已提交 ${count} 个提交` : '已提交'}
            {...(detail ? { detail } : {})}
          />
        )
      }
      if (entry.event === 'push') {
        return (
          <Note icon={G.push} text={`已推送 ${entry.count} 个提交到`} detail={entry.upstream} />
        )
      }
      if (entry.event === 'branch') {
        return <Note icon={G.branch} text="已切换到" detail={entry.branch} />
      }
      return (
        <Note
          icon={G.pr}
          text="已创建 PR"
          detail={pullRequestName(entry.url)}
          onPress={() => openUrl(entry.url)}
        />
      )
    case 'artifact':
      return (
        <Note
          icon={G.artifact}
          text={`${ARTIFACT_ACTION[entry.action]}产物`}
          detail={entry.version !== null ? `${entry.title} · v${entry.version}` : entry.title}
          onPress={entry.action === 'delete' ? undefined : () => openArtifact(entry.artifactId)}
        />
      )
    default: {
      // A kind added to ThreadEntry fails here until the phone draws it or sends it above.
      const unhandled: never = entry
      return <ComputerOnlyEntry entry={unhandled as ThreadEntry} place="thread" />
    }
  }
})

const ARTIFACT_ACTION: Record<ArtifactAction, string> = {
  create: '已创建',
  update: '已更新',
  restore: '已恢复',
  delete: '已删除',
}

/** A pull request by its repository and number, 「owner/repo#12」, else its site. */
function pullRequestName(url: string): string {
  const match = /^https?:\/\/[^/]+\/([^/]+\/[^/]+)\/pulls?\/(\d+)/.exec(url)
  if (match) return `${match[1]}#${match[2]}`
  return /^https?:\/\/([^/]+)/.exec(url)?.[1] ?? url
}

/** A note's line grows to a 44pt touch, as its row is 28pt. */
const NOTE_SLOP = { top: 8, bottom: 8 }

const CARD: [number, number] = [6, 6]

// Room above and below each kind of entry: replies breathe, tool lines sit close together.
const SPACING: Partial<Record<ThreadEntry['kind'], [number, number]>> = {
  user: [10, 10],
  agent: [8, 8],
  notice: [6, 6],
  compaction: [8, 8],
  session_message: CARD,
  subagent: CARD,
  session_started: CARD,
}

/** A row of the conversation list, which redraws only when its own data changed. */
/** A message's row, tinted while the find in the session shows it. */
function FindMark(props: { entryId: string; style: ViewStyle; children: ReactNode }) {
  const marked = useFindMarked(props.entryId)
  const { s } = useSessionTokens()
  return (
    <View style={[props.style, marked && { backgroundColor: s.accentSoft, ...styles.findMark }]}>
      {props.children}
    </View>
  )
}

export const ThreadRow = memo(
  function ThreadRow(props: { row: Row }) {
    const { row } = props
    // A mount as the row scrolls into view, or a redraw of one already shown: only its own
    // change, such as the reply being written, should redraw it.
    const shown = useRef<string | null>(null)
    countRender(shown.current === row.key ? 'ThreadRow redraw' : 'ThreadRow mount')
    shown.current = row.key
    if (row.type === 'changes') {
      return (
        <View style={{ paddingTop: 8, paddingBottom: 4 }}>
          <TurnChanges tools={row.tools} />
        </View>
      )
    }
    if (row.type === 'footer') {
      return (
        <View style={{ paddingBottom: 22 }}>
          <TurnFooter end={row.end} endedAt={row.endedAt} replies={row.replies} />
        </View>
      )
    }
    if (row.type === 'run') {
      return (
        <View style={{ paddingVertical: 3 }}>
          <RunRow entries={row.entries} latest={row.latest} />
        </View>
      )
    }
    if (row.type === 'reply') {
      const { entry, part } = row
      if (!entry.markdown && !row.writing && entry.attachments.length === 0) return null
      const [top, bottom] = SPACING.agent!
      // A later part stands as far below the one before as the whole reply's blocks stood apart.
      return (
        <FindMark
          entryId={entry.id}
          style={{
            paddingTop: part.index === 0 ? top : partGap(part.joint),
            paddingBottom: part.last ? bottom : 0,
          }}
        >
          <Reply entry={entry} writing={!!row.writing} part={part} />
        </FindMark>
      )
    }
    const { entry } = row
    if (
      (entry.kind === 'user' && entry.approval) ||
      entry.kind === 'plan' ||
      (entry.kind === 'agent' && !entry.markdown && !row.writing && entry.attachments.length === 0)
    ) {
      return null
    }
    const [top, bottom] = SPACING[entry.kind] ?? [3, 3]
    return (
      <FindMark entryId={entry.id} style={{ paddingTop: top, paddingBottom: bottom }}>
        <EntryView entry={entry} writing={!!row.writing} />
      </FindMark>
    )
  },
  (a, b) => sameRow(a.row, b.row),
)

const styles = StyleSheet.create({
  // Reaches a little past the text on each side, so the tint frames it.
  findMark: { borderRadius: 12, marginHorizontal: -8, paddingHorizontal: 8 },
  quiet: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    minHeight: 28,
    alignSelf: 'flex-start',
  },
  quietText: { fontSize: 14, lineHeight: 19 },
  divider: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 },
  rule: { flex: 1, height: StyleSheet.hairlineWidth },
  dividerText: { fontSize: 12 },
  summary: { borderRadius: 12, padding: 12, marginTop: 6, gap: 4 },
  summaryLabel: { fontSize: 10, fontWeight: '600', letterSpacing: 0.5 },
})
