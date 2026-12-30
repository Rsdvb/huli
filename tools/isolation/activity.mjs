import { backgroundTasks, fenced, isPlanTool, label, plainTitle, planResult } from './tasks.mjs'
import { fileToolOf, hostLabel, isShell, toolName, imageTool, taskTool } from './direct-ssh.mjs'
import { fileKind, fileTitle } from './host-files.mjs'
import { isAgentTool, trackAgents } from './guest-agents.mjs'

// Only summaries of guest operations cross the bridge. In particular a guest
// path must never become an ACP location, a host edit target or a file link.
const fileTools = new Map([
  ['Read', ['read', '读取']],
  ['NotebookRead', ['read', '读取笔记本']],
  ['Write', ['edit', '写入']],
  ['Edit', ['edit', '编辑']],
  ['MultiEdit', ['edit', '编辑']],
  ['NotebookEdit', ['edit', '编辑笔记本']],
  ['LSP', ['read', '分析']],
])
const textContent = (text) => [{ type: 'content', content: { type: 'text', text } }]

function details(name, input) {
  const file = fileTools.get(name)
  const path = label(input?.file_path ?? input?.notebook_path ?? input?.filePath)
  if (file) {
    const [kind, verb] = file
    const start = Number.isSafeInteger(input?.offset) && input.offset > 0 ? input.offset : 1
    const range =
      name === 'Read' && Number.isSafeInteger(input?.limit) && input.limit > 0
        ? ' · 第 ' + start + '–' + (start + input.limit - 1) + ' 行'
        : ''
    return { kind, title: [verb, path].filter(Boolean).join(' ') + range }
  }
  const description = label(input?.description)
  if (name === 'Bash') {
    // Never attach shell scripts, inline data, environment assignments or
    // argument lists to history. Prefer the human-readable CLI description.
    const program = /^\s*([a-zA-Z0-9_.+-]{1,48})(?=\s|$)/.exec(
      typeof input?.command === 'string' ? input.command.slice(0, 60) : '',
    )?.[1]
    const title = description || (program ? '虚拟机 · ' + program : '虚拟机命令')
    return { kind: 'execute', title }
  }
  if (name === 'Glob' || name === 'Grep' || name === 'WebSearch') {
    const query = label(input?.pattern ?? input?.query)
    const verb = name === 'Glob' ? '查找文件' : name === 'Grep' ? '搜索内容' : '搜索网页'
    return { kind: 'search', title: [verb, query].filter(Boolean).join(' ') }
  }
  if (name === 'WebFetch') {
    let domain = ''
    try {
      domain = new URL(input?.url).hostname
    } catch {
      // Omit malformed URLs and local addresses without a host.
    }
    return { kind: 'fetch', title: ('访问网页 ' + domain).trim() }
  }
  if (name === 'AskUserQuestion')
    return { kind: 'other', title: label(input?.questions?.[0]?.header, 80) || '提问' }
  if (name === 'ExitPlanMode') return { kind: 'other', title: '批准计划' }
  if (name === 'EnterPlanMode') return { kind: 'other', title: '先做计划，再动手' }
  if (name === 'Agent' || name === 'Task') return { kind: 'other', title: description || '子任务' }
  if (name === 'Skill') return { kind: 'other', title: ('技能 ' + label(input?.skill)).trim() }
  return { kind: 'other', title: label(name) || '隔离工具' }
}

function resultSummary(name, result) {
  if ((name === 'Read' || name === 'NotebookRead') && Number.isSafeInteger(result?.file?.numLines))
    return '已读取 ' + result.file.numLines + ' 行'
  if ((name === 'Glob' || name === 'Grep') && Number.isSafeInteger(result?.numFiles))
    return '匹配 ' + result.numFiles + ' 个文件'
  if (name === 'Bash' && Number.isSafeInteger(result?.exitCode)) return '退出码 ' + result.exitCode
}

