// Local ACP bridge derived from Rsdvb/Cage-Direct 4e77977b, integrations/kite (MIT, see LICENSE).
import { execFile, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  createReadStream,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'
import {
  directHelp,
  isTailAddress,
  confirmDirect,
  authorizeSession,
  readAccess,
  runWindows,
  windowsTool,
  windowsInstruction,
  hostLabel,
  shellTool,
  pickDirect,
  directRequest,
  executeDirect,
  localInstruction,
  remoteInstruction,
  parseTarget,
  serverName,
  toolName,
} from './direct-ssh.mjs'
import { localEndpoint, surfaces } from './surfaces.mjs'
import { turnMeter } from './usage.mjs'

const ignore = () => {}
const nativeGrants =
  process.platform !== 'darwin' ||
  (process.env.KITE_ISOLATION_MAC === 'direct' &&
    !!process.env.KITE_ISOLATION_HELPER &&
    /^[0-9a-f]{64}$/.test(process.env.KITE_ISOLATION_HELPER_PIN ?? ''))
const digest = (text) => createHash('sha256').update(text).digest('hex')
const DEFAULT = 'cage-default'
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
class UserError extends Error {}
function check(ok, message) {
  if (!ok) throw new UserError(message)
}

function folder(cwd) {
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
      name: 'Claude · 纸鸢隔离 #' + a.number,
    }))
}

function inside(parent, child) {
  const rel = path.relative(parent, child)
  return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep))
}

function projectPath(request, profile, runtime, collection) {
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
  ]
  check(
    !privatePaths.some((p) => inside(p, dir) || inside(dir, p)),
    '请勿共享凭据、隔离配置、纸鸢数据或它们的上级目录',
  )
  if (collection)
    check(!inside(dir, collection), '请在纸鸢中打开一个具体子项目，不能共享整个项目总目录')
  check(
    !existsSync(path.join(dir, '整理清单.md')),
    '请在纸鸢中打开具体子项目，不能共享整个项目总目录',
  )
  return dir
}

function directoryID(dir) {
  const st = statSync(dir, { bigint: true })
  return digest([dir, st.dev, st.ino, st.birthtimeNs].join('\0'))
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
      ? '请先在新对话选择已授权的纸鸢隔离环境'
      : '请在设置的「隔离环境」中打开纸鸢虚拟机，登录 Claude Code。共用虚拟机还需点击「允许对话使用」。旧 Cage 账号请在原工作台使用。',
  )
  const chosen = roster.find((a) => a.value === choice)
  check(chosen, '原账号不可用，请在原纸鸢隔离环境中检查 Claude Code 登录和对话授权')
  check(
    roster.filter((a) => a.value === chosen.value).length === 1 &&
      (chosen.shared || roster.filter((a) => a.profile === chosen.profile).length === 1),
    '同一环境有多个账号，请先将账号分到独立环境',
  )
  return chosen
}

