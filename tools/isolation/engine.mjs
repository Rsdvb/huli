// Calls to the VM engine on this computer, and what its status has to say before a chat uses it.
import { execFile } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { check, inside, UserError } from './workspaces.mjs'

// What Kite's own local chats call themselves, until the host says otherwise.
export const defaultClient = 'kettu'

// The label for Claude Code in the VM. The engine applies the same limits.
export function clientLabel(value) {
  return typeof value === 'string' &&
    value.trim() === value &&
    value.length > 0 &&
    value.length <= 1024 &&
    ![...value].some((c) => /\p{Cc}/u.test(c))
    ? value
    : defaultClient
}

// Only a command that starts Claude Code takes a client label. An engine that
// does not know the variable ignores it, and Claude Code keeps its own label.
export function childEnvironment(profile, client) {
  // Pass only what the host CLI needs. Never forward the current agent's API
  // credentials, proxy overrides, command startup hooks or project settings.
  const keys = new Set(
    'systemroot windir comspec pathext path programfiles programfiles(x86) programdata appdata localappdata temp tmp tmpdir userprofile homedrive homepath home username user lang lc_all term'.split(
      ' ',
    ),
  )
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => keys.has(key.toLowerCase())),
  )
  return { ...env, CLAUDE_CAGE_CONFIG: profile, ...(client && { CAGE_CLIENT_LABEL: client }) }
}

// What every chat starts Claude Code with. The caller adds its own choices.
export function chatArguments(selector, permissionMode) {
  return [
    ...['account', 'run', selector, '--', '-p'],
    ...['--input-format', 'stream-json'],
    ...['--output-format', 'stream-json'],
    '--verbose',
    '--include-partial-messages',
    ...['--permission-prompt-tool', 'stdio'],
    ...['--permission-mode', permissionMode],
    '--strict-mcp-config',
    ...['--setting-sources', 'user'],
  ]
}

export function callCage(cli, profile, action, payload, signal) {
  const args =
    action === 'service.start'
      ? ['agent', 'service.start', '--config', profile]
      : ['agent', 'call', action, '--config', profile]
  if (payload) args.push('--input', '-')
  return new Promise((resolve, reject) => {
    const proc = execFile(
      cli,
      args,
      {
        env: childEnvironment(profile),
        cwd: path.dirname(cli),
        timeout: action === 'service.start' ? 18000 : 12000,
        maxBuffer: 4 * 1024 * 1024,
        shell: false,
        windowsHide: true,
        signal,
      },
      (err, stdout) => {
        let r
        try {
          r = JSON.parse(stdout)
        } catch {
          /* Never echo CLI output. */
        }
        const accepted = action === 'environment.start' && r?.status === 'accepted'
        if (
          err ||
          (!accepted && r?.status !== 'completed') ||
          r.config_path !== profile ||
          (!accepted && !r.data)
        ) {
          // The VM runs on, started by the engine Kite used before its last start. The CLI answers
          // for its own version alone, and starting the VM again would fail the same way.
          if (r?.error?.code === 'controller_mismatch') {
            reject(
              Object.assign(
                new UserError(
                  '虚拟机还在用更新前的隔离引擎运行，纸鸢已换成新引擎，连不上它。请到「设置 › 隔离环境」停止它（里面正在运行的任务会结束），再发一次消息，就会用新引擎启动',
                ),
                { otherEngine: true },
              ),
            )
            return
          }
          const status = action === 'status'
          const error = new UserError(
            status
              ? '无法确认 隔离环境状态，请打开并解锁目标环境，再检查出口'
              : '原项目仍在使用或无法解除共享，请先结束其会话和编辑器',
          )
          // No answer says nothing about the VM, unlike one that says no.
          reject(status ? unsure(error) : error)
        } else resolve(r.data)
      },
    )
    proc.stdin.on('error', () => {})
    proc.stdin.end(payload ? JSON.stringify(payload) : undefined)
  })
}

// The engine's own start: its service, the account when "Remember me" is on in
// that VM's workbench, then the VM. It opens no window, joins a start already
// under way, does nothing for a VM that is ready, and leaves an account the
// user locked. Resolves to whether all of that worked.
export function startCage(cli, profile) {
  return new Promise((resolve) => {
    const proc = execFile(
      cli,
      ['start'],
      {
        env: childEnvironment(profile),
        cwd: path.dirname(cli),
        timeout: 240000,
        shell: false,
        windowsHide: true,
      },
      // Never echo CLI output.
      (error) => resolve(!error),
    )
    proc.stdin?.on('error', () => {})
    proc.stdin?.end()
  })
}

/** An error that says nothing final about the VM, so asking again soon may well help. */
const unsure = (error) => Object.assign(error, { unsure: true })

/** Asks again while the VM gives no final answer. `over` says once nobody needs one. */
export async function patiently(ask, over = () => false, { limit = 45_000, pause = 1500 } = {}) {
  const end = Date.now() + limit
  for (;;) {
    try {
      return await ask()
    } catch (error) {
      if (!error?.unsure || over() || Date.now() >= end) throw error
      await new Promise((r) => setTimeout(r, pause))
    }
  }
}

/**
 * Whether the engine is at something a chat has to wait for. It downloads the subscriptions of its
 * proxy by itself, every 15 minutes while that fails. This changes neither the VM nor its way out,
 * and `validateStatus` checks the network all the same.
 */
export const occupied = (job) => !!job?.running && job.kind !== 'proxy-update'

/** The folders the VM has, once its state allows a chat in `dir`. */
export function validateStatus(data, dir) {
  check(
    data?.ready === true && data.vm_running === true && !data.account_locked && !occupied(data.job),
    '请在 隔离工作台启动并解锁当前虚拟机，等待环境就绪',
  )
  const gate = data.safety?.gate
  if (
    data.network_open !== true ||
    data.network_paused ||
    data.network_error ||
    gate?.mode !== 'open' ||
    gate.policy_verified !== true ||
    gate.fault ||
    !(Date.parse(gate.until) > Date.now())
  ) {
    const error = new UserError('隔离出口尚未通过校验，已暂停发送。请检查代理和工作台网络状态')
    // The engine closes the way out while the proxy is lost and opens it again by itself. Nobody
    // but the user pauses it, and a fault needs the user too.
    throw data.network_paused || gate?.fault ? error : unsure(error)
  }
  check(
    Object.hasOwn(data, 'projects') &&
      (data.projects === null || Array.isArray(data.projects)) &&
      (data.project_groups == null || Array.isArray(data.project_groups)) &&
      !data.project_error &&
      !data.project_errors?.length,
    '无法确认当前共享目录，请检查 隔离工作台',
  )
  const grants = data.projects ?? []
  const groups = data.project_groups ?? []
  check(
    (!data.workspace || grants.includes(data.workspace)) &&
      groups.every((group) => grants.includes(group?.workspace)),
    '隔离环境的共享记录不一致，请重新检查项目列表',
  )
  for (const root of grants) {
    check(
      typeof root === 'string' &&
        path.isAbsolute(root) &&
        existsSync(root) &&
        realpathSync(root) === root &&
        groups
          .filter((group) => group.workspace === root)
          .every((group) => group.folders?.length === 1 && group.folders[0] === root),
      '共享目录包含关联文件夹、链接或状态不一致，请在纸鸢的隔离工作台中确认',
    )
    check(
      root === dir || (!inside(root, dir) && !inside(dir, root)),
      '此环境已共享上级或下级目录，请先在工作台解除重叠的共享',
    )
  }
  return grants
}
