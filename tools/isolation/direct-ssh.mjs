// The host chooses SSH destinations and identities. Host shell access is a separate grant.
import { execFile, spawn } from 'node:child_process'
import { Duplex } from 'node:stream'
import { promisify } from 'node:util'
import { isIPv4 } from 'node:net'
import { networkInterfaces } from 'node:os'
import { join, dirname } from 'node:path'
import { lstat, readFile, realpath } from 'node:fs/promises'
import { createHash } from 'node:crypto'

const run = promisify(execFile)
export const serverName = 'kite_direct'
export const toolName = 'mcp__' + serverName + '__exec'
const mac = process.platform === 'darwin'
export const hostLabel = mac ? 'Mac' : 'Windows'
export const shellTool = mac ? 'mac' : 'windows'
// Keep the original grant bit so a v2 ticket cannot expand to another capability.
export const windowsTool = 'mcp__' + serverName + '__' + shellTool
export const windowsInstruction =
  'Only for work the user requests on their ' +
  hostLabel +
  ' host, use ' +
  windowsTool +
  ' for one noninteractive ' +
  (mac ? 'zsh' : 'PowerShell') +
  ' command at a time. Never use this tool for remote commands or to read credentials. Bash still runs in the VM.'
export const localInstruction =
  'You run inside a Cage VM. Work in the mounted project at the current directory. Do not SSH back to the host computer for local work. The VM shell runs inside the guest.'
export const remoteInstruction =
  'For remote commands use only ' +
  toolName +
  ' with the single destination selected by the user. Never retry via Bash, SSH, another transport or a relay. A failure or cancellation may happen after execution. Do not repeat a command without user confirmation.'
