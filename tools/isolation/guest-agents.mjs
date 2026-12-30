// The subagents of one turn, each as a chat of its own under the chat that started it, as Kite
// shows those of a Claude on this computer.
import { label } from './tasks.mjs'

export const isAgentTool = (name) => name === 'Agent' || name === 'Task'

const textBlock = (text) => ({ type: 'text', text })
const textsOf = (content) =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.flatMap((b) => (b?.type === 'text' && b.text ? [b.text] : [])).join('\n')
      : ''
// What the CLI puts for the model around a subagent's answer.
const heading = /^[\s\S]*?\[Subagent hand-back\][\s\S]*?The report follows:\s*/
const trailer = /\n*(?:agentId: \S+[\s\S]*|<usage>[\s\S]*<\/usage>\s*)$/

/**
 * `publish(update, room)` sends to the chat `room`, or to the turn's own without one. `progress`
 * tells what a running subagent does now.
 */
export function trackAgents({ session, publish, progress }) {
  // By the id of the call that started it, which also names its chat.
  const agents = new Map()
  const byTask = new Map()
  const update = (agent, more) =>
    publish({ sessionUpdate: 'subagent_update', sessionId: agent.id, ...more }, agent.parent)
  const end = (agent, stopReason, message) => {
    if (!agent || agent.ended) return
    agent.ended = true
    update(agent, {
      state: {
        state: 'idle',
        stopReason,
        ...(stopReason === 'error' && message ? { error: { code: -32603, message } } : {}),
      },
    })
  }
  return {
    /** The chat a message belongs to by the call it came from; undefined for the turn's own. */
    room: (call) => (agents.has(call) ? call : undefined),
    /** Whether that chat's subagent runs in the background. */
    apart: (room) => !!agents.get(room)?.apart && !agents.get(room).ended,
    /** Whether any subagent runs in the background. */
    get working() {
      return [...agents.values()].some((agent) => agent.apart && !agent.ended)
    },
    start(id, input, parent) {
      if (agents.has(id) || !input || typeof input !== 'object' || !Object.keys(input).length)
        return
      const agent = { id, parent: agents.has(parent) ? parent : undefined }
      agents.set(id, agent)
      update(agent, {
        title: label(input.description) || '子任务',
        description: label(input.subagent_type, 80) || null,
        state: { state: 'running' },
      })
      const prompt = textsOf(input.prompt)
      if (prompt)
        publish(
          {
            sessionUpdate: 'session_message',
            messageId: 'ask-' + id,
            senderSessionId: agent.parent ?? session.id,
            content: [textBlock(prompt)],
          },
          id,
        )
    },
    /** The result of the call that started it. One in the background goes on. */
    result(id, failed, block, structured, cut) {
      const agent = agents.get(id)
      if (!agent) return
      if (structured?.isAsync === true || structured?.status === 'async_launched') {
        agent.apart = true
        if (structured.agentId) byTask.set(String(structured.agentId), agent)
      }
      if (agent.apart && !failed) return
      const answer = textsOf(structured?.content) || textsOf(block?.content)
      const text = answer.replace(heading, '').replace(trailer, '').trim()
      if (failed) return end(agent, cut ? 'cancelled' : 'error', text.slice(0, 2000))
      // A CLI that does not pass on what a subagent says still gives its answer.
      if (text && !agent.spoke)
        publish({ sessionUpdate: 'agent_message_chunk', content: textBlock(text) }, id)
      end(agent, 'end_turn')
    },
    observe(msg) {
      if (msg.type === 'system') {
        const agent = agents.get(msg.tool_use_id) ?? byTask.get(String(msg.task_id))
        if (!agent) return
        if (msg.task_id) byTask.set(String(msg.task_id), agent)
        if (msg.is_backgrounded === true) agent.apart = true
        const now = msg.subtype === 'task_progress' && label(msg.summary || msg.description)
        if (now && !agent.ended && now !== agent.now) {
          agent.now = now
          progress(agent.id, now, agent.parent)
        }
        // One the turn waits for ends with its result, which comes after this.
        if (msg.subtype === 'task_notification' && agent.apart)
          end(
            agent,
            msg.status === 'failed' ? 'error' : msg.status === 'stopped' ? 'cancelled' : 'end_turn',
            label(msg.summary),
          )
        return
      }
      const agent = agents.get(msg.parent_tool_use_id)
      if (!agent || msg.type !== 'assistant' || !Array.isArray(msg.message?.content)) return
      for (const block of msg.message.content) {
        const thought = block?.type === 'thinking'
        const text = thought ? block.thinking : block?.type === 'text' ? block.text : ''
        if (!text) continue
        if (!thought) agent.spoke = true
        publish(
          {
            sessionUpdate: thought ? 'agent_thought_chunk' : 'agent_message_chunk',
            ...(msg.message.id ? { messageId: msg.message.id } : {}),
            content: textBlock(text),
          },
          agent.id,
        )
      }
    },
    /** The process is gone, and with it all it still ran. */
    close() {
      for (const agent of agents.values()) end(agent, 'cancelled')
    },
  }
}
