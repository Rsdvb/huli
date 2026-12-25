// Host side only. The guest can propose a remote command. It cannot select a
// route, an identity, a host, or a local program, or receive a socket.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { isIPv4 } from 'node:net'
import { homedir, networkInterfaces } from 'node:os'
import { join, dirname } from 'node:path'
import { lstat, readFile, realpath } from 'node:fs/promises'
import { createHash } from 'node:crypto'

const run = promisify(execFile)
export const serverName = 'kite_direct'
export const toolName = 'mcp__' + serverName + '__exec'
export const localInstruction =
  'You run inside a Cage VM. Work in the mounted project at the current directory. Do not SSH back to the Windows host for local work. The VM shell runs inside the guest.'
export const remoteInstruction =
  'For remote commands use only ' +
  toolName +
  ' with the single destination selected by the user. Never retry via Bash, SSH, another transport or a relay. A failure or cancellation may happen after execution. Do not repeat a command without user confirmation.'
export const directHelp =
  '发送 /direct-ssh 用户名@IPv4[:端口] [密钥文件名]，仅为本次会话选择一台远程主机。默认使用 Windows 用户目录下 .ssh 中的 id_ed25519。请先核对并保存主机指纹到 known_hosts。不要填写密码或密钥内容。每条命令单独确认，输出会发给模型。发送 /direct-ssh off 关闭。'

export function parseTarget(text) {
  const match =
    /^([a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63})@([0-9.]+)(?::([1-9]\d{0,4}))?(?: +([a-zA-Z0-9_][a-zA-Z0-9_.-]{0,79}))?$/.exec(
      text,
    )
  if (!match || !isIPv4(match[2])) return null
  const [, user, host, num, key = 'id_ed25519'] = match
  const port = Number(num || 22)
  const [a, b] = host.split('.').map(Number)
  if (
    port > 65535 ||
    a === 0 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 198 && b >= 18 && b <= 21) ||
    /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(key) ||
    key.endsWith('.')
  )
    return null
  return { user, host, port, key }
}

export function directCommand(args) {
  const command = args?.command
  return typeof command === 'string' &&
    command.trim() &&
    command.length <= 2048 &&
    !/[\p{C}\p{Zl}\p{Zp}]/u.test(command) &&
    Object.keys(args).length === 1
    ? command
    : null
}

const schema = {
  name: 'exec',
  description:
    'Run one visible single-line command on the user-selected remote SSH server. Each command requires approval. No file or port forwarding. Never retry automatically.',
  inputSchema: {
    type: 'object',
    properties: { command: { type: 'string', minLength: 1, maxLength: 2048 } },
    required: ['command'],
    additionalProperties: false,
  },
}
export async function directRequest(rpc, approve, execute) {
  const id = typeof rpc?.id === 'string' || Number.isSafeInteger(rpc?.id) ? rpc.id : null
  const ok = (result) => ({ jsonrpc: '2.0', ...(id === null ? {} : { id }), result })
  const error = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } })
  if (rpc?.jsonrpc !== '2.0') return error(-32600, 'Invalid request')
  if (rpc.method === 'initialize')
    return ok({
      protocolVersion: '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: serverName, version: '1.0.0' },
    })
  if (rpc.method === 'notifications/initialized' || rpc.method === 'ping') return ok({})
  if (rpc.method === 'tools/list') return ok({ tools: [schema] })
  if (id === null || rpc.method !== 'tools/call' || rpc.params?.name !== schema.name)
    return error(-32601, 'Unknown request')
  const command = directCommand(rpc.params.arguments)
  if (!command) return error(-32602, 'Expected one short, single-line command')
  const outcome = (text, isError = true) => ok({ isError, content: [{ type: 'text', text }] })
  try {
    if (!(await approve(command))) return outcome('未获本次授权。不要改用其他线路或重试。')
    const result = await execute(command)
    return outcome(result.text, !!result.failed)
  } catch {
    return outcome('直连已中止。请先核对远程状态，不要自动重试或切换线路。')
  }
}

export function sshArgs(target, command, key, index, source) {
  const { host, user, port } = target
  // No host ssh_config, jump host, agent, local commands or inherited forwards.
  // ProxyCommand is a fixed local stdio transport, with numeric arguments only.
  return [
    '-F',
    'none',
    '-T',
    '-n',
    '-i',
    key,
    '-l',
    user,
    '-p',
    String(port),
    ...[
      'BatchMode=yes',
      'PasswordAuthentication=no',
      'KbdInteractiveAuthentication=no',
      'PreferredAuthentications=publickey',
      'IdentitiesOnly=yes',
      'IdentityAgent=none',
      'ForwardAgent=no',
      'ForwardX11=no',
      'ClearAllForwardings=yes',
      'PermitLocalCommand=no',
      'StrictHostKeyChecking=yes',
      'UpdateHostKeys=no',
      'UserKnownHostsFile=~/.ssh/known_hosts',
      'GlobalKnownHostsFile=none',
      'ControlPath=none',
      'ConnectionAttempts=1',
      'ConnectTimeout=10',
      'ServerAliveInterval=10',
      'ServerAliveCountMax=2',
      'ProxyCommand=.\\Cage.exe --ssh-link ' + [index, source, host, port].join(' '),
    ].flatMap((value) => ['-o', value]),
    '--',
    host,
    command,
  ]
}