/** What a tool of the VM printed, for a chat that may show it. */
function output(block, structured) {
  const text = Array.isArray(block?.content)
    ? block.content.flatMap((b) => (b?.type === 'text' ? [b.text] : [])).join('\n')
    : block?.content
  const all = typeof text === 'string' && text.trim() ? text : structured?.stdout
  return typeof all === 'string' && all.trim() ? fenced(all) : ''
}

// The writes whose arguments show in the open artifact while they stream, and how often.
const streamedTools = new Map([['mcp__kettu__update_artifact', 'update_artifact']])
const STREAM_MS = 120
const STREAM_CHARS = 5 * 1024 * 1024
const FIELD_CHARS = 20_000

/** The arguments of one of Kite's own tools as its card shows them, without whole documents. */
function argumentsOf(input) {
  const short = (value) =>
    typeof value === 'string' && value.length > FIELD_CHARS
      ? value.slice(0, FIELD_CHARS) + '…'
      : value
  return JSON.parse(JSON.stringify(input, (_, value) => short(value)))
}

/** What one of Kite's own tools answered: text as it is, JSON and failures as written, images. */
function ownContent(block, failed) {
  const parts = Array.isArray(block?.content)
    ? block.content
    : typeof block?.content === 'string'
      ? [{ type: 'text', text: block.content }]
      : []
  const text = parts
    .flatMap((b) => (b?.type === 'text' && typeof b.text === 'string' ? [b.text] : []))
    .join('\n')
    .trim()
  const images = parts.flatMap((b) =>
    b?.type === 'image' && typeof b.source?.data === 'string'
      ? [
          {
            type: 'content',
            content: { type: 'image', data: b.source.data, mimeType: b.source.media_type },
          },
        ]
      : [],
  )
  const written = failed || /^[[{]/.test(text)
  return [...(text ? textContent(written ? fenced(text) : text) : []), ...images]
}

// One Claude tool can start as a partial stream block, be repeated in a full
// assistant message and then be submitted for permission. Use one ACP row.
// `full` is for a chat that may do everything here: its commands in the VM show whole, as on this
// computer. `publish(update, room)` sends to a subagent's chat when it has a `room`.
export function createActivity({
  session,
  publish,
  report,
  progress = () => {},
  direct,
  windows,
  surface,
  authorized,
  full = false,
}) {
  const calls = new Map()
  const finished = new Set()
  const remoteCalls = new Set()
  const blocks = new Map()
  const board = backgroundTasks(report)
  const agents = trackAgents({ session, publish, progress })
  // `parent` is the call of the subagent that uses the tool.
  /** A tool of Kite's own shows its own card, as in a chat that runs on this computer. */
  const ownTool = (id, call, input) => {
    const given = input && typeof input === 'object' && Object.keys(input).length > 0
    if (call.title && (!given || call.given)) return
    call.given = !!given
    publish(
      {
        sessionUpdate: call.title ? 'tool_call_update' : 'tool_call',
        toolCallId: id,
        title: call.own,
        kind: 'other',
        ...(given ? { rawInput: argumentsOf(input) } : {}),
        status: 'in_progress',
      },
      call.room,
    )
    call.title = call.own
    call.kind = 'other'
  }
  /** Tells the viewers of an open artifact where the agent writes, as Kite's own chats do. */
  const written = ({ id, write: tool, json }, phase) =>
    publish({
      sessionUpdate: 'tool_call_update',
      toolCallId: id,
      _meta: { 'kettu/streamedArguments': { tool, json, phase } },
    })
  const tool = (id, name, input, parent) => {
    if (!id || typeof id !== 'string' || typeof name !== 'string' || !name || finished.has(id))
      return
    let call = calls.get(id)
    if (call && name !== call.name) return
    if (!call) {
      const file = windows ? fileToolOf(name) : undefined
      const local = file || (windows && isShell(name))
      if (local || (direct && name === toolName)) remoteCalls.add(id)
      const special =
        windows && name === imageTool
          ? '查看本机图片'
          : windows && name === taskTool
            ? '查看本机后台任务'
            : file
              ? fileTitle(file)
              : local
                ? hostLabel + ' 本机命令'
                : remoteCalls.has(id)
                  ? authorized
                    ? 'SSH 直连 · 会话授权'
                    : 'SSH 直连 · 等待本机确认'
                  : surface?.label(name)
      const does = file ? fileKind(file) : local ? 'execute' : undefined
      const shell = !!local && !file
      const plan = isPlanTool(name)
      const own = surface?.own?.(name)
      call = { name, special, does, shell, plan, own, agent: isAgentTool(name) }
      calls.set(id, call)
    }
    if (parent) {
      call.child = true
      call.room = agents.room(parent)
    }
    if (call.agent) {
      // One the CLI may still drop, to ask the model again, is not shown yet.
      if (!call.partial) agents.start(id, input, parent)
      return
    }
    if (call.plan) {
      if (input && typeof input === 'object' && Object.keys(input).length) call.input = input
      return
    }
    if (call.own) return ownTool(id, call, input)
    // What a command on this computer is for, in the agent's words. The command itself follows
    // once it runs.
    const about = call.shell && label(input?.description)
    if (call.title && ((call.special && !about) || !input || !Object.keys(input).length)) return
    const row = call.special
      ? { kind: call.does ?? 'other', title: about || call.special }
      : details(name, input)
    row.title = plainTitle(row.title)
    if (row.title === call.title) return
    const { command, description } = input ?? {}
    const shown = full && name === 'Bash' && typeof command === 'string'
    publish(
      {
        sessionUpdate: call.title ? 'tool_call_update' : 'tool_call',
        toolCallId: id,
        ...row,
        ...(shown ? { rawInput: { command, ...(description ? { description } : {}) } } : {}),
        status: 'in_progress',
      },
      call.room,
    )
    call.title = row.title
    call.kind = row.kind
  }
  // `cut` is for a call that got no result, since the turn or its connection ended before, and
  // `denied` for one that was not allowed: by whom, and why.
  const finishTool = (id, failed, block, structured, { cut = false, denied } = {}) => {
    const call = calls.get(id)
    if (!call) return
    calls.delete(id)
    remoteCalls.delete(id)
    finished.add(id)
    if (call.plan) {
      failed = failed || structured?.success === false || !!structured?.error
      if (!call.child && !failed && block)
        planResult(session, call.name, call.input, block, structured, publish, calls)
    }
    // Kite's own chats with Claude do not show these calls either, whatever came of them.
    if (call.agent) agents.result(id, failed, block, structured, cut || !!denied)
    if ((call.plan || call.agent) && !call.approval) return
    if (call.own) {
      const structuredContent = failed ? undefined : surface.structured?.(id)
      const content = ownContent(block, failed)
      if (call.wrote && failed) written(call.wrote, 'failed')
      return publish(
        {
          sessionUpdate: 'tool_call_update',
          toolCallId: id,
          status: failed ? 'failed' : 'completed',
          ...(cut || denied
            ? { _meta: { 'kite/cut': true, ...(denied ? { 'kite/denied': denied } : {}) } }
            : {}),
          ...(content.length ? { content } : {}),
          ...(structuredContent ? { rawOutput: { structuredContent } } : {}),
        },
        call.room,
      )
    }
    const printed = full && !call.special && (failed || call.name === 'Bash')
    const summary =
      (printed && output(block, structured)) || (!failed && resultSummary(call.name, structured))
    const _meta = { 'kite/cut': true, ...(denied ? { 'kite/denied': denied } : {}) }
    publish(
      {
        sessionUpdate: 'tool_call_update',
        toolCallId: id,
        status: failed ? 'failed' : 'completed',
        ...(cut || denied ? { _meta } : {}),
        ...(call.plan ? { title: '更新任务计划', kind: 'other' } : {}),
        ...(summary ? { content: textContent(summary) } : {}),
      },
      call.room,
    )
  }
  const cut = (id) => finishTool(id, true, undefined, undefined, { cut: true })
  const drop = () => {
    for (const b of blocks.values()) if (b.write && b.json) written(b, 'failed')
    blocks.clear()
  }
  const interrupt = (all = false) => {
    drop()
    // A subagent in the background works on while the turn waits for its connection.
    for (const [id, call] of [...calls]) if (all || !agents.apart(call.room)) cut(id)
  }
  const stream = (e) => {
    if (!e) return
    if (e.type === 'message_start') {
      drop()
      // The CLI asks again after a lost connection. What it dropped never becomes a message.
      for (const [id, call] of [...calls]) if (call.partial) cut(id)
    }
    if (e.type === 'content_block_start' && e.content_block?.type === 'tool_use') {
      const { id, name, input } = e.content_block
      tool(id, name, input)
      if (calls.has(id)) {
        calls.get(id).partial = true
        const write = streamedTools.get(calls.get(id).own)
        blocks.set(e.index, { id, name, json: '', write })
      }
    }
    const b = blocks.get(e.index)
    if (!b) return
    if (
      e.type === 'content_block_delta' &&
      e.delta?.type === 'input_json_delta' &&
      typeof e.delta.partial_json === 'string'
    ) {
      const most = b.write ? STREAM_CHARS : 65536
      if (b.json.length + e.delta.partial_json.length > most) {
        // The whole of it still comes with the message. Viewers stop waiting for the rest.
        if (b.write && b.json) written(b, 'failed')
        blocks.delete(e.index)
        return
      }
      b.json += e.delta.partial_json
      // Each update holds the whole of it so far, so a long one is sent less often.
      if (b.write && Date.now() - (b.sent ?? 0) >= Math.max(STREAM_MS, b.json.length / 200)) {
        b.sent = Date.now()
        written(b, 'delta')
      }
    }
    if (e.type === 'content_block_stop') {
      blocks.delete(e.index)
      if (b.write && b.json) {
        written(b, 'done')
        if (calls.has(b.id)) calls.get(b.id).wrote = b
      }
      if (b.json) {
        let input
        try {
          input = JSON.parse(b.json)
        } catch {
          return
        }
        tool(b.id, b.name, input)
      }
    }
  }
  return {
    calls,
    remoteCalls,
    tool,
    finishTool,
    interrupt,
    roomOf: (id) => calls.get(id)?.room,
    /** Whether subagents or workflows in the background work on without the reply. */
    get working() {
      return board.agents === undefined ? agents.working : board.agents > 0
    },
    approved(id) {
      // The permission card temporarily supplies its own label and kind.
      // Restore the live action without resending private approval input.
      const call = calls.get(id)
      if (call && !call.plan && call.title)
        publish(
          {
            sessionUpdate: 'tool_call_update',
            toolCallId: id,
            title: call.title,
            kind: call.kind,
            status: 'in_progress',
          },
          call.room,
        )
    },
    observe(msg) {
      board.observe(msg)
      agents.observe(msg)
      if (msg.type === 'stream_event' && !msg.parent_tool_use_id) stream(msg.event)
      if (
        msg.type === 'tool_progress' &&
        msg.tool_use_id &&
        msg.tool_name &&
        !msg.parent_tool_use_id
      )
        tool(msg.tool_use_id, msg.tool_name)
      if (!Array.isArray(msg.message?.content)) return
      const blocks = msg.message.content
      const single =
        msg.type === 'user' && blocks.filter((b) => b?.type === 'tool_result').length === 1
      for (const block of blocks) {
        if (msg.type === 'assistant' && block?.type === 'tool_use') {
          delete calls.get(block.id)?.partial
          tool(block.id, block.name, block.input, msg.parent_tool_use_id)
        }
        if (msg.type === 'user' && block?.type === 'tool_result')
          finishTool(
            block.tool_use_id,
            block.is_error,
            block,
            single ? msg.tool_use_result : undefined,
          )
      }
    },
    close() {
      interrupt(true)
      agents.close()
      board.close()
    },
  }
}
