// What the VM's CLI tells beside its reply: a context being compacted, a refused call, a model it
// changed to, a warning. Kite shows them as in its own chats with Claude.
import { randomUUID } from 'node:crypto'
import { label } from './tasks.mjs'

const clean = (text, max = 2000) =>
  typeof text === 'string' ? text.replace(/\r\n?/g, '\n').trim().slice(0, max) : ''
const deniers = {
  classifier: 'review',
  mode: 'mode',
  asyncAgent: 'mode',
  hook: 'hook',
}
const refused = 'Claude 拒绝了这次请求'
const count = (value) => (Number.isSafeInteger(value) && value > 0 ? value : 0)

export function createNotices({ publish, deny }) {
  let compacting
  let summaryDue
  let goal
  let declined = ''
  const told = new Set()
  const notice = (severity, title, description) => {
    const key = title + '\n' + (description ?? '')
    if (!title || told.has(key)) return
    told.add(key)
    publish({
      sessionUpdate: 'notice',
      severity,
      title,
      ...(description ? { description } : {}),
    })
  }
  /** Said each time, since the same command may run again. */
  const always = (severity, title, description) => {
    told.delete(title + '\n' + (description ?? ''))
    notice(severity, title, description)
  }
  // Goals are set and met between other messages. Only what changed is told.
  const goalChanged = (value) => {
    const condition = label(value?.condition, 300)
    if (!condition) {
      if (goal) always('info', '目标已结束：' + goal.condition)
      goal = undefined
      return
    }
    const reason = clean(value.last_reason, 1000)
    const checks = count(value.iterations)
    if (goal?.condition !== condition) always('info', '目标：' + condition)
    else if (checks > goal.checks && reason)
      always('info', '目标：' + condition, '已检查 ' + checks + ' 次 · 尚未达成：' + reason)
    goal = { condition, checks }
  }
  const recalled = (list) => {
    const memories = (Array.isArray(list) ? list.slice(0, 50) : []).flatMap((m) =>
      typeof m?.path === 'string' && m.path
        ? [
            {
              path: m.path.slice(0, 1000),
              scope: m.scope,
              ...(clean(m.content) ? { content: clean(m.content, 8000) } : {}),
            },
          ]
        : [],
    )
    if (memories.length)
      publish({
        sessionUpdate: 'notice',
        severity: 'info',
        title: '想起了 ' + memories.length + ' 条记忆',
        _meta: { 'kite/recall': memories },
      })
  }
  const lines = (severity, text) => {
    const [title, ...rest] = clean(text).split('\n')
    notice(severity, title.trim(), rest.join('\n').trim())
  }
  const compaction = (id, status, more) =>
    publish({ sessionUpdate: 'compaction_update', compactionId: id, status, ...more })
  return {
    observe(msg) {
      if (msg.parent_tool_use_id || msg.agent_id) return
      if (msg.type === 'active_goal') return goalChanged(msg.value)
      if (msg.type === 'user' && msg.refusal_retry === true)
        always('info', 'Claude 的安全审核中断了上面的回复，Claude 正在重试一次。')
      if (summaryDue && msg.type === 'user') {
        const content = msg.message?.content
        const summary =
          typeof content === 'string'
            ? content
            : Array.isArray(content)
              ? content.flatMap((b) => (b?.type === 'text' ? [b.text] : [])).join('\n')
              : ''
        if (/^This session is being continued/.test(summary)) {
          compaction(summaryDue, 'completed', { summary: [{ type: 'text', text: summary }] })
          summaryDue = undefined
        }
        return
      }
      if (msg.type !== 'system') return
      if (msg.subtype === 'status') {
        if (msg.status === 'compacting' && !compacting)
          compaction((compacting = randomUUID()), 'in_progress')
        else if (msg.status !== 'compacting' && compacting && msg.compact_result) {
          const failed = msg.compact_result === 'failed'
          compaction(compacting, failed ? 'failed' : 'completed', {
            ...(failed ? { error: clean(msg.compact_error) || null } : {}),
          })
          // The boundary that follows belongs to it.
          if (failed) compacting = undefined
        }
      }
      if (msg.subtype === 'compact_boundary') {
        summaryDue = compacting ?? randomUUID()
        compacting = undefined
        compaction(summaryDue, 'completed')
      }
      if (msg.subtype === 'permission_denied' && typeof msg.tool_use_id === 'string') {
        const reason = clean(msg.decision_reason) || clean(msg.message)
        deny(msg.tool_use_id, {
          by: deniers[msg.decision_reason_type] ?? 'rule',
          ...(reason ? { reason } : {}),
        })
      }
      if (msg.subtype === 'model_refusal_fallback' && msg.direction !== 'revert') {
        const to = label(msg.fallback_model, 80)
        if (to) notice('info', refused + '，已改用 ' + to, clean(msg.content))
      }
      if (msg.subtype === 'model_refusal_no_fallback') declined = clean(msg.content)
      if (msg.subtype === 'memory_recall') recalled(msg.memories)
      if (msg.subtype === 'local_command_output') {
        const text = clean(msg.content, 20_000)
        if (text) always('info', '命令输出', text)
      }
      if (msg.subtype === 'hook_response') {
        const failed =
          msg.outcome === 'error' || (msg.outcome !== 'cancelled' && !!count(msg.exit_code))
        const event = label(msg.hook_event, 60) || label(msg.hook_name, 60)
        if (failed)
          notice(
            'warning',
            [event, 'Hook 出错'].filter(Boolean).join(' '),
            clean(msg.stderr) || clean(msg.error) || clean(msg.output) || clean(msg.stdout),
          )
      }
      if (msg.subtype === 'session_title_changed') {
        const title = label(msg.title, 200)
        if (title) publish({ sessionUpdate: 'session_info_update', title })
      }
      if (
        msg.subtype === 'informational' &&
        (msg.level === 'warning' || msg.prevent_continuation === true)
      )
        lines('warning', msg.content)
      if (msg.subtype === 'notification')
        lines(['high', 'immediate'].includes(msg.priority) ? 'warning' : 'info', msg.text)
      if (msg.subtype === 'session_writes_lost')
        notice(
          'error',
          '虚拟机磁盘空间不足，部分对话记录没有保存',
          '清理虚拟机磁盘后再继续，否则恢复这个会话时可能缺少内容。',
        )
    },
    /** The turn ended since the model declined, with the CLI's own words about it. */
    refusal(text) {
      notice('warning', refused, (clean(text) || declined).replace(/^API Error: /, ''))
    },
    close() {
      if (compacting) compaction(compacting, 'cancelled')
      compacting = undefined
    },
  }
}
