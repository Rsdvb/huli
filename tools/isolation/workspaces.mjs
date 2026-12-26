import { existsSync, realpathSync, readFileSync, statSync, lstatSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { homedir } from 'node:os'
import { createHash } from 'node:crypto'
const digest = (text) => createHash('sha256').update(text).digest('hex')
export class UserError extends Error {}
export function check(ok, message) {
  if (!ok) throw new UserError(message)
}

export function folder(cwd) {
  check(
    typeof cwd === 'string' && path.isAbsolute(cwd) && existsSync(cwd),
    '请选择本机上的项目文件夹',
  )
  const dir = realpathSync(cwd)
  const home = realpathSync(homedir())
  const rel = path.relative(dir, home)
  check(
    statSync(dir).isDirectory() &&
      dir !== path.parse(dir).root &&
      (path.isAbsolute(rel) || rel === '..' || rel.startsWith('..' + path.sep)) &&
      !dir.startsWith('\\\\'),
    '请选择具体项目，不能共享磁盘根目录、用户主目录或网络路径',
  )
  return dir
}

export function inside(parent, child) {
  const rel = path.relative(parent, child)
  return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep))
}

export function projectPath(request, profile, runtime) {
  const dir = folder(request)
  const root = path.dirname(path.dirname(path.dirname(profile)))
  const privatePaths = [
    runtime,
    root,
    root.replace(/-Isolation$/, ''),
    ...(process.platform === 'darwin' && process.env.KITE_ISOLATION_DATA
      ? [process.env.KITE_ISOLATION_DATA]
      : []),
    path.join(path.dirname(root), 'Huli'),
    import.meta.dirname,
    path.dirname(profile),
    path.join(homedir(), '.claude-cage'),
    path.join(homedir(), '.ssh'),
    path.join(homedir(), '.aws'),
    path.join(homedir(), '.gnupg'),
    path.join(homedir(), '.kite-workspaces'),
  ]
  check(
    !privatePaths.some((p) => inside(p, dir) || inside(dir, p)),
    '请勿共享凭据、隔离配置、纸鸢数据或它们的上级目录',
  )
  return dir
}

export function directoryID(dir) {
  const st = statSync(dir, { bigint: true })
  return digest([dir, st.dev, st.ino, st.birthtimeNs].join('\0'))
}

export function isCollection(dir, collection) {
  return !!(collection && inside(dir, collection)) || existsSync(path.join(dir, '整理清单.md'))
}

// The host grant stays bound to the original project. Never mount a collection
// in the guest. Keep the same private workspace across turns of that scope.
export function guestWorkspace(dir, scope, collection, home = homedir(), create = true) {
  if (!isCollection(dir, collection)) return dir
  check(/^[a-f0-9]{64}$/.test(scope), '授权范围无效')
  const base = path.join(realpathSync(home), '.kite-workspaces')
  const target = path.join(base, scope)
  check(!inside(dir, base) && !inside(base, dir), '无法为总目录分配独立工作区')
  for (const folder of [base, target]) {
    if (!lstatSync(folder, { throwIfNoEntry: false })) {
      if (!create) return
      mkdirSync(folder, { mode: 0o700 })
    }
    const stat = lstatSync(folder)
    check(
      stat.isDirectory() && !stat.isSymbolicLink() && realpathSync(folder) === folder,
      '独立工作目录已改变，请检查后重试。',
    )
  }
  return target
}

// Profile bindings and remembered directory approvals contain only opaque identifiers.
// A project can supply input, never its own authorization. Keep receipts
// outside the mount, scoped to the clone, account binding and directory ID.
export function accessScope(account, dir) {
  const clone = path.dirname(account.profile)
  return digest(
    JSON.stringify([
      account.value,
      directoryID(clone),
      digest(readFileSync(path.join(clone, 'account-space.json'))),
      directoryID(dir),
    ]),
  )
}

export function workspaceFor(dir, account, collection, create = true) {
  if (!isCollection(dir, collection)) return dir
  const scope = account.shared
    ? digest(account.value + '\0' + directoryID(dir))
    : accessScope(account, dir)
  return guestWorkspace(dir, scope, collection, undefined, create)
}
