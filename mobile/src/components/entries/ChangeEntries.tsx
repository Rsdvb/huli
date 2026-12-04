// An agent's changes that wait for the user, answered from the phone as on the desktop: a Routine
// made, changed, deleted or run; Kite's settings changed; an MCP server added or switched; and the
// use of a terminal or browser tab the user opened. Each is a line in the thread while its card
// waits above the composer, then one line of what came of it.

import type { ThreadEntry } from '@shared/thread'
import { call } from '../../git'
import { useLink } from '../../host'
import { scheduleText } from '../../routines'
import { G, type IconSpec } from '../../ui/session/icons'
import { useAgentName, type Place } from './AccessEntries'
import {
  AskCard,
  answeredDetail,
  E,
  QuietLine,
  useAnsweredAt,
  useSender,
  WaitingLine,
  type CardAction,
} from './kit'

type Of<K extends ThreadEntry['kind']> = Extract<ThreadEntry, { kind: K }>

/** The outcomes these cards share, in the desktop's words. */
type Outcome =
  | { kind: 'done' | 'changed'; undone?: true }
  | { kind: 'declined' | 'expired' | 'ended' }
  | { kind: 'failed'; message: string }

function outcomeLine(outcome: Outcome, done: string): { text: string; ok: boolean } {
  switch (outcome.kind) {
    case 'done':
    case 'changed':
      return outcome.undone ? { text: `${done}，后来撤销了`, ok: false } : { text: done, ok: true }
    case 'declined':
      return { text: '已拒绝', ok: false }
    case 'expired':
      return { text: '10 分钟没有回答，已取消', ok: false }
    case 'ended':
      return { text: '这一轮先结束了，没有改', ok: false }
    case 'failed':
      return { text: `没有成功：${outcome.message}`, ok: false }
  }
}

/** A card that waits, its line in the thread, then its outcome. */
function ChangeCard(props: {
  place: Place
  entryId: string
  waiting: boolean
  icon: IconSpec
  title: string
  target?: string | null
  body?: string | null
  list?: { title?: string; items: string[] } | null
  footnote?: string | null
  actions: CardAction[]
  answered: { text: string; ok: boolean; device?: { id: string; name: string } }
}) {
  const sender = useSender(props.entryId)
  const at = useAnsweredAt(props.entryId, props.waiting)
  if (props.waiting) {
    if (props.place === 'thread') {
      return (
        <WaitingLine
          icon={props.icon}
          text={props.target ? `${props.title} · ${props.target}` : props.title}
        />
      )
    }
    return (
      <AskCard
        icon={props.icon}
        title={props.title}
        target={props.target ?? null}
        body={props.body ?? null}
        list={props.list ?? null}
        footnote={props.footnote ?? null}
        actions={props.actions}
        sender={sender}
      />
    )
  }
  if (props.place === 'dock') return null
  const detail = [props.target, answeredDetail(at, props.answered.device)]
    .filter(Boolean)
    .join(' · ')
  return (
    <QuietLine
      icon={props.answered.ok ? G.done : G.failed}
      tone={props.answered.ok ? 'done' : 'other'}
      text={props.answered.text}
      detail={detail || null}
    />
  )
}

// A Routine.

const ROUTINE_ACTION = { create: '创建', update: '修改', delete: '删除', run: '立即运行' } as const

export function routineWaits(entry: Of<'routine_change'>, now = Date.now()): boolean {
  return entry.outcome === null && now < entry.expiresAt
}

export function RoutineChangeEntry(props: {
  entry: Of<'routine_change'>
  sessionId: string
  place: Place
}) {
  const { entry, sessionId } = props
  const link = useLink()
  const agent = useAgentName(sessionId)
  const verb = ROUTINE_ACTION[entry.action]
  const answer = (decision: 'confirm' | 'decline') => () =>
    call(link, 'routines.answerChange', { sessionId, entryId: entry.id, decision })
  const items = [
    `计划：${scheduleText(entry.routine.schedule)}`,
    `要做的事：${entry.routine.prompt.split('\n')[0]!.slice(0, 160)}`,
    ...(entry.sessions ? [`一起删除 ${entry.sessions} 个运行记录`] : []),
  ]
  return (
    <ChangeCard
      place={props.place}
      entryId={entry.id}
      waiting={routineWaits(entry)}
      icon={E.clock}
      title={`${agent} 想要${verb}定时任务`}
      target={entry.routine.name}
      list={{ items }}
      footnote="定时任务每次都会问你，完全访问权限下也一样。"
      actions={[
        { key: 'decline', label: '拒绝', tone: 'danger', run: answer('decline') },
        { key: 'confirm', label: verb, tone: 'primary', run: answer('confirm') },
      ]}
      answered={{
        ...outcomeLine(entry.outcome ?? { kind: 'expired' }, `已${verb}定时任务`),
        ...(entry.device ? { device: entry.device } : {}),
      }}
    />
  )
}

// Kite's settings.

export function settingsWaits(entry: Of<'settings_change'>, now = Date.now()): boolean {
  return entry.asked && entry.outcome === null && entry.expiresAt !== null && now < entry.expiresAt
}

