import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, realpath, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

const aliases = {
  default: '跟随环境',
  opus: 'Claude Opus',
  sonnet: 'Claude Sonnet',
  haiku: 'Claude Haiku',
  fable: 'Claude Fable',
}
const levels = { auto: '自动', low: '低', medium: '中', high: '高', xhigh: '特高', max: '最高' }
const presets = (items) =>
  Object.entries(items).map(([value, name]) => ({ value, name: name + '（预设）' }))
const fallbackModels = presets(aliases)
const fallbackEfforts = presets(levels)
export function validModel(id) {
  return (
    typeof id === 'string' &&
    id.length <= 96 &&
    /^(?:default|(?:opus|sonnet|haiku|fable|claude-[a-z0-9]+(?:[.-][a-z0-9]+)*)(?:\[1m\])?)$/.test(
      id,
    )
  )
}

export const validEffort = (id) => typeof id === 'string' && Object.hasOwn(levels, id)

// Treat the guest as untrusted. Copy only bounded model identifiers, plain labels
// and effort levels understood by this CLI, never descriptions or arbitrary fields.
export function catalogOf(rows) {
  if (!Array.isArray(rows) || rows.length > 256) return
  const models = []
  const byModel = new Map()
  for (const row of rows) {
    const value = row?.value
    if (!validModel(value) || byModel.has(value)) continue
    const display = row.displayName
    const name =
      typeof display === 'string' &&
      /^[\p{L}\p{N} ._()+[\]-]{1,64}$/u.test(display) &&
      display.trim()
    const resolved =
      validModel(row.resolvedModel) && row.resolvedModel.startsWith('claude-')
        ? row.resolvedModel
        : ''
    models.push({
      value,
      name: value === 'default' ? '跟随环境' + (resolved ? ' · ' + resolved : '') : name || value,
    })
    const supported =
      row.supportsEffort !== false && Array.isArray(row.supportedEffortLevels)
        ? row.supportedEffortLevels
        : []
    byModel.set(
      value,
      Object.entries(levels)
        .filter(([k]) => k === 'auto' || supported.includes(k))
        .map(([value, name]) => ({ value, name })),
    )
  }
  if (!models.length) return
  // Omit --model for the default, including on clients that omit it from the list.
  if (!byModel.has('default')) {
    models.unshift({ value: 'default', name: '跟随环境' })
    byModel.set('default', [{ value: 'auto', name: '自动' }])
  }
  return { models, byModel }
}

export function modelOptions(s) {
  if (s.catalog) return s.catalog.models
  if (s.model && validModel(s.model) && !Object.hasOwn(aliases, s.model))
    return [...fallbackModels, { value: s.model, name: s.model + '（上次选择，未核实）' }]
  return fallbackModels
}

export const effortOptions = (s) => s.catalog?.byModel.get(s.model) ?? fallbackEfforts

export function applyCatalog(s, rows) {
  s.catalog = catalogOf(rows)
  if (!s.catalog) return
  if (!s.catalog.byModel.has(s.model)) {
    if (s.used) {
      // Preserve a pinned transcript if the agent dropped its model.
      s.catalog.models.push({ value: s.model, name: s.model + '（当前环境未返回）' })
      s.catalog.byModel.set(s.model, [{ value: 'auto', name: '自动' }])
    } else s.model = 'default'
  }
  if (!effortOptions(s).some((e) => e.value === s.effort)) s.effort = 'auto'
}

function initialize(cli, selector, cwd, env) {
  const request_id = randomUUID()
  const init = {
    type: 'control_request',
    request_id,
    request: { subtype: 'initialize', hooks: {}, sdkMcpServers: [] },
  }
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
    '--no-session-persistence',
    '--strict-mcp-config',
    '--setting-sources',
    'user',
    '--permission-prompt-tool',
    'stdio',
  ]
  return new Promise((resolve, reject) => {
    const child = execFile(
      cli,
      args,
      { cwd, env, windowsHide: true, timeout: 12000, maxBuffer: 1024 * 1024 },
      (err, stdout) => {
        if (!err)
          for (const line of stdout.split('\n')) {
            try {
              const msg = JSON.parse(line)
              const r = msg?.response
              if (
                msg?.type === 'control_response' &&
                r?.request_id === request_id &&
                r.subtype === 'success'
              )
                return resolve(r.response?.models)
            } catch {
              /* Ignore non-protocol output. */
            }
          }
        reject(new Error('Claude Code 初始化失败'))
      },
    )
    child.stdin.on('error', () => {})
    child.stdin.end(JSON.stringify(init) + '\n')
  })
}

// "account run" shares cwd. Never grant a draft's directory to discover models.
// Reuse only this account's already confirmed, currently shared project. With
// no existing share, give the CLI a new empty directory and revoke only that one.
export async function readModels(
  { profile, selector },
  { cli, env, status, call, approved, current },
) {
  const before = await call('status')
  const root = status(before, path.join(tmpdir(), 'kite-model-' + randomUUID()))
  if (!current() || (root && !approved(root))) return
  const cwd = root ?? (await realpath(await mkdtemp(path.join(tmpdir(), 'kite-model-'))))
  try {
    if (!current()) return
    const rows = await initialize(cli, selector, cwd, env(profile))
    if (status(await call('status'), cwd) === cwd && current()) return rows
  } finally {
    if (!root) {
      try {
        const data = await call('status')
        if (
          data.projects?.includes(cwd) &&
          (data.project_groups ?? []).every(
            (g) => g.workspace !== cwd || (g.folders?.length === 1 && g.folders[0] === cwd),
          )
        )
          await call('project.remove', { workspace: cwd })
      } finally {
        // Never recursively delete anything supplied by a guest.
        await rmdir(cwd).catch(() => {})
      }
    }
  }
}
export async function refreshCatalog(bridge, s, services) {
  if (!bridge.discover || s.choice === 'cage-default') return
  const token = (s.discovery = Symbol())
  const { selectAccount, env, status, approved } = services
  let reserved
  try {
    const chosen = selectAccount(bridge.profile, s.choice, s.hint)
    const { profile, value } = chosen
    if (bridge.busy.has(profile)) return
    // Keep a concurrent turn from treating our temporary share as a user project.
    bridge.busy.add(profile)
    reserved = profile
    const current = () =>
      s.discovery === token &&
      s.choice === value &&
      !s.turn &&
      bridge.sessions.get(s.id) === s &&
      selectAccount(bridge.profile, value, profile).selector === chosen.selector
    const rows = await bridge.discover(chosen, {
      cli: bridge.cli,
      env,
      status,
      current,
      approved: (root) => approved(chosen, root),
      call: (action, payload) => bridge.call(bridge.cli, profile, action, payload),
    })
    if (current()) applyCatalog(s, rows)
  } catch {
    /* A stopped or unavailable VM must not prevent a draft or resume. */
  } finally {
    if (reserved) bridge.busy.delete(reserved)
  }
}

export function configOptions(session, choices) {
  return {
    configOptions: [
      {
        id: 'model',
        category: 'model',
        name: '模型',
        type: 'select',
        currentValue: session.model,
        options: modelOptions(session),
      },
      {
        id: 'effort',
        category: 'thought_level',
        name: '思考强度',
        type: 'select',
        currentValue: session.effort,
        options: effortOptions(session),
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
