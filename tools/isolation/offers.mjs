// The slash commands a chat offers: the bridge's own, those of this computer and the VM's.
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { hostCommands } from './host-commands.mjs'
import { label } from './tasks.mjs'

const localCommands = [
  {
    name: 'access',
    description: '管理本机、浏览器和 SSH 权限。虚拟机内自动审查请在「隔离权限」中设置',
    input: { hint: '直接发送以授权 | status | off' },
  },
  {
    name: 'host-ssh',
    description: '打开本机 SSH 配置和 Tailscale 设备选择器',
    input: { hint: '直接发送以选择目标 | off' },
  },
  {
    name: 'direct-ssh',
    description: '选择本次对话的 SSH 直连目标或关闭直连',
    input: { hint: '用户名@IPv4[:端口] [密钥文件名] | off' },
  },
  { name: 'compact', description: '压缩较早的对话，腾出上下文空间' },
  {
    name: 'model',
    description: '查看或切换工作台模型',
    input: { hint: '查看当前环境的模型' },
  },
  {
    name: 'effort',
    description: '查看或切换思考强度（本地）',
    input: { hint: '查看当前模型的思考强度' },
  },
]

// What Kite's own controls replace, or what only works in Claude Code's terminal.
const skipped = new Set([
  ...['clear', 'cost', 'keybindings-help', 'login', 'logout', 'output-style:new'],
  ...['release-notes', 'todos', 'agents', 'auto-mode-setup', 'color', 'config', 'doctor'],
  ...['focus', 'heapdump', 'mcp', 'reload-plugins', 'rename', 'update-config'],
  'workflow-launch-exec',
])

/** The commands the CLI in the VM listed as it started, as Kite's menu takes them. */
export function guestCommands(raw) {
  const out = new Map()
  for (const command of Array.isArray(raw) ? raw.slice(0, 300) : []) {
    const name = command?.name
    if (typeof name !== 'string' || !/^[^\s/_][^\s/]{0,99}$/.test(name)) continue
    if (skipped.has(name) || out.has(name)) continue
    const hint = label(
      Array.isArray(command.argumentHint) ? command.argumentHint.join(' ') : command.argumentHint,
      200,
    )
    out.set(name, {
      name,
      description: label(command.description, 500),
      ...(hint ? { input: { hint } } : {}),
    })
  }
  return [...out.values()]
}

const fileOf = (bridge, choice) => bridge.catalogFile(choice + '\0commands')

function known(bridge, choice) {
  if (!bridge.guestCommands.has(choice)) {
    let rows = []
    try {
      rows = guestCommands(
        JSON.parse(readFileSync(fileOf(bridge, choice), 'utf8')).map((row) => ({
          ...row,
          argumentHint: row?.input?.hint,
        })),
      )
    } catch {
      // Not listed yet, which the first message does.
    }
    bridge.guestCommands.set(choice, rows)
  }
  return bridge.guestCommands.get(choice)
}

/** Keeps what the VM's CLI listed, so that a chat offers it before its first message too. */
export function learnCommands(bridge, s, raw) {
  const rows = guestCommands(raw)
  if (!rows.length || JSON.stringify(rows) === JSON.stringify(known(bridge, s.choice))) return
  bridge.guestCommands.set(s.choice, rows)
  try {
    const file = fileOf(bridge, s.choice)
    const tmp = file + '.' + randomUUID()
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
    writeFileSync(tmp, JSON.stringify(rows), { flag: 'wx', mode: 0o600 })
    renameSync(tmp, file)
  } catch {
    // The next start of the CLI lists them again.
  }
  bridge.offerCommands(s)
}

/** Every command of a chat. The first of a name wins, as it does when the command is sent. */
export function commandsOf(bridge, s, host) {
  const own =
    bridge.hostAvailable && !s.confined
      ? localCommands
      : localCommands.filter(({ name }) => ['model', 'effort', 'compact'].includes(name))
  const mine = host
    ? [...hostCommands(s.dir, bridge.workspaceHome).values()].map((c) => ({
        name: c.name,
        description: c.description,
        ...(c.hint ? { input: { hint: c.hint } } : {}),
      }))
    : []
  const all = new Map()
  for (const command of [...own, ...mine, ...known(bridge, s.choice)])
    if (!all.has(command.name)) all.set(command.name, command)
  return [...all.values()]
}
