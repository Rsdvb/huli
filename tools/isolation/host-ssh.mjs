// Host-only. Never pass the alias list, key locations, ssh_config or process
// diagnostics to the guest. A local dialog returns an index, never a path.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { lstat, readFile, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, win32 } from 'node:path'
import { isIPv4 } from 'node:net'
import { directCommand, parseTarget, isTailAddress } from './direct-ssh.mjs'

const run = promisify(execFile)
const mac = process.platform === 'darwin'
const label = mac ? 'Mac' : 'Windows'
const folder = join(homedir(), '.ssh')
const safeAlias = /^[\p{L}\p{N}_][\p{L}\p{N}_.-]{0,62}$/u

// Accept only standalone, literal Host blocks. Do not run ssh -G against
// user config: Match exec, includes and proxy directives can run programs.
export function configTargets(text) {
  const result = [],
    seen = new Set(),
    duplicates = new Set()
  let alias = '',
    block = null
  function finish() {
    if (!block || !safeAlias.test(alias)) return
    const { hostname, user, port = '22', identityfile } = block
    if (!hostname || !user || !identityfile) return
    const file = identityfile.replace(/^"([^"]+)"$/, '$1').replaceAll('\\', '/')
    const name = win32.basename(file)
    if (
      !name ||
      !/^[a-zA-Z0-9_.-]+$/.test(name) ||
      /^(config|known_hosts|authorized_keys)$|\.pub$/i.test(name)
    )
      return
    if (
      file !== '~/.ssh/' + name &&
      (mac
        ? file !== join(folder, name)
        : file.toLowerCase() !== join(folder, name).replaceAll('\\', '/').toLowerCase())
    )
      return
    if (
      !isIPv4(hostname) ||
      !/^[1-9]\d{0,4}$/.test(port) ||
      !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63}$/.test(user)
    )
      return
    const target = parseTarget(user + '@' + hostname + ':' + port + ' ' + name)
    if (target) result.push({ ...target, alias })
  }
  let global = true
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/(?:^|\s)#.*$/, '').trim()
    if (!line) continue
    const match = /^([a-zA-Z]+)(?:\s*=\s*|\s+)(.+)$/.exec(line)
    if (!match) return []
    const k = match[1].toLowerCase(),
      v = match[2]
    if (k === 'match' || k === 'include') return []
    if (k === 'host') {
      finish()
      alias = v
      global = !safeAlias.test(alias)
      const id = alias.toLowerCase()
      if (seen.has(id)) duplicates.add(id)
      seen.add(id)
      block = global ? null : Object.create(null)
      continue
    }
    if (
      ['serveraliveinterval', 'serveralivecountmax', 'identitiesonly', 'connecttimeout'].includes(k)
    )
      continue
    if (global) return []
    if (!block) continue
    if (!['hostname', 'user', 'port', 'identityfile'].includes(k) || Object.hasOwn(block, k))
      block = null
    else block[k] = v
  }
  finish()
  return result.filter((r) => !duplicates.has(r.alias.toLowerCase()))
}