// Read only Windows' active physical routes. Never insert guest text into the script.
const routes = String.raw`$ErrorActionPreference = 'Stop'
$indices = @(NetAdapter\Get-NetAdapter -Physical | Where-Object { $_.Status -eq 'Up' } | ForEach-Object { $_.ifIndex })
$addresses = @(NetTCPIP\Get-NetIPAddress -AddressFamily IPv4 -AddressState Preferred | Where-Object { !$_.SkipAsSource -and $_.InterfaceIndex -in $indices })
foreach ($r in NetTCPIP\Get-NetRoute -AddressFamily IPv4 -PolicyStore ActiveStore) {
 if ($r.InterfaceIndex -notin $indices -or ($r.NextHop -ne '0.0.0.0' -and $r.DestinationPrefix -ne '0.0.0.0/0')) { continue }
 foreach ($a in $addresses) {
  if ($a.InterfaceIndex -eq $r.InterfaceIndex) {
   [Console]::WriteLine(('{0} {1} {2} {3}' -f $r.InterfaceIndex,$a.IPAddress,$r.DestinationPrefix,([int]$r.RouteMetric + [int]$r.InterfaceMetric)))
  }
 }
}`
const numberIP = (ip) => ip.split('.').reduce((n, b) => n * 256 + Number(b), 0)
export function physicalRoute(host, lines, local) {
  if (!isIPv4(host) || local.has(host)) return null
  const privateAddress = /^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(host)
  const candidates = []
  for (const line of lines.trim().split(/\r?\n/)) {
    const [index, source, prefix, metric] = line.split(' ')
    if (
      !/^[1-9]\d{0,8}$/.test(index) ||
      !isIPv4(source) ||
      !local.has(source) ||
      !/^\d+$/.test(metric)
    )
      continue
    const [network, length] = prefix.split('/')
    if (!isIPv4(network) || !/^\d+$/.test(length)) continue
    const bits = Number(length)
    if (bits > 32 || (!bits && privateAddress)) continue
    const block = 2 ** (32 - bits)
    const start = numberIP(network)
    const dest = numberIP(host)
    if (
      dest < start ||
      dest >= start + block ||
      Math.floor(numberIP(source) / block) !== Math.floor(start / block)
    )
      continue
    if (bits && bits < 31 && (dest === start || dest === start + block - 1)) return null
    candidates.push({ index: Number(index), source, bits, metric: Number(metric) })
  }
  return candidates.sort((a, b) => b.bits - a.bits || a.metric - b.metric)[0] ?? null
}

async function verifyHelper(helper, pin) {
  if (
    process.platform !== 'win32' ||
    !helper ||
    !pin ||
    (await realpath(helper)) !== helper ||
    createHash('sha256')
      .update(await readFile(helper))
      .digest('hex') !== pin
  )
    throw Error()
}
export async function confirmDirect({ target, command, signal, helper, pin }) {
  await verifyHelper(helper, pin)
  signal.throwIfAborted()
  const label =
    target.user + '@' + target.host + ':' + target.port + '    Windows .ssh/' + target.key
  const task = run(helper, ['--confirm-ssh'], {
    cwd: dirname(helper),
    signal,
    timeout: 120000,
    env: {
      SystemRoot: process.env.SystemRoot,
      WINDIR: process.env.WINDIR,
      ProgramData: process.env.ProgramData,
      USERPROFILE: homedir(),
    },
  })
  task.child.stdin.on('error', () => {})
  task.child.stdin.end(label + '\n' + command + '\n')
  return task.then(
    () => true,
    () => false,
  )
}
export async function executeDirect({ target, command, signal, helper, pin, validate }) {
  const failed = (text) => ({ text, failed: true })
  if (
    process.platform !== 'win32' ||
    !pin ||
    !helper ||
    !directCommand({ command }) ||
    !parseTarget(target.user + '@' + target.host + ':' + target.port + ' ' + target.key)
  )
    throw Error()
  const sshDir = join(homedir(), '.ssh')
  const key = join(sshDir, target.key)
  const known = join(sshDir, 'known_hosts')
  const base = dirname(helper)
  await verifyHelper(helper, pin)
  if ((await realpath(sshDir)) !== sshDir) throw Error()
  for (const file of [key, known]) {
    if (!(await lstat(file).catch(() => null))?.isFile() || (await realpath(file)) !== file)
      return failed('请在 Windows 的 .ssh 中检查指定密钥和 known_hosts 文件。未连接。')
  }
  const root = process.env.SystemRoot
  const system = join(root, 'System32')
  const shell = join(system, 'WindowsPowerShell', 'v1.0')
  const env = {
    ProgramData: process.env.ProgramData,
    USERNAME: process.env.USERNAME,
    SystemRoot: root,
    WINDIR: root,
    USERPROFILE: homedir(),
    PATH: system + ';' + root,
    ComSpec: join(system, 'cmd.exe'),
    PSModulePath: join(shell, 'Modules'),
    SSH_ASKPASS_REQUIRE: 'never',
  }
  const opts = { cwd: base, env, windowsHide: true, signal, encoding: 'utf8', maxBuffer: 65536 }
  const { stdout } = await run(
    join(shell, 'powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command', routes],
    { ...opts, timeout: 8000 },
  )
  const local = new Set(
    Object.values(networkInterfaces())
      .flat()
      .map((row) => row.address),
  )
  const route = physicalRoute(target.host, stdout, local)
  if (!route) return failed('未确认物理直连线路或目标是本机。未连接。')
  const args = sshArgs(target, command, key, route.index, route.source)
  await validate()
  signal.throwIfAborted()
  try {
    const output = await run(join(system, 'OpenSSH', 'ssh.exe'), args, { ...opts, timeout: 60000 })
    return { text: output.stdout || '命令成功，无标准输出。' }
  } catch (error) {
    // Local SSH diagnostics can include host paths. Never forward them.
    if (error.code === 255)
      return failed('SSH 连接或认证失败。请核对线路、主机指纹和登录密钥。不要自动重试。')
    if (Number.isInteger(error.code) && error.code > 0 && error.code < 255)
      return failed('远程退出码 ' + error.code + '\n' + (error.stdout ?? ''))
    throw error
  }
}
