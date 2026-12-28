// A thread entry the phone has no card of its own for, never drawn as nothing: one that waits says
// to answer it on the computer and names which; one that only tells something names what it is.
// EntryView's switch is exhaustive, so a kind added upstream fails the type check until it is
// given a card or sent here on purpose.

import type { ThreadEntry } from '@shared/thread'
import { useActiveHost } from '../../host'
import { computerName } from '../../store'
import { G } from '../../ui/session/icons'
import { type Place } from './AccessEntries'
import { AskCard, QuietLine, useSender, WaitingLine } from './kit'

/** What each kind is, in a few words. */
const KIND_NAME: Partial<Record<ThreadEntry['kind'], string>> = {
  bot_change: 'Bot 的改动',
  bot_channel_reply: 'Bot 在聊天软件里的回复',
  bot_delivery: 'Bot 交付的代码改动',
  bot_event: 'Bot 的状态变化',
  bot_notice: 'Bot 收到的外部请求',
  bot_receipt: 'Bot 的工作回执',
  bot_ssh_access: 'Bot 访问 SSH 服务器',
  bot_dispatch: 'Bot 派发任务',
  bot_handoff: 'Bot 交接',
  bot_target_access: 'Bot 访问另一台电脑',
  bot_work_request: 'Bot 的工作请求',
  task_delivery: '任务交付',
  remote_delegation: '交给另一台电脑的工作',
  plugin_denial: '插件拦下的操作',
  ssh_access: 'SSH 访问',
  ssh_exec: 'SSH 命令',
  ssh_alert: 'SSH 提醒',
  decision: '方案选择',
  file_access: '访问文件',
  extension_change: '安装或切换扩展',
}

/** What a request with a card of its own is, for a guest who may not answer it. */
const OWNER_NAME: Partial<Record<ThreadEntry['kind'], string>> = {
  tool: '使用工具',
  browser_origin: '打开网站',
  computer_app: '操作电脑上的软件',
  computer_setup: '开启电脑操作',
  control_ask: '操作纸鸢',
  device_access: '使用手机或模拟器',
  project_mcp: '启用项目里的 MCP',
  project_hooks: '启用项目里的钩子',
  problem_report: '发送问题报告',
  memory: '写入记忆',
  market_publish: '发布到市场',
  secret_request: '填写密钥',
  theme_change: '更换主题',
  routine_change: '改动定时任务',
  settings_change: '改动设置',
  mcp_change: '改动 MCP',
  surface_access: '访问界面',
  genui: '填写表单',
}

export function kindName(kind: ThreadEntry['kind']): string {
  return KIND_NAME[kind] ?? kind
}

/** Whether an entry the phone has no card for still waits for the user, as far as it says. */
export function computerOnlyWaits(entry: ThreadEntry, now = Date.now()): boolean {
  if (entry.kind === 'decision') return entry.blocking && entry.status === 'waiting'
  // A fallback hint never blocks the agent; only a tool's request waits for an answer.
  if (entry.kind === 'file_access') return entry.source === 'tool' && entry.outcome === null
  const fields = entry as unknown as Record<string, unknown>
  const open =
    ('decision' in fields && fields.decision === null) ||
    ('outcome' in fields && fields.outcome === null)
  if (!open) return false
  // A card that asks has a time it counts as declined; without one it is under way, not asking.
  if (!('expiresAt' in fields)) return true
  return typeof fields.expiresAt === 'number' && now < fields.expiresAt
}

/** Huli: a request a guest's phone may not answer: the owner does, on any device of theirs. */
export function OwnerOnlyEntry(props: { entry: ThreadEntry }) {
  const { entry } = props
  const sender = useSender(entry.id)
  return (
    <AskCard
      icon={G.info}
      title="这一步由电脑的主人处理"
      {...(OWNER_NAME[entry.kind] ? { target: OWNER_NAME[entry.kind]! } : {})}
      body="访客不能处理这一类请求，Agent 在等主人处理。"
      actions={[]}
      sender={sender}
    />
  )
}

export function ComputerOnlyEntry(props: { entry: ThreadEntry; place: Place }) {
  const { entry } = props
  const host = useActiveHost()
  const sender = useSender(entry.id)
  const computer = computerName(host)
  const what = kindName(entry.kind)
  const waiting = computerOnlyWaits(entry)
  if (waiting && props.place === 'dock') {
    return (
      <AskCard
        icon={G.info}
        title="这一步需要在电脑上处理"
        target={what}
        body={`手机还不能回答这一类请求。请在「${computer}」上打开这个会话处理，Agent 在等。`}
        actions={[]}
        sender={sender}
      />
    )
  }
  if (props.place === 'dock') return null
  if (waiting) return <WaitingLine icon={G.info} text={`这一步需要在电脑上处理 · ${what}`} />
  return <QuietLine icon={G.info} text={what} detail={`在「${computer}」上查看`} />
}