export function SettingsChangeEntry(props: {
  entry: Of<'settings_change'>
  sessionId: string
  place: Place
}) {
  const { entry, sessionId } = props
  const link = useLink()
  const agent = useAgentName(sessionId)
  const answer = (decision: 'change' | 'keep') => () =>
    call(link, 'settings.answerChange', { sessionId, entryId: entry.id, decision })
  const items = entry.items.map(
    (item) => `${item.place} › ${item.name}：${item.from.text} → ${item.to.text}`,
  )
  const warnings = entry.items.flatMap((item) => (item.warning ? [item.warning] : []))
  // Full access changed it without asking: only its line.
  const outcome: Outcome =
    entry.outcome ?? (entry.asked ? { kind: 'expired' } : { kind: 'changed' })
  return (
    <ChangeCard
      place={props.place}
      entryId={entry.id}
      waiting={settingsWaits(entry)}
      icon={G.gear}
      title={`${agent} 想要修改电脑上的设置`}
      target={entry.items.length === 1 ? entry.items[0]!.name : `${entry.items.length} 项`}
      list={{ items }}
      footnote={warnings.length > 0 ? warnings.join('\n') : '每次修改都能撤销。'}
      actions={[
        { key: 'keep', label: '不改', run: answer('keep') },
        { key: 'change', label: '修改', tone: 'primary', run: answer('change') },
      ]}
      answered={{
        ...outcomeLine(outcome, '已修改设置'),
        ...(entry.device ? { device: entry.device } : {}),
      }}
    />
  )
}

// An MCP server.

export function mcpChangeWaits(entry: Of<'mcp_change'>, now = Date.now()): boolean {
  return entry.outcome === null && now < entry.expiresAt
}

export function McpChangeEntry(props: {
  entry: Of<'mcp_change'>
  sessionId: string
  place: Place
}) {
  const { entry, sessionId } = props
  const link = useLink()
  const agent = useAgentName(sessionId)
  const answer = (decision: 'confirm' | 'decline') => () =>
    call(link, 'market.answerMcpChange', { sessionId, entryId: entry.id, decision })
  const server = entry.server
  const adding = entry.action === 'add' && server !== null
  const items = adding
    ? [
        `${server.type === 'stdio' ? '命令' : '地址'}：${server.target}`,
        `给：${server.agents === 'all' ? '全部 Agent' : server.agents.join('、')}`,
        ...server.values.map((v) =>
          v.state === 'reference' ? `${v.name} = ${v.reference}` : `${v.name}（在电脑上填写）`,
        ),
      ]
    : entry.items.map(
        (item) => `${item.title}：${item.from ? '开' : '关'} → ${item.to ? '开' : '关'}`,
      )
  return (
    <ChangeCard
      place={props.place}
      entryId={entry.id}
      waiting={mcpChangeWaits(entry)}
      icon={E.mcp}
      title={adding ? `${agent} 想要添加 MCP 服务器` : `${agent} 想要切换 MCP 服务器`}
      target={adding ? server.title || server.name : `${entry.items.length} 个开关`}
      list={{ items }}
      footnote={adding ? '添加后它在这台电脑上以你的权限运行。' : null}
      actions={[
        { key: 'decline', label: '拒绝', tone: 'danger', run: answer('decline') },
        {
          key: 'confirm',
          label: adding ? '添加' : '切换',
          tone: 'primary',
          run: answer('confirm'),
        },
      ]}
      answered={{
        ...outcomeLine(entry.outcome ?? { kind: 'expired' }, adding ? '已添加' : '已切换'),
        ...(entry.device ? { device: entry.device } : {}),
      }}
    />
  )
}

// A terminal or browser tab the user opened.

export function surfaceWaits(entry: Of<'surface_access'>, now = Date.now()): boolean {
  return entry.decision === null && (entry.expiresAt === undefined || now < entry.expiresAt)
}

export function SurfaceAccessEntry(props: {
  entry: Of<'surface_access'>
  sessionId: string
  place: Place
}) {
  const { entry, sessionId } = props
  const link = useLink()
  const agent = useAgentName(sessionId)
  const what = entry.surface === 'terminal' ? '终端' : '浏览器标签页'
  const answer = (decision: 'allow' | 'deny') => () =>
    call(link, 'surfaces.answerAccess', { sessionId, entryId: entry.id, decision })
  const notes = [
    entry.readOnly ? '只读：它只看，不输入。' : null,
    entry.passwords ? '你允许过 Agent 输入密码，这个终端的密码不只你知道。' : null,
    entry.rename ? `并把它改名为「${entry.rename}」` : null,
  ].filter((n): n is string => n !== null)
  const allowed = entry.decision === 'allow' && !entry.revoked
  return (
    <ChangeCard
      place={props.place}
      entryId={entry.id}
      waiting={surfaceWaits(entry)}
      icon={entry.surface === 'terminal' ? G.terminal : G.globe}
      title={`${agent} 想要使用你打开的${what}`}
      target={entry.targetName}
      body={notes.length > 0 ? notes.join('\n') : null}
      actions={[
        { key: 'deny', label: '拒绝', tone: 'danger', run: answer('deny') },
        { key: 'allow', label: '允许', tone: 'primary', run: answer('allow') },
      ]}
      answered={{
        text: entry.revoked
          ? '已允许，后来撤回'
          : allowed
            ? `已允许使用${what}`
            : entry.decision === 'deny'
              ? '已拒绝'
              : '未在限定时间内得到答复',
        ok: allowed,
        ...(entry.device ? { device: entry.device } : {}),
      }}
    />
  )
}