function callCage(cli, profile, action, payload, signal) {
  const args = ['agent', 'call', action, '--config', profile]
  if (payload) args.push('--input', '-')
  return new Promise((resolve, reject) => {
    const proc = execFile(
      cli,
      args,
      {
        env: childEnvironment(profile),
        cwd: path.dirname(cli),
        timeout: 12000,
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
        if (err || r?.status !== 'completed' || r.config_path !== profile || !r.data) {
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
    grants.length <= 1 && groups.length <= 1,
    '此环境已共享多个项目，请先在纸鸢的隔离工作台中收窄共享范围',
  )
  if (!grants.length) {
    check(!groups.length && !data.workspace, '隔离环境的共享记录不一致，请重新检查项目列表')
    return null
  }
  const root = grants[0]
  check(
    typeof root === 'string' &&
      path.isAbsolute(root) &&
      existsSync(root) &&
      realpathSync(root) === root &&
      (!data.workspace || data.workspace === root) &&
      (!groups.length ||
        (groups[0]?.workspace === root &&
          groups[0].folders?.length === 1 &&
          groups[0].folders[0] === root)),
    '共享目录包含关联文件夹、链接或状态不一致，请在纸鸢的隔离工作台中确认',
  )
  check(
    root === dir || (!inside(root, dir) && !inside(dir, root)),
    '此环境已共享上级或下级目录，请先在工作台解除重叠的共享',
  )
  return root
}

// Profile bindings and remembered directory approvals contain only opaque identifiers.
// A project can supply input, never its own authorization. Keep receipts
// outside the mount, scoped to the clone, account binding and directory ID.
function accessScope(account, dir) {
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

function destination(direct) {
  return direct
    ? digest(JSON.stringify([direct.target, direct.selectedRoute, direct.stamp]))
    : '0'.repeat(64)
}

function receiptFile(runtime, scope) {
  const root = path.join(runtime, 'access')
  if (existsSync(root))
    check(
      !lstatSync(root).isSymbolicLink() && realpathSync(root).toLowerCase() === root.toLowerCase(),
      '授权目录无效',
    )
  return path.join(root, scope)
}

function ticketAt(runtime, scope) {
  const file = receiptFile(runtime, scope)
  const stat = lstatSync(file, { throwIfNoEntry: false })
  if (!stat) return
  check(stat.isFile() && stat.size <= 8192, '本机授权无效，请发送 /access off 清除。')
  const token = readFileSync(file, 'ascii')
  check(/^[a-zA-Z0-9+/]{20,8000}={0,2}$/.test(token), '本机授权无效，请发送 /access off 清除。')
  return token
}

function saveTicket(runtime, scope, ticket) {
  const file = receiptFile(runtime, scope)
  if (!ticket) {
    if (lstatSync(file, { throwIfNoEntry: false })) unlinkSync(file)
    return
  }
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const tmp = file + '.' + randomUUID()
  writeFileSync(tmp, ticket, { flag: 'wx', mode: 0o600 })
  try {
    renameSync(tmp, file)
  } catch (e) {
    unlinkSync(tmp)
    throw e
  }
}

function grantTarget(s) {
  return s.direct && s.access.target === destination(s.direct) ? s.direct : null
}

function accessText(s) {
  const grant = s.access
  const labels = [
    grant?.vm && '虚拟机内工具',
    grant?.ssh && grant.ssh === s.direct && '当前 SSH 目标',
    grant?.windows && hostLabel + ' 本地命令',
    grant?.browser && '纸鸢本机浏览器',
    grant?.apps &&
      (grant.apps === '*'
        ? '所有可控软件'
        : '后台控制 ' + grant.apps.split(',').length + ' 个指定软件'),
  ].filter(Boolean)
  const savedSSH = grant?.ticket && grant.target !== '-' && (!grant.ssh || grant.ssh !== s.direct)
  const info = s.local
    ? '隔离浏览器可在当前对话的浏览器菜单中选择。'
    : '纸鸢工具未连接，桌面和浏览器工具不可用。'
  if (!labels.length && !savedSSH)
    return (
      (s.direct ? 'SSH 目标已选，每次需确认。' : '严格隔离。') +
      info +
      '发送 /access 打开本机授权窗口。'
    )
  const mode =
    grant.windows && grant.browser && grant.apps === '*'
      ? '完全开放'
      : !grant.windows && grant.apps && grant.apps !== '*'
        ? '智能融合'
        : '自定义权限'
  return (
    mode +
    ' · ' +
    (grant.ticket ? '此项目已记住授权。' : '仅本次会话授权。') +
    (labels.length ? '已授权 ' + labels.join('、') + '。' : '') +
    info +
    (grant.windows ? hostLabel + ' 命令可访问项目外的文件和凭据。' : '') +
    (savedSSH ? '已记住的 SSH 权限仅在选回原目标后生效。' : '') +
    '发送 /access off 撤销。'
  )
}

function pin(file, value) {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  try {
    writeFileSync(file, value, { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
    check(
      readFileSync(file, 'utf8') === value,
      '环境已绑定其他账号，请在纸鸢的隔离工作台中另建独立环境',
    )
  }
}

// These are Claude Code aliases, not a claim about an account's entitlements.
// Omit both CLI flags by default so existing Cage settings continue to apply.
const models = [
  { value: 'default', name: '跟随环境', description: '使用当前环境的 Claude Code 配置' },
  { value: 'opus', name: 'Claude Opus' },
  { value: 'sonnet', name: 'Claude Sonnet' },
  { value: 'haiku', name: 'Claude Haiku' },
  { value: 'fable', name: 'Claude Fable', description: '需要当前账号及 Claude Code 版本支持' },
]
const efforts = [
  { value: 'auto', name: '自动' },
  { value: 'low', name: '低' },
  { value: 'medium', name: '中' },
  { value: 'high', name: '高' },
  { value: 'xhigh', name: '特高' },
  { value: 'max', name: '最高' },
]
function validateSelection(model, effort) {
  check(
    models.some((m) => m.value === model),
    '不支持这个模型，请从模型列表中选择',
  )
  check(
    efforts.some((e) => e.value === effort),
    '请从思考强度列表中选择',
  )
}

function options(session, roster) {
  const choices = [
    { value: DEFAULT, name: roster.length ? '请选择隔离环境' : '暂无可用的 Claude Code 账号' },
    ...roster.map(({ value, name }) => ({ value, name })),
  ]
  if (!choices.some((c) => c.value === session.choice)) {
    // Keep an existing chat pinned. A draft must explicitly choose again
    // when a VM is removed or the account behind its name changes.
    if (session.used) choices.push({ value: session.choice, name: '原账号需重新授权' })
    else configure(session, roster, { configId: 'cage-environment', value: DEFAULT })
  }
  return {
    configOptions: [
      {
        id: 'model',
        category: 'model',
        name: '模型',
        type: 'select',
        currentValue: session.model,
        options: models,
      },
      {
        id: 'effort',
        category: 'thought_level',
        name: '思考强度',
        type: 'select',
        currentValue: session.effort,
        options: efforts,
        description: '可用强度由当前模型、账号和 Claude Code 版本决定',
      },
      {
        id: 'cage-environment',
        category: 'model_config',
        name: '纸鸢隔离环境',
        type: 'select',
        currentValue: session.choice,
        options: session.used ? choices.filter((c) => c.value === session.choice) : choices,
      },
    ],
  }
}

function configure(s, roster, { configId, value }) {
  if (configId === 'model') {
    // A pre-0.3 client may still have the old default environment cached as a model.
    if (value === DEFAULT) return
    validateSelection(value, s.effort)
    s.model = value
  } else if (configId === 'effort') {
    validateSelection(s.model, value)
    s.effort = value
  } else {
    check(configId === 'cage-environment', '未知会话选项')
    check(
      value === DEFAULT || roster.some((a) => a.value === value),
      '账号不可用，请在纸鸢的隔离工作台中重新授权',
    )
    check(!s.used || s.choice === value, '切换账号请新建会话')
    if (s.choice !== value) {
      delete s.direct
      delete s.access
    }
    s.hint = roster.find((a) => a.value === value)?.profile
    s.choice = value
  }
}

// Only built-in guest tools. New tool types, questions, plan transitions
// and all host capabilities have separate authorization paths.
const guestTools = new Set([
  'Bash',
  'Read',
  'Write',
  'Edit',
  'MultiEdit',
  'Glob',
  'Grep',
  'NotebookEdit',
  'WebSearch',
  'WebFetch',
  'Task',
  'Agent',
  'TaskOutput',
  'TaskStop',
  'TodoWrite',
  'Skill',
  'ToolSearch',
  'NotebookRead',
  'LSP',
])
const localCommands = [
  {
    name: 'access',
    description: '切换严格隔离、智能融合、完全开放，管理桌面、浏览器和 SSH 权限',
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
  {
    name: 'model',
    description: '查看或切换 Claude 模型（本地）',
    input: { hint: models.map((m) => m.value).join(' | ') },
  },
  {
    name: 'effort',
    description: '查看或切换思考强度（本地）',
    input: { hint: efforts.map((e) => e.value).join(' | ') },
  },
]

function localChoice(s, text) {
  const remote = /^\/direct-ssh(?:\s+([\s\S]*))?$/i.exec(text.trim())
  if (remote) {
    const input = remote[1]?.trim()
    if (!input)
      return (
        (s.direct
          ? '当前目标为 ' +
            s.direct.address +
            (s.direct.target.alias ? ' · 本机密钥。' : ' · 虚拟机密钥。')
          : '当前未启用 SSH 直连。') +
        '\n\n' +
        directHelp
      )
    delete s.direct
    if (input.toLowerCase() === 'off') return '已关闭本次会话的 SSH 直连。'
    const target = parseTarget(input)
    if (!target)
      return (
        '目标无效。请输入公网、同网段局域网或 Tailscale 的 IPv4 地址。已关闭直连。\n\n' + directHelp
      )
    check(s.choice !== DEFAULT, '请先选择纸鸢隔离环境')
    const address = target.user + '@' + target.host + ':' + target.port
    s.direct = { target, address, choice: s.choice, identity: directoryID(folder(s.dir)) }
    return (
      '已选择 ' +
      address +
      (isTailAddress(target.host)
        ? '。仅在 Tailscale 检测为点对点时连接，期间检测到中继会断开。'
        : '。使用物理网卡。') +
      '密钥来自虚拟机 ~/.ssh/' +
      target.key +
      '，默认逐条确认，已授权目标可免确认。标准输出会发送给 Claude。会话恢复后需重新选择。发送 /direct-ssh off 关闭。'
    )
  }
  const command = /^\/(model|effort)(?:\s+([\s\S]*))?$/i.exec(text.trim())
  if (!command) return null
  const id = command[1].toLowerCase()
  const value = command[2]?.trim().toLowerCase()
  const list = id === 'model' ? models : efforts
  const label = id === 'model' ? '模型' : '思考强度'
  const known = list.find((item) => item.value === value)
  if (known) configure(s, [], { configId: id, value })
  const selected = list.find((item) => item.value === s[id])
  if (known) return '已选择' + label + '「' + selected.name + '」，下一条消息生效。'
  const hint = list.map((item) => '/' + id + ' ' + item.value + '  ·  ' + item.name).join('\n')
  return (
    (value ? '没有这个选项。' : '') + '当前' + label + '为「' + selected.name + '」。\n\n' + hint
  )
}

function restoreRecord(s, file) {
  const raw = readFileSync(file, 'utf8')
  // 0.2 stored only the account tag. Keep those sessions resumable.
  if (raw.startsWith('{')) {
    const saved = JSON.parse(raw)
    validateSelection(saved.model, saved.effort)
    s.choice = saved.choice
    s.model = saved.model
    s.effort = saved.effort
    s.metering = saved.metering
  } else s.choice = raw
  check(
    typeof s.choice === 'string' && (s.choice === DEFAULT || /^cage-[0-9a-f]{24}$/.test(s.choice)),
    '账号记录无效',
  )
  s.used = true
}

function childEnvironment(profile) {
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

// Materialize only bytes already granted by the attachment store. The
// adapter never opens a URI or mounts an attachment's containing directory.
const receiveFiles = String.raw`
import base64, json, os, pathlib, sys
folder=pathlib.Path('/tmp')/sys.argv[1]
folder.mkdir(mode=0o700)
for part in json.load(sys.stdin):
    name=part['name']
    if not name or pathlib.Path(name).name!=name or name in ('.','..'):
        raise ValueError()
    with (folder/name).open('xb') as stream:
        stream.write(base64.b64decode(part['data'],validate=True))
print("saved",flush=True)
`

export async function guestFiles(content, cli, env, signal) {
  const parts = []
  const folder = 'kite-' + randomUUID()
  const prepared = content.map((b) => {
    if (b.type !== 'file') return b
    const name = String(parts.length + 1) + '-' + b.name
    parts.push({ name, data: b.data })
    return { type: 'text', text: '[User attachment in this VM: /tmp/' + folder + '/' + name + ']' }
  })
  if (!parts.length) return content
  signal.throwIfAborted()
  await new Promise((resolve, reject) => {
    const child = execFile(
      cli,
      [
        'run',
        '--workdir',
        '/',
        '/usr/bin/env',
        '-i',
        'PATH=/usr/bin:/bin',
        '/usr/bin/python3',
        '-I',
        '-c',
        receiveFiles,
        folder,
      ],
      {
        cwd: path.dirname(cli),
        env,
        signal,
        windowsHide: true,
        timeout: 60000,
        maxBuffer: 16384,
        shell: false,
      },
      (error, output) => {
        if (error || output.trim() !== 'saved')
          reject(new UserError('未能将所选附件复制到虚拟机，请检查虚拟机和剩余空间。'))
        else resolve()
      },
    )
    child.stdin.on('error', ignore)
    child.stdin.end(JSON.stringify(parts))
  })
  return prepared
}

export function promptContent(blocks) {
  check(Array.isArray(blocks) && blocks.length, '请输入消息')
  let bytes = 0,
    count = 0
  let files = 0
  const result = blocks.map((b) => {
    if (b?.type === 'resource_link')
      throw new UserError('无法把宿主机路径交给虚拟机。请粘贴文件本身，文件夹请压缩后再发。')
    if (b?.type === 'resource') {
      const r = b.resource
      if (typeof r?.text === 'string') {
        bytes += Buffer.byteLength(r.text)
        check(bytes <= 15728640, '附件过大，请分批发送。')
        return { type: 'text', text: '[User attachment]\n' + r.text }
      }
      check(
        typeof r?.blob === 'string' &&
          typeof r.uri === 'string' &&
          r.uri.startsWith('kite-file:///') &&
          r.blob.length <= 20971520 &&
          ++files <= 20,
        '请重新选择文件，每次最多 20 个。',
      )
      const data = Buffer.from(r.blob, 'base64')
      bytes += data.length
      check(
        data.toString('base64') === r.blob && bytes <= 15728640,
        '文件内容无效或超过 15 MiB，请分批发送。',
      )
      let label
      try {
        label = decodeURIComponent(r.uri.slice('kite-file:///'.length))
      } catch {
        throw new UserError('附件名称无效，请重新选择。')
      }
      const name =
        Array.from(label.replace(/[^\p{L}\p{N}_.-]/gu, '_'))
          .slice(-55)
          .join('') || 'file'
      return { type: 'file', name, data: r.blob }
    }
    if (b?.type === 'text' && typeof b.text === 'string') return { type: 'text', text: b.text }
    check(
      b?.type === 'image' &&
        typeof b.data === 'string' &&
        b.data.length > 0 &&
        ['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(b.mimeType),
      '仅支持文字和 PNG、JPEG、GIF、WebP 图片。',
    )
    check(++count <= 10 && b.data.length <= 6990508, '每条消息最多 10 张图片，每张不超过 5 MiB。')
    const image = Buffer.from(b.data, 'base64')
    bytes += image.length
    check(
      image.length <= 5242880 && bytes <= 15728640,
      '每张图片不能超过 5 MiB，每条消息图片合计不超过 15 MiB。',
    )
    const header = image.subarray(0, 12).toString('hex')
    const valid =
      b.mimeType === 'image/png'
        ? header.startsWith('89504e470d0a1a0a')
        : b.mimeType === 'image/jpeg'
          ? header.startsWith('ffd8ff')
          : b.mimeType === 'image/gif'
            ? /^47494638(37|39)61/.test(header)
            : /^52494646[0-9a-f]{8}57454250$/.test(header)
    check(valid && image.toString('base64') === b.data, '图片数据无效或格式不符，请重新选择。')
    return { type: 'image', source: { type: 'base64', media_type: b.mimeType, data: b.data } }
  })
  check(count || files || result.some((b) => b.text?.trim()), '请输入消息')
  return result
}

export class Bridge {
  sessions = new Map()
  pending = new Map()
  busy = new Set()
  constructor({
    cli,
    profile,
    send,
    runtime = import.meta.dirname,
    start = spawn,
    call = callCage,
    pick = pickDirect,
    hostAvailable = nativeGrants,
    authorize = authorizeSession,
    unseal = readAccess,
    windowsRun = runWindows,
    confirm = confirmDirect,
    connect = executeDirect,
    collection,
  }) {
    check(path.isAbsolute(cli) && path.isAbsolute(profile), '请重新检查纸鸢隔离引擎')
    Object.assign(this, {
      cli,
      profile,
      send,
      runtime,
      start,
      call,
      collection,
      hostAvailable,
      authorize,
      unseal,
      windowsRun,
      pick,
      confirm,
      connect,
    })
  }

  emit(message) {
    this.send({ jsonrpc: '2.0', ...message })
  }
  update(s, update) {
    this.emit({ method: 'session/update', params: { sessionId: s.id, update } })
  }
  text(s, text) {
    if (typeof text === 'string' && text)
      this.update(s, {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text },
      })
  }

  async receive(msg) {
    if (!msg || msg.jsonrpc !== '2.0') return
    if (!msg.method) {
      const outcome = msg.result?.outcome
      this.pending
        .get(msg.id)
        ?.finish(!msg.error && outcome?.outcome === 'selected' && outcome.optionId === 'allow')
      return
    }
    try {
      const result = await this.request(msg.method, msg.params || {})
      if (msg.id != null) this.emit({ id: msg.id, result })
      if (msg.method === 'session/new' || msg.method === 'session/resume') {
        const current = this.sessions.get(result.sessionId ?? msg.params.sessionId)
        if (current)
          this.update(current, {
            sessionUpdate: 'available_commands_update',
            availableCommands: !this.hostAvailable
              ? localCommands.filter(({ name }) => name === 'model' || name === 'effort')
              : localCommands,
          })
      }
    } catch (error) {
      if (msg.id != null)
        this.emit({
          id: msg.id,
          error: {
            code: error.code === -32601 ? -32601 : -32602,
            message:
              error instanceof UserError
                ? error.message
                : '本机隔离操作失败，请检查程序、配置和文件夹权限',
          },
        })
    }
  }

  async request(method, p) {
    if (method === 'initialize')
      return {
        protocolVersion: 1,
        agentInfo: { name: 'cage-direct', title: 'Claude · 纸鸢隔离', version: '0.3.1' },
        agentCapabilities: {
          promptCapabilities: { image: true, embeddedContext: true },
          sessionCapabilities: { resume: {}, close: {} },
        },
        authMethods: [],
      }
    if (method === 'session/new' || method === 'session/resume') {
      const resume = method === 'session/resume'
      const id = resume ? p.sessionId : randomUUID()
      check(
        typeof id === 'string' && uuid.test(id) && !this.sessions.get(id)?.turn,
        '会话编号无效或正在使用',
      )
      check(typeof p.cwd === 'string' && path.isAbsolute(p.cwd), '请选择本机项目目录')
      const s = { id, dir: p.cwd, choice: DEFAULT, model: 'default', effort: 'auto', used: false }
      if (resume) {
        s.dir = folder(p.cwd)
        const file = this.record(s)
        check(existsSync(file), '此目录或隔离环境没有该会话，请新建会话')
        restoreRecord(s, file)
      }
      s.local = localEndpoint(p.mcpServers)
      const config = options(s, choices(this.profile))
      if (resume) this.dropIdle(this.sessions.get(id))
      this.sessions.set(id, s)
      return resume ? config : { sessionId: id, ...config }
    }
    if (
      !['session/cancel', 'session/close', 'session/prompt', 'session/set_config_option'].includes(
        method,
      )
    ) {
      throw Object.assign(new UserError('此接口未启用'), { code: -32601 })
    }
    const s = this.sessions.get(p.sessionId)
    check(s, '找不到此会话')
    if (method === 'session/cancel' || method === 'session/close') {
      this.cancel(s)
      if (method === 'session/close') this.sessions.delete(s.id)
      return {}
    }
    check(!s.turn, '正在处理上一条消息')
    if (method === 'session/set_config_option') {
      const roster = choices(this.profile)
      if (s.model !== p.value && s.effort !== p.value && s.choice !== p.value) this.dropIdle(s)
      configure(s, roster, p)
      return options(s, roster)
    }
    check(!s.turn, '请等待本轮结束再发送新消息')
    try {
      return await this.prompt(s, p.prompt)
    } catch (error) {
      this.dropIdle(s)
      throw error
    }
  }

  // No projects, transcripts or account identifiers are written to this index.
  record(s) {
    const scope = digest(this.profile + '\0' + s.dir)
    return path.join(this.runtime, 'sessions', scope, s.id)
  }
  remember(s) {
    const file = this.record(s)
    const data = JSON.stringify({
      choice: s.choice,
      model: s.model,
      effort: s.effort,
      metering: s.metering,
    })
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
    if (s.used) {
      const previous = {}
      restoreRecord(previous, file)
      check(previous.choice === s.choice, '原账号已更改，无法更新会话')
      const tmp = file + '.' + randomUUID()
      writeFileSync(tmp, data, { flag: 'wx', mode: 0o600 })
      renameSync(tmp, file)
    } else writeFileSync(file, data, { flag: 'wx', mode: 0o600 })
    s.used = true
  }

  ask(s, toolCall, id = randomUUID()) {
    if (!s.turn || s.turn.cancelled) return Promise.resolve(false)
    return new Promise((resolve) => {
      const timer = setTimeout(() => finish(false), 5 * 60_000)
      const finish = (allow) => {
        clearTimeout(timer)
        this.pending.delete(id)
        resolve(allow)
      }
      this.pending.set(id, { s, finish })
      this.emit({
        id,
        method: 'session/request_permission',
        params: {
          sessionId: s.id,
          toolCall,
          options: [
            { optionId: 'deny', kind: 'reject_once', name: '拒绝' },
            { optionId: 'allow', kind: 'allow_once', name: '允许' },
          ],
        },
      })
    })
  }
  clear(s) {
    for (const p of this.pending.values()) if (p.s === s) p.finish(false)
  }
  cancel(s) {
    this.dropIdle(s)
    if (s.turn) {
      s.turn.cancelled = true
      s.turn.abort.abort()
      this.clear(s)
      s.turn.stop?.()
    }
  }
  close() {
    for (const s of this.sessions.values()) this.cancel(s)
  }

  async chooseHost(s) {
    delete s.direct
    const account = selectAccount(this.profile, s.choice, s.hint)
    check(!account.shared, '宿主机连接只适用于已授权的独立隔离环境。')
    const identity = directoryID(folder(s.dir))
    const turn = (s.turn = { cancelled: false, abort: new AbortController() })
    try {
      const choice = await this.pick({
        helper: process.env.KITE_ISOLATION_HELPER,
        pin: process.env.KITE_ISOLATION_HELPER_PIN,
        signal: turn.abort.signal,
      })
      if (turn.cancelled) return { stopReason: 'cancelled' }
      if (!choice || choice.error)
        this.text(s, choice?.error || '已取消选择，本次会话未启用 SSH 直连。')
      else {
        const current = selectAccount(this.profile, s.choice, account.profile)
        check(
          !current.shared &&
            current.profile === account.profile &&
            current.value === account.value &&
            directoryID(folder(s.dir)) === identity,
          '环境或项目已更改，请重新选择。',
        )
        const { target, route, stamp } = choice
        const address = target.user + '@' + target.host + ':' + target.port
        s.direct = { target, selectedRoute: route, stamp, address, choice: s.choice, identity }
        this.text(
          s,
          '已选择 ' +
            address +
            ' · ' +
            (target.alias ? '本机密钥' : '虚拟机密钥') +
            '。' +
            (route ? '仅在 Tailscale 检测为点对点时连接。' : '使用物理网卡。') +
            '默认逐条确认，已授权目标可免确认。标准输出会发送给 Claude。发送 /host-ssh off 关闭。',
        )
      }
      return { stopReason: 'end_turn' }
    } catch (error) {
      if (turn.cancelled) return { stopReason: 'cancelled' }
      if (error instanceof UserError) throw error
      throw new UserError('未能完成宿主机选择，请在本机检查窗口及 SSH 配置。已关闭直连。')
    } finally {
      s.turn = null
    }
  }

  async refreshAccess(s, account, dir, signal) {
    if (!this.hostAvailable) {
      check(!s.access && !s.direct, '此 Mac 环境只支持虚拟机内的操作。')
      return
    }
    if (account.shared) {
      check(!s.access, '共用环境不支持额外授权。')
      return
    }
    const scope = accessScope(account, dir)
    const ticket = ticketAt(this.runtime, scope)
    if (s.access?.scope !== scope || s.access?.ticket !== ticket) delete s.access
    if (!ticket) return
    if (!s.access) {
      try {
        const grant = await this.unseal({
          helper: process.env.KITE_ISOLATION_HELPER,
          pin: process.env.KITE_ISOLATION_HELPER_PIN,
          scope,
          ticket,
          signal,
        })
        signal.throwIfAborted()
        check(
          scope === accessScope(account, dir) && ticket === ticketAt(this.runtime, scope),
          '授权已更改，请重试。',
        )
        s.access = { ...grant, scope, ssh: null }
      } catch {
        throw new UserError('无法验证本机保存的授权，请发送 /access off 清除后重新授权。')
      }
      s.access.ssh = grantTarget(s)
      return true
    }
    s.access.ssh = grantTarget(s)
  }

  async chooseAccess(s, option) {
    const account = selectAccount(this.profile, s.choice, s.hint)
    check(!account.shared, '仅能在独立账号的虚拟机中授权。')
    const project = projectPath(s.dir, account.profile, this.runtime, this.collection)
    const scope = accessScope(account, project)
    if (option === 'off') {
      delete s.access
      delete s.direct
      saveTicket(this.runtime, scope)
      this.text(
        s,
        '已清除此项目和账号的永久授权，撤销本次会话额外权限并关闭直连。已执行的操作和后台任务不会撤回。',
      )
      return { stopReason: 'end_turn' }
    }
    const identity = directoryID(project)
    const direct = s.direct
    if (direct)
      check(direct.choice === s.choice && direct.identity === identity, '请重新选择 SSH 目标。')
    const turn = (s.turn = { cancelled: false, abort: new AbortController() })
    try {
      await this.refreshAccess(s, account, project, turn.abort.signal)
      if (turn.cancelled) return { stopReason: 'cancelled' }
      if (option === 'status') {
        this.text(s, accessText(s))
        return { stopReason: 'end_turn' }
      }
      const prev = s.access
      const grant = await this.authorize({
        helper: process.env.KITE_ISOLATION_HELPER,
        pin: process.env.KITE_ISOLATION_HELPER_PIN,
        signal: turn.abort.signal,
        account: account.name + ' · ' + s.id.slice(0, 8),
        project,
        scope,
        target: destination(direct),
        previous:
          (prev?.vm ? 1 : 0) |
          (prev?.ssh && prev.ssh === direct ? 2 : 0) |
          (prev?.windows ? 4 : 0) |
          (prev?.browser ? 8 : 0) |
          (prev?.apps ? 16 : 0) |
          (prev?.ticket ? 32 : 0),
        apps: prev?.apps ?? '-',
        connected: !!s.local,
        remote: direct
          ? direct.address + (direct.target.alias ? ' · 本机密钥' : ' · 虚拟机密钥')
          : '',
      })
      if (turn.cancelled) return { stopReason: 'cancelled' }
      const current = selectAccount(this.profile, s.choice, account.profile)
      check(
        !current.shared &&
          current.value === account.value &&
          accessScope(current, folder(s.dir)) === scope &&
          ticketAt(this.runtime, scope) === prev?.ticket &&
          s.direct === direct,
        '环境、目标或项目授权已更改，请重新确认。',
      )
      if (grant.strict) {
        saveTicket(this.runtime, scope)
        delete s.access
        delete s.direct
        this.text(s, accessText(s))
      } else if (
        grant.vm ||
        grant.windows ||
        grant.apps ||
        grant.browser ||
        (direct && grant.ssh)
      ) {
        saveTicket(this.runtime, scope, grant.ticket)
        s.access = {
          scope,
          ticket: grant.ticket,
          target: grant.ssh ? destination(direct) : '-',
          vm: grant.vm === true,
          windows: grant.windows === true,
          apps: grant.apps,
          browser: grant.browser === true,
          ssh: grant.ssh === true ? direct : null,
        }
        this.text(s, accessText(s))
      } else this.text(s, '已取消，原设置未变。' + accessText(s))
      return { stopReason: 'end_turn' }
    } catch (error) {
      if (turn.cancelled) return { stopReason: 'cancelled' }
      if (error instanceof UserError) throw error
      throw new UserError('未能完成本机授权，请发送 /access status 检查权限。')
    } finally {
      s.turn = null
    }
  }

  async prompt(s, blocks) {
    const content = promptContent(blocks)
    const text = content.length === 1 && blocks[0].type === 'text' ? content[0].text.trim() : ''
    const access = /^\/access(?:\s+(status|off))?$/i.exec(text)
    if (/^\/(access|host-ssh|direct-ssh|model|effort)(?:\s|$)/i.test(text)) this.dropIdle(s)
    if (!this.hostAvailable && /^\/(access|host-ssh|direct-ssh)(?:\s|$)/i.test(text))
      throw new UserError(
        'Mac 隔离对话仅使用虚拟机内的工具。需要 SSH 时，请在隔离终端中使用虚拟机自己的密钥。',
      )
    if (access) return this.chooseAccess(s, access[1]?.toLowerCase())
    if (/^\/host-ssh$/i.test(text)) return this.chooseHost(s)
    const local =
      content.length === 1
        ? localChoice(s, /^\/host-ssh\s+off$/i.test(text) ? '/direct-ssh off' : text)
        : null
    if (local !== null) {
      this.update(s, {
        sessionUpdate: 'config_option_update',
        ...options(s, choices(this.profile)),
      })
      this.text(s, local)
      return { stopReason: 'end_turn' }
    }
    check(
      !content.some(
        (b) =>
          b.type === 'text' &&
          /^\/(model|effort|direct-ssh|host-ssh|access)(?:\s|$)/i.test(b.text.trim()),
      ),
      '请单独发送本地命令',
    )
    check(existsSync(this.cli), '纸鸢隔离引擎不可用')
    const account = selectAccount(this.profile, s.choice, s.hint)
    const { value, selector, profile, name, shared } = account
    const original = s.dir
    const canonical = () => projectPath(original, profile, this.runtime, this.collection)
    const dir = canonical()
    const identity = directoryID(dir)
    const direct = s.direct
    let extra
    if (direct)
      check(
        !shared && direct.choice === value && direct.identity === identity,
        'SSH 直连需要独立环境和原项目。请发送 /direct-ssh off 关闭或重新选择。',
      )
    const owner = path.join(this.runtime, 'bindings', digest(profile))
    const receipt = (target) =>
      path.join(this.runtime, 'approved', digest(value + '\0' + directoryID(target)))
    const trusted = (target) => {
      const file = receipt(target)
      return existsSync(file) && readFileSync(file, 'utf8') === 'confirmed'
    }
    const verify = () => {
      check(canonical() === dir && directoryID(dir) === identity, '项目位置已改变，请重新确认')
      if (extra)
        check(
          !shared &&
            extra.scope === accessScope(account, dir) &&
            extra.ticket === ticketAt(this.runtime, extra.scope),
          '授权已更改，请检查 /access status。',
        )
      check(
        selectAccount(this.profile, s.choice, profile).value === value,
        '账号已变化，请重新选择',
      )
      check(
        !existsSync(owner) || (!shared && readFileSync(owner, 'utf8') === value),
        '该环境已绑定另一个账号，请使用独立环境',
      )
    }
    verify()
    check(!this.busy.has(profile), '此环境正在处理请求，请稍后重试')
    this.busy.add(profile)
    const turn = (s.turn = { cancelled: false, abort: new AbortController() })
    const call = (action, data) => this.call(this.cli, profile, action, data, turn.abort.signal)
    if (this.idle?.session !== s) this.dropIdle()
    const status = async () => {
      const data = await call('status')
      const current = validateStatus(data, dir)
      turn.until = Date.parse(data.safety.gate.until)
      return current
    }
    try {
      const restored = await this.refreshAccess(s, account, dir, turn.abort.signal)
      if (turn.cancelled) return { stopReason: 'cancelled' }
      extra = s.access
      verify()
      if (restored) this.text(s, accessText(s) + '\n\n')
      const current = await status()
      if (turn.cancelled) return { stopReason: 'cancelled' }
      if (current !== dir || !trusted(dir)) this.dropIdle(s)
      const switching = current && current !== dir
      if (switching) {
        check(
          trusted(current),
          '当前环境另有共享项目，请先在纸鸢的隔离工作台中解除原共享，或选择独立环境',
        )
      }
      if (current !== dir || !trusted(dir)) {
        const title =
          (switching ? '解除空闲项目 ' + current + ' 的共享，改为' : '') +
          (shared ? '共用虚拟机里的其他账号也能访问此项目。' : '') +
          '允许 ' +
          name +
          ' 持续读写 ' +
          dir +
          '？包括隐藏文件与 .git。相同项目会记住授权。'
        const ok = await this.ask(s, {
          toolCallId: randomUUID(),
          kind: 'other',
          status: 'pending',
          title,
          rawInput: {
            directory: dir,
            account: name,
            access: '持续读写，含隐藏文件和 .git',
            ...(switching ? { disconnect: current } : {}),
          },
        })
        if (!ok || turn.cancelled) return { stopReason: 'cancelled' }
        check((await status()) === current, '共享状态已变化，请重新确认')
        verify()
        if (turn.cancelled) return { stopReason: 'cancelled' }
        if (switching) {
          check(trusted(current), '原共享发生变化，已停止切换')
          await call('project.remove', { workspace: current })
          check((await status()) === null, '原项目仍处于共享状态，已停止切换')
        }
      }
      if (turn.cancelled) return { stopReason: 'cancelled' }
      verify()
      if (!shared) pin(owner, value)
      s.dir = dir
      s.choice = value
      s.hint = profile
      const args = [
        'account',
        'run',
        selector,
        '--',
        '-p',
        '--input-format',
        'stream-json',
        '--output-format',
        'stream-json',
        '--verbose',
        '--include-partial-messages',
        '--permission-prompt-tool',
        'stdio',
        '--permission-mode',
        'default',
        '--strict-mcp-config',
        '--setting-sources',
        'user',
      ]
      validateSelection(s.model, s.effort)
      if (s.model !== 'default') args.push('--model', s.model)
      if (s.effort !== 'auto') args.push('--effort', s.effort)
      args.push(s.used ? '--resume' : '--session-id', s.id)
      if (!shared)
        turn.surfaces = surfaces(
          s.local,
          path.basename(path.dirname(profile)),
          extra,
          turn.abort.signal,
        )
      args.push(
        '--append-system-prompt',
        localInstruction +
          (direct ? ' ' + remoteInstruction : '') +
          (extra?.windows ? ' ' + windowsInstruction : '') +
          (turn.surfaces?.instruction ?? ''),
      )
      if (!shared && !direct && !extra?.windows && !extra?.browser && !extra?.apps)
        turn.signature = JSON.stringify([identity, value, s.model, s.effort, !!extra?.vm])
      turn.extra = extra
      if (direct || extra || turn.surfaces) {
        if (direct) args.push('--disallowedTools', 'Bash(ssh:*)', 'Bash(scp:*)', 'Bash(sftp:*)')
        turn.direct = direct
        turn.validate = async () => {
          const data = await call('status')
          check(validateStatus(data, dir) === dir, '共享目录已变化')
          verify()
          check(
            !turn.cancelled && s.turn === turn && s.direct === direct && s.access === extra,
            '授权已过期',
          )
          return Date.parse(data.safety.gate.until)
        }
      }
      if (content.some((b) => b.type === 'file')) {
        check(!shared, '文件副本仅支持独立环境，避免其他共用账号访问。')
        this.dropIdle(s)
      }
      const prepared = await guestFiles(
        content,
        this.cli,
        childEnvironment(profile),
        turn.abort.signal,
      )
      if (turn.cancelled) return { stopReason: 'cancelled' }
      verify()
      const result = await this.run(s, turn, args, prepared, profile, name)
      if (result.stopReason === 'end_turn' && directoryID(dir) === identity)
        pin(receipt(dir), 'confirmed')
      return result
    } catch (error) {
      if (turn.cancelled) return { stopReason: 'cancelled' }
      throw error
    } finally {
      this.busy.delete(profile)
      this.clear(s)
      s.turn = null
    }
  }

  // Retain at most one quiet chat. There are no permission callbacks while
  // idle. A background request, output, error, elapsed grant or close takes
  // the process out of service without resending any user message.
  dropIdle(s) {
    if (!s || this.idle?.session === s) this.idle?.stop()
  }
  park(s, turn, proc, lines) {
    this.dropIdle()
    const idle = {
      session: s,
      signature: turn.signature,
      proc,
      lines,
      until: Math.min(Date.now() + 45000, turn.until),
    }
    const timer = setTimeout(() => idle.stop(), Math.max(0, idle.until - Date.now()))
    timer.unref()
    const closed = () => idle.detach()
    idle.detach = () => {
      clearTimeout(timer)
      if (this.idle === idle) delete this.idle
      proc.off('close', closed)
      proc.off('error', idle.stop)
      proc.stdin.off('error', idle.stop)
      lines.off('error', idle.stop)
      lines.off('line', idle.stop)
    }
    idle.stop = () => {
      if (this.idle !== idle) return
      idle.detach()
      proc.on('error', ignore)
      proc.stdin.on('error', ignore)
      lines.on('error', ignore)
      proc.stdin.destroy()
      if (proc.exitCode == null && !proc.killed) proc.kill()
    }
    this.idle = idle
    proc.once('close', closed)
    proc.on('error', idle.stop)
    proc.stdin.on('error', idle.stop)
    lines.on('error', idle.stop)
    lines.on('line', idle.stop)
  }

  run(s, turn, args, content, profile, displayName = '') {
    return new Promise((resolve, reject) => {
      const meter = turnMeter(s, (update) => this.update(s, update), displayName)
      const idle = this.idle
      const reuse =
        idle?.session === s &&
        !!turn.signature &&
        idle.signature === turn.signature &&
        idle.until > Date.now() &&
        idle.proc.stdin.writable &&
        idle.proc.exitCode === null &&
        !idle.proc.killed
      if (reuse) idle.detach()
      else this.dropIdle()
      const proc = reuse
        ? idle.proc
        : this.start(this.cli, args, {
            cwd: s.dir,
            windowsHide: true,
            shell: false,
            env: childEnvironment(profile),
            stdio: ['pipe', 'pipe', 'pipe'],
          })
      let failure,
        result,
        partial = '',
        emitted = false,
        ended = false,
        timer
      const direct = turn.direct
      const windows = turn.extra?.windows === true
      const surface = turn.surfaces
      const services = !!direct || windows || !!surface
      const init = services ? randomUUID() : null
      let ready = !services || reuse
      let active
      const directCalls = new Set()
      const calls = new Set()
      const remoteCalls = new Set()
      const control = new Map()
      const stop = (turn.stop = () => {
        active?.abort()
        proc.stdin.destroy()
        if (!proc.killed) proc.kill()
      })
      const fail = (reason) => {
        failure ??= new UserError(reason)
        stop()
      }
      const reset = () => {
        clearTimeout(timer)
        timer = setTimeout(
          () => fail('隔离引擎长时间没有响应，请检查环境和网络'),
          ready ? 15 * 60_000 : 15000,
        )
      }
      const write = (data) => {
        if (!ended && !turn.cancelled && proc.stdin.writable)
          proc.stdin.write(JSON.stringify(data) + '\n')
      }
      const tool = (id, title) => {
        if (calls.has(id)) return
        calls.add(id)
        const localWindows = windows && title === windowsTool
        if ((direct && title === toolName) || localWindows) remoteCalls.add(id)
        this.update(s, {
          sessionUpdate: 'tool_call',
          toolCallId: id,
          kind: 'other',
          title: localWindows
            ? hostLabel + ' 本机命令'
            : remoteCalls.has(id)
              ? turn.extra?.ssh === direct
                ? 'SSH 直连 · 会话授权'
                : 'SSH 直连 · 等待本机确认'
              : (surface?.label(title) ?? title),
          status: 'in_progress',
        })
      }
      const finishTool = (id, failed) => {
        remoteCalls.delete(id)
        if (calls.delete(id))
          this.update(s, {
            sessionUpdate: 'tool_call_update',
            toolCallId: id,
            status: failed ? 'failed' : 'completed',
          })
      }
      const handleDirect = async (key, rpc) => {
        const localWindows = windows && rpc?.params?.name === shellTool
        const isSurface =
          surface && rpc?.method === 'tools/call' && ![shellTool, 'exec'].includes(rpc.params?.name)
        const abort = new AbortController()
        let poll,
          expiry,
          revoked = false
        const cancel = { finish: () => abort.abort() }
        const context = {
          target: direct?.target,
          stamp: direct?.stamp,
          selectedRoute: direct?.selectedRoute,
          cli: this.cli,
          guestEnv: childEnvironment(profile),
          signal: abort.signal,
          helper: process.env.KITE_ISOLATION_HELPER,
          pin: process.env.KITE_ISOLATION_HELPER_PIN,
        }
        control.set(key, cancel)
        const available = () =>
          !ended &&
          !result &&
          !failure &&
          !turn.cancelled &&
          !abort.signal.aborted &&
          control.has(key)
        const approve = async (command) => {
          if (!ready || !available() || active || directCalls.has(key) || directCalls.size >= 64)
            return false
          directCalls.add(key)
          active = abort
          if (isSurface) return true // monitor validates before dispatch and during the action
          await turn.validate()
          if (!available()) return false
          if (localWindows || (direct && turn.extra?.ssh === direct)) return true
          const approved = await this.confirm({ ...context, command })
          if (!approved && available() && remoteCalls.size === 1)
            this.update(s, {
              sessionUpdate: 'tool_call_update',
              toolCallId: [...remoteCalls][0],
              title: 'SSH 直连 · 未授权',
              status: 'failed',
            })
          return approved
        }
        const revoke = () => {
          revoked = true
          abort.abort()
        }
        const monitor = async () => {
          const until = await turn.validate()
          if (!available() || until <= Date.now()) throw Error()
          clearTimeout(expiry)
          expiry = setTimeout(revoke, Math.min(60000, until - Date.now()))
          poll = setTimeout(() => {
            void monitor().catch(revoke)
          }, 3000)
        }
        const execute = async (command) => {
          if (!available()) throw Error()
          const id = remoteCalls.size === 1 ? [...remoteCalls][0] : null
          const update = (title) => {
            if (id && remoteCalls.has(id) && available())
              this.update(s, {
                sessionUpdate: 'tool_call_update',
                toolCallId: id,
                title,
                status: 'in_progress',
              })
          }
          if (localWindows) {
            update(hostLabel + ' 本机执行 · ' + command)
            const output = await this.windowsRun({
              command,
              dir: s.dir,
              signal: abort.signal,
              validate: monitor,
            })
            if (!available()) throw Error()
            await turn.validate()
            return output
          }
          const route = isTailAddress(direct.target.host) ? 'Tailscale 点对点' : '物理网卡'
          update(
            'SSH 直连 · 核对' +
              (direct.target.alias ? hostLabel + ' 宿主机' : '虚拟机') +
              '身份与' +
              route,
          )
          const start = Date.now()
          const output = await this.connect({
            ...context,
            command,
            validate: monitor,
            revalidate: turn.validate,
          })
          if (!available()) throw Error()
          await turn.validate()
          const elapsed = Math.max(0, Date.now() - start) / 1000
          update(
            output.failed
              ? 'SSH 直连 · 命令未成功'
              : 'SSH 直连 · ' + route + ' · 总耗时 ' + elapsed.toFixed(1) + ' 秒',
          )
          return output
        }
        try {
          const response = isSurface
            ? await surface.call(rpc, approve, monitor, abort.signal)
            : await directRequest(rpc, approve, execute, { ssh: !!direct, windows })
          if (surface && rpc?.method === 'tools/list' && response.result?.tools)
            response.result.tools.push(...(await surface.list()))
          if (revoked && control.has(key))
            return fail('隔离授权或网络状态已变化，已停止工具调用。请核对任务状态。')
          if (available())
            write({
              type: 'control_response',
              response: {
                request_id: key,
                subtype: 'success',
                response: { mcp_response: response },
              },
            })
        } finally {
          clearTimeout(poll)
          clearTimeout(expiry)
          abort.abort()
          if (active === abort) active = undefined
          if (control.get(key) === cancel) control.delete(key)
        }
      }
      const respond = async (msg) => {
        const r = msg.request,
          key = msg.request_id
        if (typeof key !== 'string' || control.has(key)) return fail('隔离引擎权限请求格式错误')
        if (services && r?.subtype === 'mcp_message' && r.server_name === serverName)
          return handleDirect(key, r.message)
        if (
          r?.subtype !== 'can_use_tool' ||
          typeof r.tool_name !== 'string' ||
          !r.input ||
          typeof r.input !== 'object' ||
          Array.isArray(r.input)
        ) {
          write({
            type: 'control_response',
            response: { request_id: key, subtype: 'error', error: 'Unsupported control request' },
          })
          return
        }
        // This only dispatches to our SDK server. Authorization always happens
        // inside tools/call, even if Claude skips can_use_tool entirely.
        if (
          (direct && r.tool_name === toolName) ||
          (windows && r.tool_name === windowsTool) ||
          surface?.label(r.tool_name)
        ) {
          write({
            type: 'control_response',
            response: {
              request_id: key,
              subtype: 'success',
              response: { behavior: 'allow', updatedInput: r.input },
            },
          })
          return
        }
        const id = typeof r.tool_use_id === 'string' ? r.tool_use_id : key
        tool(id, r.tool_name)
        if (turn.extra?.vm && guestTools.has(r.tool_name)) {
          await turn.validate()
          if (ended || turn.cancelled || result) return
          write({
            type: 'control_response',
            response: {
              request_id: key,
              subtype: 'success',
              response: { behavior: 'allow', updatedInput: r.input },
            },
          })
          return
        }
        const approval = randomUUID()
        const permission = this.ask(
          s,
          {
            toolCallId: id,
            title: r.tool_name,
            status: 'pending',
            kind: 'other',
            rawInput: r.input,
            content: [
              {
                type: 'content',
                content: {
                  type: 'text',
                  text: JSON.stringify(r.input, null, 2),
                },
              },
            ],
          },
          approval,
        )
        control.set(key, this.pending.get(approval))
        const allow = await permission
        if (!control.delete(key) || ended || turn.cancelled || result) return
        if (!allow) finishTool(id, true)
        write({
          type: 'control_response',
          response: {
            request_id: key,
            subtype: 'success',
            response: allow
              ? { behavior: 'allow', updatedInput: r.input }
              : { behavior: 'deny', message: 'Permission declined in Kite' },
          },
        })
      }
      const handle = (msg) => {
        if (
          services &&
          !ready &&
          msg.type === 'control_response' &&
          msg.response?.request_id === init
        ) {
          if (msg.response.subtype !== 'success')
            return fail('当前 Claude 版本无法启用隔离工具，请检查虚拟机里的 Claude 版本。')
          ready = true
          reset()
          sendPrompt()
          return
        }
        if (msg.type === 'control_request')
          return void respond(msg).catch(() => fail('权限确认失败'))
        if (msg.type === 'control_cancel_request') {
          control.get(msg.request_id)?.finish(false)
          control.delete(msg.request_id)
        }
        meter.observe(msg)
        if (msg.type === 'stream_event') {
          const e = msg.event
          if (e?.type === 'message_start') partial = ''
          if (
            e?.type === 'content_block_delta' &&
            e.delta?.type === 'text_delta' &&
            typeof e.delta.text === 'string'
          ) {
            partial += e.delta.text
            this.text(s, e.delta.text)
            emitted = true
          }
        }
        if (msg.type === 'assistant' || msg.type === 'user') {
          let full = ''
          for (const block of msg.message?.content ?? []) {
            if (block.type === 'text' && msg.type === 'assistant') full += block.text
            if (block.type === 'tool_use' && typeof block.id === 'string')
              tool(block.id, block.name)
            if (block.type === 'tool_result') finishTool(block.tool_use_id, block.is_error)
          }
          if (full) {
            if (full.startsWith(partial)) this.text(s, full.slice(partial.length))
            partial = ''
            emitted = true
          }
        }
        if (msg.type === 'result') {
          active?.abort()
          result = msg
          if (
            turn.signature &&
            !failure &&
            !turn.cancelled &&
            !control.size &&
            !calls.size &&
            msg.session_id === s.id &&
            msg.subtype === 'success' &&
            !msg.is_error &&
            turn.until > Date.now() &&
            proc.exitCode === null &&
            proc.stdin.writable &&
            !proc.killed
          ) {
            settle(0, true)
            return
          }
          proc.stdin.end()
          clearTimeout(timer)
          timer = setTimeout(stop, 5000)
        }
      }
      reset()
      const lines = reuse
        ? idle.lines
        : createInterface({ input: proc.stdout, crlfDelay: Infinity })
      const startup = () => fail('无法启动隔离引擎，请检查安装包和执行权限')
      const inputError = () => {
        if (!result && !turn.cancelled) fail('隔离引擎输入管道已断开')
      }
      const outputError = () => fail('隔离引擎输出管道已断开')
      const lineHandler = (line) => {
        if (turn.cancelled || result || failure || ended || !line.trim()) return
        reset()
        try {
          handle(JSON.parse(line))
        } catch {
          fail('隔离引擎返回了无法解析的数据，请检查 CLI 版本')
        }
      }
      const closed = (code) => settle(code, false)
      const settle = (code, keep) => {
        if (ended) return
        active?.abort()
        ended = true
        clearTimeout(timer)
        this.clear(s)
        for (const id of calls) finishTool(id, true)
        if (keep) {
          proc.off('close', closed)
          proc.off('error', startup)
          proc.stdin.off('error', inputError)
          lines.off('error', outputError)
          lines.off('line', lineHandler)
          this.park(s, turn, proc, lines)
        }
        if (turn.cancelled) return resolve({ stopReason: 'cancelled' })
        if (failure) return reject(failure)
        if (!result || result.is_error || result.subtype !== 'success' || (code && code !== 0)) {
          return reject(new UserError('隔离引擎未完成本轮，请检查工作台解锁、账号授权和网络状态'))
        }
        if (result.session_id && result.session_id !== s.id)
          return reject(new UserError('隔离引擎会话编号不一致'))
        const reply = meter.finish(result)
        try {
          this.remember(s)
        } catch {
          return reject(new UserError('无法保存会话索引，请检查本地目录权限'))
        }
        if (!emitted) this.text(s, result.result)
        resolve(reply)
      }
      proc.once('error', startup)
      proc.stdin.on('error', inputError)
      proc.stderr.resume()
      lines.on('error', outputError)
      lines.on('line', lineHandler)
      proc.once('close', closed)
      const sendPrompt = () =>
        write({
          type: 'user',
          session_id: '',
          parent_tool_use_id: null,
          message: { role: 'user', content },
        })
      if (services && !reuse) {
        clearTimeout(timer)
        timer = setTimeout(() => fail('隔离工具启动超时，请检查 Claude 版本'), 15000)
        write({
          type: 'control_request',
          request_id: init,
          request: { subtype: 'initialize', hooks: {}, sdkMcpServers: [serverName] },
        })
      } else sendPrompt()
    })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const cli = process.env.KITE_ISOLATION_ENGINE
  const root = process.env.KITE_ISOLATION_ROOT
  if (
    !cli ||
    !root ||
    !path.isAbsolute(cli) ||
    !path.isAbsolute(root) ||
    (!root.endsWith('-Isolation') &&
      !(process.platform === 'darwin' && root === path.join(homedir(), '.kite-vm')))
  )
    throw Error('Missing Kite isolation runtime')
  // The chat adapter can launch before Settings has loaded the VM manager.
  const image = lstatSync(cli)
  if (!image.isFile() || image.isSymbolicLink()) throw Error('Invalid Kite isolation engine')
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(cli)) hash.update(chunk)
  const pin = process.env.KITE_ISOLATION_PIN
  const staged = /^engine-[a-zA-Z0-9]{6}\/kite-isolation\/cage\.exe$/.test(
    path.relative(root, cli).split(path.sep).join('/'),
  )
  const mac = process.platform === 'darwin'
  if (
    mac &&
    (!path.isAbsolute(process.env.KITE_ISOLATION_DATA ?? '') ||
      !cli.endsWith('.app/Contents/Resources/cage') ||
      realpathSync(cli) !== cli ||
      !['direct', 'standard'].includes(process.env.KITE_ISOLATION_MAC))
  )
    throw Error('Invalid Mac Cage runtime')
  if ((mac || staged) && !/^[a-f0-9]{64}$/.test(pin ?? '')) throw Error('Missing Kite engine pin')
  const expected =
    mac || staged ? pin : '49615282d1c766838b3757c73eb6e923d5999caf35cfa6af4512b2dc18394c07'
  if (hash.digest('hex') !== expected) throw Error('Unexpected Kite isolation engine')
  const profile = path.join(root, 'config.json')
  const runtime = path.join(root, 'acp')
  const bridge = new Bridge({
    cli,
    profile,
    runtime,
    send: (msg) => process.stdout.write(JSON.stringify(msg) + '\n'),
  })
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity })
  input.on('line', (line) => {
    try {
      void bridge.receive(JSON.parse(line))
    } catch {
      bridge.emit({ id: null, error: { code: -32700, message: 'JSON 格式无效' } })
    }
  })
  input.on('close', () => bridge.close())
  process.stdout.on('error', () => {
    bridge.close()
    input.close()
  })
  process.on('SIGTERM', () => {
    bridge.close()
    input.close()
  })
}
