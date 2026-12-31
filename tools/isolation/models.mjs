import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { mkdtemp, realpath, rmdir } from 'node:fs/promises'
import path from 'node:path'
import { occupied } from './engine.mjs'
import { probePath } from './rooms.mjs'
import { UserError } from './workspaces.mjs'

const aliases = {
  default: '跟随环境',
  opus: 'Claude Opus',
  sonnet: 'Claude Sonnet',
  haiku: 'Claude Haiku',
  fable: 'Claude Fable',
}
const levels = { auto: '自动', low: '低', medium: '中', high: '高', xhigh: '超高', max: '最高' }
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
  const kept = []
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
    const known = Object.keys(levels).filter((k) => k === 'auto' || supported.includes(k))
    byModel.set(
      value,
      known.map((value) => ({ value, name: levels[value] })),
    )
    kept.push({
      value,
      ...(name ? { displayName: name } : {}),
      ...(resolved ? { resolvedModel: resolved } : {}),
      supportedEffortLevels: known,
    })
  }
  if (!models.length) return
  // Omit --model for the default, including on clients that omit it from the list.
  if (!byModel.has('default')) {
    models.unshift({ value: 'default', name: '跟随环境' })
    byModel.set('default', [{ value: 'auto', name: '自动' }])
  }
  return { models, byModel, rows: kept }
}

export function modelOptions(s) {
  if (s.catalog) return s.catalog.models
  if (s.model && validModel(s.model) && !Object.hasOwn(aliases, s.model))
    return [...fallbackModels, { value: s.model, name: s.model + '（上次选择，未核实）' }]
  return fallbackModels
}

export const effortOptions = (s) => s.catalog?.byModel.get(s.model) ?? fallbackEfforts

// Keep the last list of each account. A stopped VM or a failed read then shows that
// list instead of generic presets. Saved rows pass the same checks as guest rows.
function saveCatalog(file, { rows }) {
  const draft = file + '.' + randomUUID()
  try {
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
    writeFileSync(draft, JSON.stringify(rows), { flag: 'wx', mode: 0o600 })
    renameSync(draft, file)
  } catch {
    // The list is only a convenience. The next read saves it again.
    rmSync(draft, { force: true })
  }
}

export function recallCatalog(s, file) {
  try {
    if (statSync(file).size > 256 * 1024) return
    if (applyCatalog(s, JSON.parse(readFileSync(file, 'utf8')))) s.catalog.stale = true
  } catch {
    /* Nothing was read for this account yet. */
  }
}