export const directHelp =
  '发送 /host-ssh 在本机窗口选择本机 SSH 配置或 Tailscale 设备。手动指定虚拟机身份可发送 /direct-ssh 用户名@IPv4[:端口] [密钥文件名]，仅为本次会话选择一台远程主机。默认使用虚拟机内 ~/.ssh/id_ed25519。请先在虚拟机内核对主机指纹并保存到 ~/.ssh/known_hosts。手动模式不会尝试宿主机密钥。不要填写密码或密钥内容。默认每条命令单独确认，输出会发给模型。发送 /direct-ssh off 关闭。'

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
    'Run one visible single-line command on the user-selected remote SSH server. Requires the user approval. No file or port forwarding. Never retry automatically.',
  inputSchema: {
    type: 'object',
    properties: { command: { type: 'string', minLength: 1, maxLength: 2048 } },
    required: ['command'],
    additionalProperties: false,
  },
}
const windowsSchema = {
  ...schema,
  name: shellTool,
  description:
    'Run a single ' +
    (mac ? 'zsh' : 'PowerShell') +
    ' command on the user-authorized ' +
    hostLabel +
    ' computer, starting in the shared project. No interactive input. Outputs are returned to the model. Never retry automatically.',
}
export async function directRequest(rpc, approve, execute, { ssh = true, windows = false } = {}) {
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
  const tools = [...(ssh ? [schema] : []), ...(windows ? [windowsSchema] : [])]
  if (rpc.method === 'tools/list') return ok({ tools })
  if (id === null || rpc.method !== 'tools/call' || !tools.some((t) => rpc.params?.name === t.name))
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

const numberIP = (ip) => ip.split('.').reduce((n, b) => n * 256 + Number(b), 0)
export function physicalRoute(host, lines, local) {
  if (!isIPv4(host) || isTailAddress(host) || local.has(host)) return null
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
    (!mac && process.platform !== 'win32') ||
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
    target.user +
    '@' +
    target.host +
    ':' +
    target.port +
    (isTailAddress(target.host) ? '  ·  Tailscale 点对点检测，线路可变化' : '  ·  物理网卡') +
    (target.alias ? '    ' + hostLabel + ' 宿主机密钥 ~/.ssh/' : '    虚拟机 ~/.ssh/') +
    target.key
  const task = run(helper, ['--confirm-ssh'], {
    cwd: dirname(helper),
    signal,
    timeout: 120000,
    env: mac
      ? systemEnvironment()
      : {
          SystemRoot: process.env.SystemRoot,
          WINDIR: process.env.WINDIR,
          ProgramData: process.env.ProgramData,
        },
  })
  task.child.stdin.on('error', () => {})
  task.child.stdin.end(label + '\n' + command + '\n')
  return task.then(
    () => true,
    () => false,
  )
}

export function isTailAddress(host) {
  if (!isIPv4(host)) return false
  const [first, second] = host.split('.').map(Number)
  return first === 100 && second >= 64 && second <= 127
}

function localAddresses() {
  return new Set(
    Object.values(networkInterfaces())
      .flat()
      .filter(Boolean)
      .map((row) => row.address),
  )
}

// A pipe to the verified helper, never to the VM. No shell or automatic
// ssh2 socket fallback. Windows confirms the interface and local address.
export function openSocket(helper, opts, route, target, signal) {
  const args = route.tail
    ? ['--ssh-tail', route.source, target.host, String(target.port)]
    : ['--ssh-link', String(route.index), route.source, target.host, String(target.port)]
  const process = spawn(helper, args, {
    cwd: opts.cwd,
    env: opts.env,
    signal,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  const link = Duplex.from({ readable: process.stdout, writable: process.stdin })
  process.on('error', () => link.destroy())
  process.on('close', () => link.destroy())
  link.once('close', () => {
    if (process.exitCode === null) process.kill()
  })
  return link
}

function systemEnvironment() {
  if (mac)
    return {
      HOME: process.env.HOME,
      USER: process.env.USER,
      LOGNAME: process.env.LOGNAME,
      TMPDIR: process.env.TMPDIR,
      PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
      LANG: 'en_US.UTF-8',
      SHELL: '/bin/sh',
    }
  const root = process.env.SystemRoot
  const system = join(root, 'System32')
  return {
    ProgramData: process.env.ProgramData,
    SystemRoot: root,
    WINDIR: root,
    PATH: system + ';' + root,
    ComSpec: join(system, 'cmd.exe'),
  }
}

function permissions(mode, apps) {
  if (
    !Number.isInteger(mode) ||
    mode < 0 ||
    mode > 31 ||
    !!(mode & 16) !== (apps !== '-') ||
    !/^(-|[*]|[a-f0-9]{64}(,[a-f0-9]{64}){0,15})$/.test(apps)
  )
    throw Error()
  return {
    vm: !!(mode & 1),
    ssh: !!(mode & 2),
    windows: !!(mode & 4),
    browser: !!(mode & 8),
    apps: mode & 16 ? apps : undefined,
  }
}

export function parseAccess(text) {
  // The old helper could only grant three capabilities. Never interpret a
  // legacy selection/remember bit as consent to a new tool.
  const legacy = /^([1-7]) (-|[0-9a-f]{64})$/.exec(text)
  const match = legacy ?? /^v2 ([1-9]\d?) (-|[0-9a-f]{64}) (\S+)$/.exec(text)
  if (!match || !!(Number(match[1]) & 2) !== (match[2] !== '-')) throw Error()
  return { ...permissions(Number(match[1]), match[3] ?? '-'), target: match[2] }
}

export async function readAccess({ helper, pin, signal, scope, ticket }) {
  await verifyHelper(helper, pin)
  signal.throwIfAborted()
  const child = run(helper, ['--read-access'], {
    cwd: dirname(helper),
    env: systemEnvironment(),
    signal,
    timeout: 8000,
    maxBuffer: 2048,
  })
  child.child.stdin.on('error', () => {})
  child.child.stdin.end(scope + '\n' + ticket + '\n')
  const { stdout } = await child
  return { ...parseAccess(stdout.trim()), ticket }
}

export async function authorizeSession({
  helper,
  pin,
  signal,
  account,
  project,
  remote,
  scope,
  target,
  previous,
  apps = '-',
  connected = false,
}) {
  await verifyHelper(helper, pin)
  signal.throwIfAborted()
  if (
    [account, project, remote].some((v) => typeof v !== 'string' || /[\p{C}\p{Zl}\p{Zp}]/u.test(v))
  )
    throw Error()
  const child = run(helper, ['--session-access'], {
    cwd: dirname(helper),
    env: systemEnvironment(),
    signal,
    timeout: 180000,
    maxBuffer: 8192,
  })
  child.child.stdin.on('error', () => {})
  child.child.stdin.end(
    [account, project, remote, scope, target, previous, apps, connected ? '1' : '0', ''].join('\n'),
  )
  const { stdout } = await child
  if (stdout.trim() === 'cancel') return { cancelled: true }
  const reply = /^(\d{1,2}) (\S+)(?: ([a-zA-Z0-9+/]{20,8000}={0,2}))?$/.exec(stdout.trim())
  if (!reply) throw Error()
  const mode = Number(reply[1])
  if (!remote && mode & 2) throw Error()
  return { ...permissions(mode, reply[2]), strict: mode === 0, ticket: reply[3], target }
}

// One noninteractive call in the host user's context. No listener, shared
// shell state, inherited API tokens, profile scripts or elevation request.
export async function runWindows({ command, dir, signal, validate }) {
  if (!directCommand({ command })) throw Error()
  const env = systemEnvironment()
  if (mac) {
    await validate()
    signal.throwIfAborted()
    try {
      const task = run('/bin/zsh', ['-f', '-c', command], {
        cwd: dir,
        env,
        signal,
        timeout: 60000,
        maxBuffer: 65536,
        encoding: 'utf8',
        shell: false,
      })
      task.child.stdin?.end()
      const { stdout } = await task
      return { text: stdout || 'Mac 命令完成，无标准输出。' }
    } catch (e) {
      if (!Number.isInteger(e.code) || e.killed || signal.aborted)
        return { failed: true, text: '本机命令中断或输出超限。可能已经执行，不要自动重试。' }
      return { failed: true, text: 'Mac 退出码 ' + e.code + '\n' + e.stdout }
    }
  }
  const exe = join(env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  for (const name of [
    'USERPROFILE',
    'TEMP',
    'TMP',
    'APPDATA',
    'LOCALAPPDATA',
    'ProgramFiles',
    'ProgramFiles(x86)',
    'USERNAME',
    'Path',
  ]) {
    if (process.env[name]) env[name.toUpperCase()] = process.env[name]
  }
  await validate()
  signal.throwIfAborted()
  const prefix =
    "[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);$ErrorActionPreference='Stop'; "
  try {
    const { stdout } = await run(
      exe,
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', prefix + command],
      {
        signal,
        cwd: dir,
        env,
        windowsHide: true,
        shell: false,
        timeout: 60000,
        maxBuffer: 65536,
        encoding: 'utf8',
      },
    )
    return { text: stdout || 'Windows 命令完成，无标准输出。' }
  } catch (e) {
    if (!Number.isInteger(e.code) || e.killed || signal.aborted)
      return { failed: true, text: '本机命令中断或输出超限。可能已经执行，不要自动重试。' }
    return { failed: true, text: 'Windows 退出码 ' + e.code + '\n' + e.stdout }
  }
}

export async function panelHelper(action, signal, input = '') {
  const helper = process.env.KITE_ISOLATION_HELPER
  const pin = process.env.KITE_ISOLATION_HELPER_PIN
  await verifyHelper(helper, pin)
  signal.throwIfAborted()
  const opts = {
    cwd: dirname(helper),
    env: systemEnvironment(),
    signal,
    windowsHide: true,
    encoding: 'utf8',
  }
  if (action === 'targets') {
    const { hostChoices } = await import('./host-ssh.mjs')
    const state = await tailCLI(['status', '--json'], opts, 2500)
      .then(JSON.parse)
      .catch(() => null)
    return hostChoices(state, localAddresses())
  }
  if (action !== '--save-access' && action !== '--access-apps') throw Error()
  const task = run(helper, [action], { ...opts, timeout: 8000, maxBuffer: 256 * 1024 })
  task.child.stdin.on('error', () => {})
  task.child.stdin.end(input)
  return (await task).stdout.trim()
}

export async function pickDirect({ helper, pin, signal }) {
  await verifyHelper(helper, pin)
  const env = systemEnvironment()
  const opts = { env, cwd: dirname(helper), signal, windowsHide: true, encoding: 'utf8' }
  const state = await tailCLI(['status', '--json'], opts, 2500)
    .then(JSON.parse)
    .catch(() => null)
  const { pickHost } = await import('./host-ssh.mjs')
  await verifyHelper(helper, pin)
  signal.throwIfAborted()
  return pickHost(helper, opts, state, localAddresses())
}
export async function executeDirect({
  target,
  command,
  signal,
  helper,
  pin,
  validate,
  revalidate,
  cli,
  guestEnv,
  stamp,
  selectedRoute,
}) {
  const failed = (text) => ({ text, failed: true })
  if (
    (!mac && process.platform !== 'win32') ||
    !cli ||
    !guestEnv?.CLAUDE_CAGE_CONFIG ||
    !directCommand({ command }) ||
    !parseTarget(target.user + '@' + target.host + ':' + target.port + ' ' + target.key)
  )
    throw Error()
  await verifyHelper(helper, pin)
  const env = systemEnvironment()
  const task = new AbortController()
  const stop = AbortSignal.any([signal, task.signal])
  const opts = {
    cwd: dirname(helper),
    env,
    windowsHide: true,
    signal: stop,
    encoding: 'utf8',
    maxBuffer: 65536,
  }
  const local = localAddresses()
  if (local.has(target.host)) return failed('目标是本机，请使用已授权的项目共享。未连接。')
  const tail = isTailAddress(target.host)
  let route,
    watch,
    changed = false
  try {
    await validate()
    if (tail) {
      route = await selectTailRoute(target.host, opts, readPeer, tailCLI, selectedRoute)
      if (!route) return failed('未确认 Tailscale 点对点线路。未发送 SSH 命令，不会改用中继。')
      watch = watchTailRoute(route, opts, () => {
        changed = true
        task.abort()
      })
    } else {
      await verifyHelper(helper, pin)
      const { stdout } = await run(helper, ['--ssh-routes'], { ...opts, timeout: 8000 })
      route = physicalRoute(target.host, stdout, local)
      if (!route) return failed('未确认物理直连线路。未连接。')
    }
    const checkRoute = async () => {
      stop.throwIfAborted()
      await revalidate()
      if (watch) await watch.check()
      stop.throwIfAborted()
    }
    let output
    if (target.alias) {
      if (tail && !selectedRoute) throw Error()
      const { hostCommand } = await import('./host-ssh.mjs')
      output = await hostCommand({
        target,
        stamp,
        command,
        route,
        opts,
        helper,
        checkRoute: async () => {
          await checkRoute()
          await verifyHelper(helper, pin)
        },
      })
    } else {
      const { guestCommand, launchSigner } = await import('./guest-ssh.mjs')
      await verifyHelper(helper, pin)
      stop.throwIfAborted()
      output = await guestCommand({
        target,
        command,
        signal: stop,
        signerProcess: (signal) => launchSigner({ cli, env: guestEnv, target, signal }),
        openLink: (signal) => openSocket(helper, opts, route, target, signal),
        checkRoute,
      })
    }
    if (watch && !changed && !stop.aborted) await watch.check()
    return changed
      ? failed('Tailscale 点对点状态改变，已断开。请检查远程任务，不要自动重试。')
      : output
  } catch (error) {
    if (changed) return failed('Tailscale 点对点状态改变，已断开。请检查远程任务，不要自动重试。')
    throw error
  } finally {
    watch?.close()
    task.abort()
  }
}

// A node's Relay field is its home DERP region even on a direct connection.
// Require an active endpoint and no peer relay. Pin both device identities
// across checks to catch address reassignment and account changes.
export function tailPeer(state, host, local) {
  if (
    !isTailAddress(host) ||
    local.has(host) ||
    state?.BackendState !== 'Running' ||
    !state.Self?.ID
  )
    return null
  const source = state.Self.TailscaleIPs?.find((ip) => isTailAddress(ip) && local.has(ip))
  const matches = Object.values(state.Peer ?? {}).filter((p) => p?.TailscaleIPs?.includes(host))
  if (!source || matches.length !== 1) return null
  const peer = matches[0]
  if (!peer.ID || peer.ID === state.Self.ID || !peer.Online || !peer.InNetworkMap) return null
  return {
    tail: true,
    host,
    source,
    self: state.Self.ID,
    peer: peer.ID,
    direct:
      peer.Active === true &&
      typeof peer.CurAddr === 'string' &&
      peer.CurAddr.trim().length > 0 &&
      !peer.PeerRelay,
  }
}

// Re-check the selected installation on a change, without scanning the entire
// signed bundle at every 750 ms peer status sample.
let verifiedTail
async function macTailIdentity(executable) {
  const files = [
    executable,
    join(dirname(executable), '../Info.plist'),
    join(dirname(executable), '../_CodeSignature/CodeResources'),
  ]
  const identity = await Promise.all(
    files.map(async (file) => {
      const info = await lstat(file, { bigint: true })
      if (!info.isFile() || info.isSymbolicLink() || (await realpath(file)) !== file) throw Error()
      return [info.dev, info.ino, info.ctimeNs, info.size].join(':')
    }),
  )
  return identity.join('|')
}
async function tailCLI(args, opts, timeout) {
  const base = process.env.ProgramW6432 || process.env.ProgramFiles
  if (!mac && !base) throw Error()
  const executable = mac
    ? '/Applications/Tailscale.app/Contents/MacOS/Tailscale'
    : join(base, 'Tailscale', 'tailscale.exe')
  if (mac) {
    const fingerprint = await macTailIdentity(executable)
    if (verifiedTail !== fingerprint) {
      await run(
        '/usr/bin/codesign',
        [
          '--verify',
          '--strict',
          '-R=anchor apple generic and (identifier "io.tailscale.ipn.macsys" or identifier "io.tailscale.ipn.macos")',
          '/Applications/Tailscale.app',
        ],
        { ...opts, timeout },
      )
      if ((await macTailIdentity(executable)) !== fingerprint) throw Error()
      verifiedTail = fingerprint
    }
  }
  const { stdout } = await run(executable, args, {
    ...opts,
    timeout,
    maxBuffer: 4 * 1024 * 1024,
  })
  return String(stdout)
}

async function readPeer(host, opts) {
  const json = await tailCLI(['status', '--json'], opts, 2500)
  return tailPeer(JSON.parse(json), host, localAddresses())
}

const samePeer = (a, b) => b?.direct === true && sameDevice(a, b)
const sameDevice = (a, b) =>
  !!b && a.host === b.host && a.source === b.source && a.self === b.self && a.peer === b.peer

/** @param {{host:string,source:string,peer:string,self:string}} [selected] */
export async function selectTailRoute(
  host,
  opts,
  read = readPeer,
  probe = tailCLI,
  selected = undefined,
) {
  try {
    const initial = await read(host, opts)
    if (selected && !sameDevice(selected, initial)) return null
    if (!initial || initial.direct) return initial
    // Discovery can involve DERP. No SSH socket is opened before a direct
    // connection has actually been reported by the local client.
    await probe(['ping', '--c=3', '--timeout=2s', '--until-direct=true', host], opts, 8000)
    const ready = await read(host, opts)
    return samePeer(initial, ready) ? ready : null
  } catch {
    return null
  }
}

export function watchTailRoute(route, opts, lost, read = readPeer) {
  let timer,
    pending,
    closed = false
  const close = () => {
    closed = true
    clearTimeout(timer)
  }
  const check = async () => {
    if (closed || opts.signal.aborted) throw Error()
    if (pending) return pending
    clearTimeout(timer)
    pending = (async () => {
      try {
        if (!samePeer(route, await read(route.host, opts))) throw Error()
        if (!closed)
          timer = setTimeout(() => {
            void check().catch(() => {})
          }, 750)
      } catch {
        if (!closed && !opts.signal.aborted) {
          close()
          lost()
        }
        throw Error()
      } finally {
        pending = undefined
      }
    })()
    return pending
  }
  return { check, close }
}
