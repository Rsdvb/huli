// The accounts a chat may run with: those of the VMs this computer made and the owner allowed.
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { check, UserError } from './workspaces.mjs'

export const digest = (text) => createHash('sha256').update(text).digest('hex')
export const DEFAULT = 'cage-default'

function accounts(profile) {
  const file = path.join(path.dirname(profile), 'claude-accounts.json')
  if (!existsSync(file)) return []
  let data
  try {
    data = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    throw new UserError('无法读取 隔离账号列表，请检查工作台')
  }
  check(Array.isArray(data.accounts) || data.accounts == null, '隔离账号列表格式无效')
  return (data.accounts ?? [])
    .filter(
      (a) =>
        a?.status === 'ready' &&
        !a.code_unlinked &&
        /^[a-f0-9]{24}$/.test(a.id) &&
        Number.isSafeInteger(a.number) &&
        a.number > 0,
    )
    .map((a) => ({
      selector: a.id,
      number: a.number,
      value: 'cage-' + digest(profile + '\0' + a.id).slice(0, 24),
      name: '纸鸢虚拟机 #' + a.number,
    }))
}

// Only native, local Cage clone metadata. Do not accept profile paths from messages.
// A selection hint is only an index into a fresh directory listing. Re-read
// every binding, account and consent file of that clone on each check.
export function choices(profile, hint = '') {
  const all = []
  const root = path.dirname(profile)
  if (
    !existsSync(root) ||
    lstatSync(root).isSymbolicLink() ||
    realpathSync(root).toLowerCase() !== root.toLowerCase()
  )
    return all
  const base = path.join(path.dirname(profile), 'clones')
  if (!existsSync(base) || lstatSync(base).isSymbolicLink()) return all
  for (const child of readdirSync(base, { withFileTypes: true })) {
    if (!child.isDirectory() || !/^[0-9a-f]{10}$/.test(child.name)) continue
    if (hint && path.join(base, child.name, 'config.json') !== hint) continue
    const dir = path.join(base, child.name),
      config = path.join(dir, 'config.json')
    try {
      const meta = path.join(dir, 'clone.json')
      const binding = path.join(dir, 'account-space.json')
      if (
        [dir, meta, config, path.join(dir, 'claude-accounts.json')].some((f) =>
          lstatSync(f).isSymbolicLink(),
        )
      )
        continue
      const desc = JSON.parse(readFileSync(meta, 'utf8'))
      const shared = !Object.hasOwn(desc, 'single_account')
      if (shared) {
        if (
          lstatSync(binding, { throwIfNoEntry: false }) ||
          existsSync(path.join(root, 'acp', 'bindings', digest(config)))
        )
          continue
      } else {
        if (process.platform === 'darwin' && process.env.KITE_ISOLATION_MAC === 'standard') continue
        if (desc.single_account !== true || lstatSync(binding).isSymbolicLink()) continue
        const bound = JSON.parse(readFileSync(binding, 'utf8'))
        if (bound.version !== 1 || !/^[a-f0-9]{64}$/.test(bound.subject)) continue
      }
      if (digest(desc.name.toLowerCase().normalize('NFC')).slice(0, 10) !== child.name) continue
      if (
        desc.id !== child.name ||
        typeof desc.name !== 'string' ||
        !/^[A-Za-z0-9\u3400-\u9fff][A-Za-z0-9\u3400-\u9fff _.-]{0,31}$/.test(desc.name)
      )
        continue
      const roster = accounts(config)
      if (!shared) {
        if (roster.length === 1) all.push({ ...roster[0], profile: config, name: desc.name })
        continue
      }
      const stat = lstatSync(dir, { bigint: true })
      if (
        new Set(roster.map((item) => item.number)).size !== roster.length ||
        new Set(roster.map((item) => item.selector)).size !== roster.length
      )
        continue
      for (const account of roster) {
        const token = digest(
          [
            child.name,
            String(stat.dev),
            String(stat.ino),
            account.selector,
            String(account.number),
          ].join(':'),
        )
        const file = path.join(dir, 'kite-chat-' + token + '.allow')
        const receipt = lstatSync(file, { throwIfNoEntry: false })
        if (
          !receipt?.isFile() ||
          receipt.isSymbolicLink() ||
          receipt.size > 128 ||
          readFileSync(file, 'utf8') !== token
        )
          continue
        all.push({
          ...account,
          profile: config,
          shared: true,
          value: 'cage-' + digest('shared:' + token).slice(0, 24),
          name: desc.name + ' · 共用虚拟机 #' + account.number,
        })
      }
    } catch {
      /* Incomplete or not initialized. Never fall back to a different profile. */
    }
  }
  return all
}

export function selectAccount(profile, choice, hint = '') {
  const roster = choices(profile, hint)
  check(
    choice !== DEFAULT,
    roster.length
      ? '请先在输入框的选项里选择已授权的隔离环境，再重新发送'
      : '请在设置的「隔离环境」中打开目标虚拟机并登录账号。共用虚拟机还需点击「允许对话使用」。旧账号请在原工作台使用。',
  )
  const chosen = roster.find((a) => a.value === choice)
  check(chosen, '原账号不可用，请在原虚拟机中检查账号登录和对话授权')
  check(
    roster.filter((a) => a.value === chosen.value).length === 1 &&
      (chosen.shared || roster.filter((a) => a.profile === chosen.profile).length === 1),
    '同一环境有多个账号，请先将账号分到独立环境',
  )
  return chosen
}