/** Returns whether the rows held a usable list. An unusable one keeps what was shown. */
export function applyCatalog(s, rows, file) {
  const next = catalogOf(rows)
  if (!next) return false
  s.catalog = next
  if (file) saveCatalog(file, next)
  if (!s.catalog.byModel.has(s.model)) {
    if (s.used) {
      // Preserve a pinned transcript if the agent dropped its model.
      s.catalog.models.push({ value: s.model, name: s.model + '（当前环境未返回）' })
      s.catalog.byModel.set(s.model, [{ value: 'auto', name: '自动' }])
    } else s.model = 'default'
  }
  if (!effortOptions(s).some((e) => e.value === s.effort)) s.effort = 'auto'
  return true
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
      { cwd, env, windowsHide: true, timeout: 22000, maxBuffer: 1024 * 1024 },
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

function stateOf(data) {
  if (data?.account_locked) return 'locked'
  if (data?.storage_missing || data?.storage_recovery?.required) return 'storage'
  if (occupied(data?.job)) return data.job.kind === 'start' ? 'starting' : 'busy'
  if (data?.environment_update_required || data?.untracked_base_build?.instance === 'base-building')
    return 'setup'
  if (data?.network_paused) return 'network'
  if (data?.vm_running === false) return 'stopped'
  if (data?.vm_running !== true) return 'offline'
  if (!data.ready) return 'starting'
  const gate = data.safety?.gate
  return data.network_open === true &&
    !data.network_error &&
    gate?.mode === 'open' &&
    gate.policy_verified === true &&
    !gate.fault &&
    Date.parse(gate.until) > Date.now()
    ? 'ready'
    : 'network'
}

/** Whether a message has to wait for the VM to be started, unlocked or both. */
export const asleep = (data) =>
  !data || ['locked', 'offline', 'stopped', 'starting'].includes(stateOf(data))

// Only the explicit owner RPC and a message reach here. Option probes, resumes and usage
// reads must never wake a guest. Never retry a mutation with an unknown outcome.
// `start` is the engine's own start, which also unlocks. It runs beside the polling.
export async function ensureEnvironment({
  call,
  current,
  start = /** @type {(() => Promise<boolean>) | undefined} */ (undefined),
  // Leave time within the host RPC for Claude initialization and share cleanup.
  limit = 75000,
  wait = () => new Promise((r) => setTimeout(r, 1300)),
}) {
  if (!current()) return 'changed'
  const end = Date.now() + limit
  let data
  let started = false
  const begin = () => {
    started = true
    void Promise.resolve(start()).finally(() => (started = false))
  }
  try {
    data = await call('status')
  } catch (error) {
    if (!current()) return 'changed'
    if (error?.otherEngine) throw error
    if (start) begin()
    else {
      const service = await call('service.start')
      if (!current()) return 'changed'
      if (service?.service_ready !== true) return 'offline'
      data = await call('status')
    }
  }
  if (!current()) return 'changed'
  const state = started ? 'starting' : stateOf(data)
  if (state === 'locked' && start) begin()
  else if (state === 'stopped') {
    const init = await call('initialization.status')
    if (!current()) return 'changed'
    if (init?.desktop_active || init?.required !== false || init?.prepared !== true) return 'setup'
    await call('environment.start')
  } else if (state !== 'starting') return state
  let misses = 0
  for (let i = 0; i < limit / 1290 && Date.now() < end; i++) {
    await wait()
    if (!current()) return 'changed'
    // Read before the status: one from before the start ended says nothing final.
    const busy = started
    try {
      data = await call('status')
      misses = 0
    } catch {
      if (!current()) return 'changed'
      if (!busy && ++misses >= 3) return 'offline'
      continue
    }
    if (!current()) return 'changed'
    const next = stateOf(data)
    if (busy && ['locked', 'offline', 'stopped'].includes(next)) continue
    if (
      next === 'ready' ||
      next === 'locked' ||
      next === 'storage' ||
      (occupied(data.job) && data.job.kind && data.job.kind !== 'start') ||
      next === 'setup' ||
      data.network_paused ||
      (!data.job?.running && data.network_error)
    )
      return next
    if (!data.job?.running && (data.job?.error || data.job?.canceled)) return 'failed'
    if (next === 'stopped' && data.job?.kind === 'stop') return 'stopped'
  }
  return data ? stateOf(data) : 'offline'
}

// A message is the user's own start. It wakes and unlocks the VM it is for, and says so.
export async function awake(bridge, s, profile, turn, call) {
  const data = await call('status').catch((error) => {
    if (error?.otherEngine) throw error
  })
  if (turn.cancelled || !asleep(data)) return data
  bridge.update(s, {
    sessionUpdate: 'notice',
    severity: 'info',
    title: data?.vm_running ? '正在解锁虚拟机…' : '正在启动虚拟机，就绪后自动发送…',
  })
  const state = await ensureEnvironment({
    call,
    current: () => !turn.cancelled,
    start: () => bridge.power(bridge.cli, profile),
    limit: 180000,
  })
  if (turn.cancelled) return
  if (state === 'locked')
    throw new UserError(
      '虚拟机没能自动解锁：它被手动锁定过，或没有开启「记住登录」。请打开隔离工作台解锁一次，并在「设置 → 账户」开启「记住登录」',
    )
  if (state === 'offline' || state === 'failed' || state === 'stopped')
    throw new UserError('虚拟机没能启动，请打开隔离工作台查看原因')
  return call('status')
}

// "account run" shares cwd. Reuse only a confirmed share for this account,
// otherwise provide an empty temporary directory and revoke only that one.
export async function readModels(
  { profile, selector },
  {
    cli,
    env,
    status,
    call,
    approved,
    current,
    start = /** @type {(() => Promise<boolean>) | undefined} */ (undefined),
    note = () => {},
    report = /** @type {(state: string) => void} */ (() => {}),
  },
) {
  report('offline')
  let before = await call('status')
  // Closing a workbench window locks a VM that goes on running. Unlocking wakes nothing.
  if (start && stateOf(before) === 'locked' && before.vm_running === true) {
    await start()
    if (!current()) return
    before = await call('status')
  }
  const state = stateOf(before)
  if (state !== 'ready') {
    report(state)
    return
  }
  report('share')
  const roots = status(before, probePath(randomUUID()))
  const root = roots.find((dir) => {
    try {
      return approved(dir)
    } catch {
      return false
    }
  })
  if (!current()) return
  report('models')
  const cwd = root ?? (await realpath(await mkdtemp(probePath())))
  if (!root) note(cwd)
  try {
    if (!current()) return
    const rows = await initialize(cli, selector, cwd, env(profile))
    if (status(await call('status'), cwd).includes(cwd) && current()) return rows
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
export async function refreshCatalog(bridge, s, services, wake = false) {
  if (!bridge.discover || s.choice === 'cage-default') return
  const active = s.discovery
  if (active) {
    if (wake) active.wake = true
    return active.done
  }
  const token = { wake, choice: s.choice }
  s.discovery = token
  token.done = loadCatalog(bridge, s, services, wake, token)
    .then(() => {
      // Honor an owner start that joined a passive read. Never retry an attempted start.
      if (
        !wake &&
        token.wake &&
        s.discovery === token &&
        s.choice === token.choice &&
        !s.turn &&
        bridge.sessions.get(s.id) === s &&
        ['offline', 'stopped', 'starting'].includes(s.readState)
      )
        return loadCatalog(bridge, s, services, true, token)
    })
    .finally(() => {
      if (s.discovery === token) delete s.discovery
    })
  return token.done
}

async function loadCatalog(bridge, s, services, wake, token) {
  const { selectAccount, env, status, approved, catalogFile } = services
  let leave
  try {
    const chosen = selectAccount(bridge.profile, s.choice, s.hint)
    const { profile, value } = chosen
    // Keep a chat that starts from treating our temporary share as a user project.
    leave = await bridge.rooms.enter(profile, { most: 20_000 })
    if (!leave) {
      s.readState = 'busy'
      return
    }
    const current = () =>
      s.discovery === token &&
      s.choice === value &&
      !s.turn &&
      bridge.sessions.get(s.id) === s &&
      selectAccount(bridge.profile, value, profile).selector === chosen.selector
    const call = (action, payload) => bridge.call(bridge.cli, profile, action, payload)
    const start = bridge.power && (() => bridge.power(bridge.cli, profile))
    const report = (state) => {
      if (current()) s.readState = state
    }
    if (wake) {
      report('failed')
      const state = await ensureEnvironment({ call, current, start })
      if (state !== 'ready' || !current()) {
        report(state)
        return
      }
    }
    report('models')
    const rows = await bridge.discover(chosen, {
      cli: bridge.cli,
      env,
      status,
      current,
      approved: (root) => approved(chosen, root),
      note: (dir) => bridge.rooms.note(profile, dir),
      call,
      start,
      report,
    })
    if (current() && applyCatalog(s, rows, catalogFile(value))) report('ready')
  } catch {
    /* A stopped or unavailable VM must not prevent a draft or resume. */
  } finally {
    leave?.()
    if (!s.catalog && !s.turn && s.discovery === token && s.choice === token.choice)
      recallCatalog(s, catalogFile(s.choice))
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
        ...(session.readState ? { description: 'kite-vm:' + session.readState } : {}),
        type: 'select',
        currentValue: session.choice,
        options: session.used ? choices.filter((c) => c.value === session.choice) : choices,
      },
    ],
  }
}
