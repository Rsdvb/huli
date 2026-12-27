// Calls to the VM engine on this computer, and what its status has to say before a chat uses it.
import { execFile } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { check, inside, UserError } from './workspaces.mjs'

export function childEnvironment(profile) {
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
  return { ...env, CLAUDE_CAGE_CONFIG: profile }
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
          reject(
            new UserError(
              action === 'status'
                ? '无法确认 隔离环境状态，请打开并解锁目标环境，再检查出口'
                : '原项目仍在使用或无法解除共享，请先结束其会话和编辑器',
            ),
          )
        } else resolve(r.data)
      },
    )
    proc.stdin.on('error', () => {})
    proc.stdin.end(payload ? JSON.stringify(payload) : undefined)
  })
}

/** The folders the VM has, once its state allows a chat in `dir`. */
export function validateStatus(data, dir) {
  check(
    data?.ready === true && data.vm_running === true && !data.account_locked && !data.job?.running,
    '请在 隔离工作台启动并解锁当前虚拟机，等待环境就绪',
  )
  const gate = data.safety?.gate
  check(
    data.network_open === true &&
      !data.network_paused &&
      !data.network_error &&
      gate?.mode === 'open' &&
      gate.policy_verified === true &&
      !gate.fault &&
      Date.parse(gate.until) > Date.now(),
    '隔离出口尚未通过校验，已暂停发送。请检查代理和工作台网络状态',
  )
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