async function checked(name, limit) {
  const file = join(folder, name)
  const meta = await lstat(file, { bigint: true })
  if (
    !meta.isFile() ||
    meta.isSymbolicLink() ||
    meta.nlink !== 1n ||
    meta.size > limit ||
    (mac
      ? (await realpath(file)) !== file || !file.startsWith('/')
      : (await realpath(file)).toLowerCase() !== file.toLowerCase() ||
        !/^[A-Za-z]:\\/.test(file)) ||
    /[%$\p{C}"]/u.test(file)
  )
    throw Error()
  return { file, stamp: [meta.dev, meta.ino, meta.size, meta.ctimeNs].join(':') }
}

async function readAliases() {
  const { file } = await checked('config', 524288)
  return configTargets(await readFile(file, 'utf8'))
}

async function binding(target) {
  const aliases = await readAliases()
  if (
    !aliases.some((row) =>
      ['alias', 'host', 'user', 'key', 'port'].every((k) => row[k] === target[k]),
    )
  )
    throw Error()
  const [key, known] = await Promise.all([
    checked(target.key, 65536),
    checked('known_hosts', 4194304),
  ])
  return key.stamp + '|' + known.stamp
}

// Build the peer index once, including duplicate addresses on offline nodes.
// Tailscale names are untrusted labels. They never become command arguments.
export function pickerRows(aliases, state, local) {
  const rows = [],
    peers = new Map()
  const source = state?.Self?.TailscaleIPs?.find((ip) => isTailAddress(ip) && local.has(ip))
  if (source && state.BackendState === 'Running' && state.Self.ID) {
    for (const peer of Object.values(state.Peer ?? {})) {
      for (const host of peer?.TailscaleIPs ?? []) {
        if (!isTailAddress(host) || local.has(host)) continue
        if (
          peers.has(host) ||
          !peer.ID ||
          peer.ID === state.Self.ID ||
          peer.Online !== true ||
          peer.InNetworkMap !== true
        ) {
          peers.set(host, null)
          continue
        }
        const name = safeAlias.test(String(peer.HostName ?? '')) ? peer.HostName : 'Tailscale'
        peers.set(host, { name, host, route: { host, source, self: state.Self.ID, peer: peer.ID } })
      }
    }
  }
  for (const target of aliases) {
    const { host } = target
    if (local.has(host)) continue
    const peer = peers.get(host)
    if (isTailAddress(host) && !peer) continue
    const name =
      peer && peer.name !== target.alias ? target.alias + ' / ' + peer.name : target.alias
    rows.push({ target, name, host, route: peer?.route })
  }
  for (const peer of peers.values()) if (peer) rows.push(peer)
  return rows.slice(0, 4096)
}

export function pickedTarget(rows, reply) {
  const [index, ...fields] = reply.split('\t')
  const row = /^(0|[1-9]\d{0,3})$/.test(index) && rows[Number(index)]
  if (!row) throw Error()
  if (row.target && !fields.length) return { target: row.target, route: row.route }
  if (row.target || fields.length !== 3) throw Error()
  const [user, port, key] = fields
  const target = parseTarget(user + '@' + row.host + ':' + port + ' ' + key)
  if (
    !target ||
    target.user !== user ||
    target.key !== key ||
    target.host !== row.host ||
    String(target.port) !== port
  )
    throw Error()
  return { target, route: row.route }
}

export async function hostChoices(state, local) {
  const aliases = await readAliases().catch(() => [])
  return pickerRows(aliases, state, local)
}

export async function pickHost(helper, opts, state, local) {
  const rows = await hostChoices(state, local)
  if (!rows.length)
    return {
      error:
        '没有可用目标。请检查 本机 的 Tailscale 在线设备或 ~/.ssh/config 里的独立 IPv4 配置。跳板、代理、复杂规则和外部密钥路径不在列表中。',
    }
  const data = rows.map(({ target: t, name, host }) =>
    [t ? label : 'VM', name, host, t?.user ?? '', t?.port ?? 22, t?.key ?? 'id_ed25519'].join('\t'),
  )
  const task = run(helper, ['--pick-ssh'], { ...opts, timeout: 180000, maxBuffer: 1024 })
  task.child.stdin.on('error', () => {})
  task.child.stdin.end(data.join('\n') + '\n')
  const { stdout } = await task
  const reply = stdout.replace(/\r?\n$/, '')
  if (reply === 'cancel') return null
  return resolveHost(rows, reply)
}

export async function resolveHost(rows, reply) {
  const selected = pickedTarget(rows, reply)
  if (selected.target.alias) {
    try {
      return { ...selected, stamp: await binding(selected.target) }
    } catch {
      return {
        error: '本机 身份不可用。请检查所选配置、密钥文件和 known_hosts，未切换到其他身份。',
      }
    }
  }
  return selected
}

// The only transport is the pinned local helper in the verified resources
// directory. Use the system client for authentication. Never load a private
// key into the adapter, inherit an agent, or run commands from ssh_config.
export function hostArgs(target, route, command, root, platform = 'win32') {
  const { user, host, port, key, alias } = target
  const { source, index } = route
  const parsed = parseTarget(user + '@' + host + ':' + port + ' ' + key)
  if (
    !parsed ||
    typeof alias !== 'string' ||
    !safeAlias.test(alias) ||
    !directCommand({ command }) ||
    !['user', 'host', 'port', 'key'].every((k) => parsed[k] === target[k]) ||
    !isIPv4(source) ||
    source === host ||
    !!route.tail !== isTailAddress(host) ||
    (route.tail ? !isTailAddress(source) : !Number.isSafeInteger(index) || index <= 0) ||
    (platform === 'darwin'
      ? !/^\/(?:[^/]+\/)*\.ssh$/.test(root) || root.includes('\\') || /(?:^|\/)\.{1,2}\//.test(root)
      : !/^[a-zA-Z]:[\\/]/.test(root)) ||
    /[%$\p{C}"]/u.test(root)
  )
    throw Error()
  const base = root.replaceAll('\\', '/')
  const bridge = route.tail ? '--ssh-tail' : '--ssh-link ' + index
  const fixed = [
    'BatchMode=yes',
    'IdentitiesOnly=yes',
    'IdentityAgent=none',
    'CertificateFile=none',
    'PreferredAuthentications=publickey',
    'StrictHostKeyChecking=yes',
    'GlobalKnownHostsFile=none',
    'UpdateHostKeys=no',
    'ForwardAgent=no',
    'ClearAllForwardings=yes',
    'PermitLocalCommand=no',
    'ControlMaster=no',
    'ConnectTimeout=15',
    'ConnectionAttempts=1',
    'UserKnownHostsFile="' + base + '/known_hosts"',
    'IdentityFile="' + base + '/' + key + '"',
    (platform === 'darwin' ? 'ProxyCommand=./kite-platform ' : 'ProxyCommand=.\\Cage.exe ') +
      bridge +
      ' ' +
      source +
      ' ' +
      host +
      ' ' +
      port,
  ]
  return [
    '-F',
    'none',
    '-T',
    '-n',
    '-x',
    ...fixed.flatMap((option) => ['-o', option]),
    '-p',
    String(port),
    '--',
    user + '@' + host,
    command,
  ]
}

export async function hostCommand({ target, stamp, command, route, opts, helper, checkRoute }) {
  const fail = (text) => ({ failed: true, text })
  const stale = () => fail('本机 授权或主机记录已变化。请在本机重新选择目标。未尝试其他密钥。')
  if (
    !stamp ||
    dirname(helper) !== opts.cwd ||
    helper !== join(opts.cwd, mac ? 'kite-platform' : 'Cage.exe')
  )
    return stale()
  try {
    if ((await binding(target)) !== stamp) return stale()
  } catch {
    return stale()
  }
  const exe = mac ? '/usr/bin/ssh' : join(opts.env.SystemRoot, 'System32', 'OpenSSH', 'ssh.exe')
  const args = hostArgs(target, route, command, folder, process.platform)
  await checkRoute()
  opts.signal.throwIfAborted()
  try {
    const { stdout } = await run(exe, args, { ...opts, timeout: 60000 })
    return { text: stdout || '命令成功，无标准输出。' }
  } catch (e) {
    if (e.code === 'ENOENT') return fail('本机 OpenSSH 客户端不可用。')
    if (e.code === 255)
      return fail(
        '本机 SSH 未正常完成。请在本机核对主机指纹、密钥权限和线路，确认远程状态后再操作。',
      )
    if (!Number.isInteger(e.code) || e.killed || opts.signal.aborted)
      return fail('本机 SSH 已中止。命令可能已运行，请先核对远程状态，不要重试。')
    return fail('远程退出码 ' + e.code + '\n' + e.stdout)
  }
}
