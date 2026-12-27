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

export function createNotices({ publish, deny }) {
  let compacting
  let summaryDue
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
  const lines = (severity, text) => {
    const [title, ...rest] = clean(text).split('\n')
    notice(severity, title.trim(), rest.join('\n').trim())
  }
  const compaction = (id, status, more) =>
    publish({ sessionUpdate: 'compaction_update', compactionId: id, status, ...more })
  return {
    observe(msg) {
      if (msg.parent_tool_use_id || msg.agent_id) return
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
      notice('warning', refused, clean(text).replace(/^API Error: /, ''))
    },
    close() {
      if (compacting) compaction(compacting, 'cancelled')
      compacting = undefined
    },
  }
}
