// Local ACP bridge derived from Rsdvb/Cage-Direct 4e77977b, integrations/kite (MIT, see LICENSE).
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  createReadStream,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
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
  isHostTool,
  windowsInstruction,
  hostLabel,
  pickDirect,
  directRequest,
  executeDirect,
  guestInstruction,
  remoteChoice,
  remoteInstruction,
  parseTarget,
  serverName,
  toolName,
} from './direct-ssh.mjs'
import { choices, DEFAULT, digest, selectAccount } from './accounts.mjs'
import { isFull, localEndpoint, surfaces } from './surfaces.mjs'
import { callLane, hostCall, hostTools } from './host-calls.mjs'
import { createQueue } from './host-tasks.mjs'
import { createActivity } from './activity.mjs'
import { savingSettings } from './saving.mjs'
import { plainTitle, planInstruction, planSettings } from './tasks.mjs'
import {
  createRecovery,
  isErrorLine,
  lostConnection,
  stopOf,
  unfinished,
} from './turn-recovery.mjs'
import { askAnswer, askCard, guestTools, questions } from './guest-asks.mjs'
import { createNotices } from './guest-notices.mjs'
import { outlast } from './outlast.mjs'
import { promptContent, steer } from './messages.mjs'
import {
  branchOf,
  conversationArgs,
  guestID,
  holdsReply,
  restoreBranch,
  savedBranch,
  trackReplies,
} from './branches.mjs'
import { expandCommand } from './host-commands.mjs'
import { contextRequest, guestControl, readContext } from './guest-control.mjs'
import { commandsOf, learnCommands } from './offers.mjs'
import { joinSelf, wake, withNews } from './self-turn.mjs'
import { boardRequest, publishTasks } from './task-board.mjs'
import {
  guestFiles,
  hostAttachments,
  hostNotes,
  misplaced,
  spareTools,
  withNotes,
} from './handover.mjs'
export { choices, promptContent, selectAccount, validateStatus }
import {
  callCage,
  chatArguments,
  childEnvironment,
  clientLabel,
  defaultClient,
  patiently,
  startCage,
  validateStatus,
} from './engine.mjs'
import { Rooms, turnShares } from './rooms.mjs'
import { readPlans, turnMeter } from './usage.mjs'
import { accessPanel, accessText } from './access-panel.mjs'
import {
  check,
  UserError,
  folder,
  directoryID,
  projectPath,
  accessScope,
  damagedAccess,
  ticketAt,
  saveTicket,
  workspaceFor,
  isCollection,
} from './workspaces.mjs'
import {
  configOptions,
  validModel,
  validEffort,
  modelOptions,
  effortOptions,
  readModels,
  refreshCatalog,
  applyCatalog,
  asleep,
  awake,
} from './models.mjs'

const ignore = () => {}
const nativeGrants =
  process.platform !== 'darwin' ||
  (process.env.KITE_ISOLATION_MAC === 'direct' &&
    !!process.env.KITE_ISOLATION_HELPER &&
    /^[0-9a-f]{64}$/.test(process.env.KITE_ISOLATION_HELPER_PIN ?? ''))
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/

function destination(direct) {
  return direct
    ? digest(JSON.stringify([direct.target, direct.selectedRoute, direct.stamp]))
    : '0'.repeat(64)
}

function grantTarget(s) {
  return s.direct && s.access.target === destination(s.direct) ? s.direct : null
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

function validateSelection(model, effort) {
  check(validModel(model), '不支持这个模型，请从模型列表中选择')
  check(validEffort(effort), '请从思考强度列表中选择')
}

/** What Kite writes beside a request of a chat held to one VM, and the VMs kept for such chats. */
const HELD = 'kite/confined'
const KEPT = 'kite/guest-vms'
const heldOnly = '这个对话只能在指定的虚拟机里运行，不能使用这台电脑。'

/**
 * Holds a chat to one VM, as Kite asks for a guest that may use one folder alone: nothing of this
 * computer, no other VM and no other folder in it. Its record keeps that, so nothing undoes it.
 */
function hold(s, meta) {
  const vm = meta?.[HELD]
  if (vm === undefined && !s.confined) return
  check(
    s.confined
      ? vm === undefined || vm === s.confined
      : typeof vm === 'string' && /^cage-[0-9a-f]{24}$/.test(vm) && (!s.used || s.choice === vm),
    heldOnly,
  )
  s.confined ??= vm
  s.choice = s.confined
  delete s.local
  delete s.direct
  delete s.access
  delete s.autoReview
}

function options(session, roster) {
  if (session.confined) {
    const own = roster.find((a) => a.value === session.confined)
    return configOptions(session, [
      { value: session.confined, name: own?.name ?? '指定的虚拟机不可用' },
    ])
  }
  const choices = [
    { value: DEFAULT, name: roster.length ? '请选择隔离环境' : '暂无可用账号' },
    ...roster.map(({ value, name }) => ({ value, name })),
  ]
  if (!choices.some((c) => c.value === session.choice)) {
    // Keep an existing chat pinned. A draft must explicitly choose again
    // when a VM is removed or the account behind its name changes.
    if (session.used) choices.push({ value: session.choice, name: '原账号需重新授权' })
    else configure(session, roster, { configId: 'cage-environment', value: DEFAULT })
  }
  return configOptions(session, choices)
}

function configure(s, roster, { configId, value }) {
  if (configId === 'model') {
    // A pre-0.3 client may still have the old default environment cached as a model.
    if (value === DEFAULT) return
    validateSelection(value, s.effort)
    check(
      modelOptions(s).some((m) => m.value === value),
      '请从当前环境的模型列表中选择',
    )
    s.model = value
    if (!effortOptions(s).some((e) => e.value === s.effort)) s.effort = 'auto'
  } else if (configId === 'effort') {
    validateSelection(s.model, value)
    check(
      effortOptions(s).some((e) => e.value === value),
      '当前模型不支持此思考强度',
    )
    s.effort = value
  } else {
    check(configId === 'cage-environment', '未知会话选项')
    check(!s.confined || value === s.confined, heldOnly)
    check(
      value === DEFAULT || roster.some((a) => a.value === value),
      '账号不可用，请在纸鸢的隔离工作台中重新授权',
    )
    check(!s.used || s.choice === value, '切换账号请新建会话')
    if (s.choice !== value) {
      delete s.discovery
      delete s.readState
      delete s.autoReview
      delete s.panel
      delete s.catalog
      // First prepare may send a deliberate model before the VM. Never carry
      // the previous account's model or effort across a subsequent switch.
      if (s.choice !== DEFAULT || !modelOptions({}).some((m) => m.value === s.model)) {
        s.model = 'default'
        s.effort = 'auto'
      }
      delete s.direct
      delete s.access
    }
    s.hint = roster.find((a) => a.value === value)?.profile
    s.choice = value
  }
}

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
      '，默认逐条确认，已授权目标可免确认。标准输出会发送给当前模型。会话恢复后需重新选择。发送 /direct-ssh off 关闭。'
    )
  }
  const command = /^\/(model|effort)(?:\s+([\s\S]*))?$/i.exec(text.trim())
  if (!command) return null
  const id = command[1].toLowerCase()
  const value = command[2]?.trim().toLowerCase()
  const list = id === 'model' ? modelOptions(s) : effortOptions(s)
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
    s.separate = saved.separate === true
    if (saved.confined !== undefined) hold(s, { [HELD]: saved.confined })
    restoreBranch(s, saved)
  } else s.choice = raw
  check(
    typeof s.choice === 'string' && (s.choice === DEFAULT || /^cage-[0-9a-f]{24}$/.test(s.choice)),
    '账号记录无效',
  )
  s.used = true
}

/** ACP's code for something the agent does not have. */
const NO_CHAT = -32002

export class Bridge {
  sessions = new Map()
  pending = new Map()
  rooms = new Rooms()
  constructor({
    cli,
    profile,
    send,
    runtime = import.meta.dirname,
    start = spawn,
    call = callCage,
    power = startCage,
    discover = readModels,
    pick = pickDirect,
    hostAvailable = nativeGrants,
    authorize = authorizeSession,
    unseal = readAccess,
    windowsRun = runWindows,
    confirm = confirmDirect,
    connect = executeDirect,
    collection,
    workspaceHome = homedir(),
  }) {
    check(path.isAbsolute(cli) && path.isAbsolute(profile), '请重新检查纸鸢隔离引擎')
    Object.assign(this, {
      cli,
      profile,
      send,
      runtime,
      start,
      call,
      power,
      discover,
      collection,
      workspaceHome,
      hostAvailable,
      authorize,
      unseal,
      windowsRun,
      pick,
      confirm,
      connect,
      client: defaultClient,
      windows: new Map(),
      guestCommands: new Map(),
    })
  }

  emit(message) {
    this.send({ jsonrpc: '2.0', ...message })
  }
  update(s, update) {
    this.emit({ method: 'session/update', params: { sessionId: s.id, update } })
  }
  text(s, text, messageId, sessionUpdate = 'agent_message_chunk') {
    if (typeof text === 'string' && text)
      this.update(s, {
        sessionUpdate,
        ...(messageId ? { messageId } : {}),
        content: { type: 'text', text },
      })
  }

  /** Tells Kite the slash commands, those of this computer too once a chat may use it. */
  offerCommands(s) {
    const availableCommands = commandsOf(this, s, this.hostAvailable && this.mayUseHost(s))
    const offered = JSON.stringify(availableCommands)
    if (s.offered === offered) return
    s.offered = offered
    this.update(s, { sessionUpdate: 'available_commands_update', availableCommands })
  }
  mayUseHost(s) {
    if (s.confined) return false
    if (s.access) return s.access.windows === true
    try {
      const account = selectAccount(this.profile, s.choice, s.hint)
      const project = projectPath(s.dir, account.profile, this.runtime, this.collection)
      return !account.shared && !!ticketAt(this.runtime, accessScope(account, project))
    } catch {
      return false
    }
  }

  /** Whether the VM of a chat runs and is unlocked. Asking never starts it. */
  async reachable(s) {
    try {
      const { profile } = selectAccount(this.profile, s.choice, s.hint)
      return !asleep(await this.call(this.cli, profile, 'status'))
    } catch {
      return false
    }
  }

  async receive(msg) {
    if (!msg || msg.jsonrpc !== '2.0') return
    if (!msg.method) {
      const outcome = msg.result?.outcome
      this.pending
        .get(msg.id)
        ?.finish(
          !msg.error && outcome?.outcome === 'selected' && outcome.optionId === 'allow',
          msg.result?._meta,
        )
      return
    }
    try {
      const result = await this.request(msg.method, msg.params || {})
      if (msg.id != null) this.emit({ id: msg.id, result })
      const current = this.sessions.get(result?.sessionId ?? msg.params?.sessionId)
      if (current) this.offerCommands(current)
    } catch (error) {
      if (msg.id != null)
        this.emit({
          id: msg.id,
          error: {
            code: [-32601, NO_CHAT].includes(error.code) ? error.code : -32602,
            message:
              error instanceof UserError
                ? error.message
                : '本机隔离操作失败，请检查程序、配置和文件夹权限',
            ...(error.code === NO_CHAT ? { data: { sessionId: msg.params?.sessionId } } : {}),
          },
        })
    }
  }

  async request(method, p) {
    if (method === 'initialize')
      return {
        protocolVersion: 1,
        _meta: { steering: { supported: true } },
        agentInfo: { name: 'cage-direct', title: '纸鸢虚拟机', version: '0.3.1' },
        agentCapabilities: {
          promptCapabilities: { image: true, embeddedContext: true },
          sessionCapabilities: { resume: {}, close: {}, fork: { _meta: { atMessage: true } } },
          _meta: { 'kite/tasks': true },
        },
        authMethods: [],
      }
    if (method === 'session/fork' || method === '_kite/isolation/holds') {
      const from = this.conversation(p)
      const messageId = p.messageId ?? p._meta?.jetbrains?.air?.fork?.messageId
      if (method !== 'session/fork') return { holds: !!from && holdsReply(from, messageId) }
      check(from, '此目录或隔离环境没有该会话，请新建会话')
      const s = branchOf(from, messageId)
      s.local = localEndpoint(p.mcpServers)
      hold(s, p._meta)
      this.remember(s)
      this.sessions.set(s.id, s)
      await this.refreshModels(s)
      return { sessionId: s.id, ...options(s, choices(this.profile)) }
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
        // A chat whose first message never reached the VM has no record. Kite opens another in its
        // place, with the thread so far, for this code alone.
        if (!existsSync(file))
          throw Object.assign(new UserError('此目录或隔离环境没有该会话，请新建会话'), {
            code: NO_CHAT,
          })
        restoreRecord(s, file)
      }
      s.local = localEndpoint(p.mcpServers)
      hold(s, p._meta)
      if (s.confined) s.hint = choices(this.profile).find((a) => a.value === s.confined)?.profile
      if (resume) this.dropIdle(this.sessions.get(id))
      this.sessions.set(id, s)
      if (resume) await this.refreshModels(s)
      const config = options(s, choices(this.profile))
      return resume ? config : { sessionId: id, ...config }
    }
    if (method === '_kite/isolation/limits') return { plans: await readPlans(this, choices) }
    if (method === '_kite/isolation/context') return contextRequest(this.sessions.get(p.sessionId))
    if (method === '_kite/isolation/connect') {
      const s = this.sessions.get(p.sessionId)
      check(
        s && !s.turn && s.choice === p.choice && p.choice !== DEFAULT,
        '请先选择空闲的隔离环境。',
      )
      selectAccount(this.profile, s.choice, s.hint)
      await this.refreshModels(s, true)
      check(
        this.sessions.get(s.id) === s && !s.turn && s.choice === p.choice,
        '环境已改变，请重选。',
      )
      selectAccount(this.profile, s.choice, s.hint)
      const result = options(s, choices(this.profile))
      this.update(s, { sessionUpdate: 'config_option_update', ...result })
      return result
    }
    if (method === '_kite/isolation/access') {
      const s = this.sessions.get(p.sessionId)
      check(s, '找不到此会话')
      check(!s.confined, heldOnly)
      return accessPanel(this, s, p, {
        check,
        selectAccount,
        projectPath,
        isCollection,
        accessScope,
        destination,
        ticketAt,
        saveTicket,
        directoryID,
      })
    }
    if (
      ![
        '_kite/tasks/stop',
        '_kite/tasks/output',
        '_kite/tasks/background',
        '_kite/tasks/clean',
        '_session/steering',
        'session/cancel',
        'session/close',
        'session/prompt',
        'session/set_config_option',
      ].includes(method)
    ) {
      throw Object.assign(new UserError('此接口未启用'), { code: -32601 })
    }
    const s = this.sessions.get(p.sessionId)
    check(s, '找不到此会话')
    if (method.startsWith('_kite/tasks/')) return boardRequest(this, s, method, p)
    if (method === '_session/steering') {
      const answer = steer(s, p)
      if (answer.outcome === 'injected') s.hostTasks?.hurry()
      return answer
    }
    if (method === 'session/cancel' || method === 'session/close') {
      // Stopping a turn leaves background commands alone, which the board stops one by one.
      this.cancel(s)
      if (method === 'session/close') {
        s.hostTasks?.close()
        this.sessions.delete(s.id)
      }
      return {}
    }
    if (method === 'session/prompt' && s.self && !(await joinSelf(this, s)))
      return { stopReason: 'cancelled' }
    check(!s.turn, '正在处理上一条消息')
    if (method === 'session/set_config_option') {
      const roster = choices(this.profile)
      if (s.model !== p.value && s.effort !== p.value && s.choice !== p.value) this.dropIdle(s)
      configure(s, roster, p)
      if (p.configId === 'cage-environment' && (!s.catalog || s.catalog.stale))
        await this.refreshModels(s)
      return options(s, choices(this.profile))
    }
    check(!s.turn, '请等待本轮结束再发送新消息')
    hold(s, p._meta)
    const kept = p._meta?.[KEPT]
    check(
      s.confined || !Array.isArray(kept) || !kept.includes(s.choice),
      '这台虚拟机留给访客用了，请换一台。要收回它，请在「设置 › 远程访问」里给访客换虚拟机或移除访客。',
    )
    this.client = clientLabel(p._meta?.['kite/client'])
    this.saving = savingSettings(p._meta?.['kite/claude'])
    try {
      return await this.prompt(s, p.prompt)
    } catch (error) {
      this.dropIdle(s)
      throw error
    }
  }

  catalogFile(choice) {
    return path.join(this.runtime, 'catalogs', digest(choice) + '.json')
  }

  refreshModels(s, wake = false) {
    return refreshCatalog(
      this,
      s,
      {
        selectAccount,
        env: (profile) => childEnvironment(profile, this.client),
        status: validateStatus,
        catalogFile: (choice) => this.catalogFile(choice),
        approved: (account, dir) => {
          const project = projectPath(s.dir, account.profile, this.runtime)
          const matches = (separate) =>
            dir ===
            workspaceFor(project, account, this.collection, {
              create: false,
              separate,
              home: this.workspaceHome,
            })
          // Drafts may reuse a confirmed, dedicated working directory for this scope.
          if (!matches(s.separate) && (account.shared || s.used || !matches(true))) return false
          return (
            readFileSync(
              path.join(this.runtime, 'approved', digest(account.value + '\0' + directoryID(dir))),
              'utf8',
            ) === 'confirmed'
          )
        },
      },
      wake,
    )
  }

  /** An open chat, or one this computer still has the record of. */
  conversation({ sessionId: id, cwd }) {
    check(typeof id === 'string' && uuid.test(id), '会话编号无效或正在使用')
    check(typeof cwd === 'string' && path.isAbsolute(cwd), '请选择本机项目目录')
    const dir = folder(cwd)
    const open = this.sessions.get(id)
    // The VM looks a conversation up by its folder, so a copy cannot move to another one.
    if (open) return folder(open.dir) === dir ? open : null
    const s = { id, dir }
    const file = this.record(s)
    if (!existsSync(file)) return null
    restoreRecord(s, file)
    return s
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
      ...(s.confined ? { confined: s.confined } : {}),
      ...(s.separate ? { separate: true } : {}),
      ...savedBranch(s),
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

  /** Waits for the person as long as the turn does. `heard` gets what came with the answer. */
  ask(s, toolCall, id = randomUUID(), { room, heard } = {}) {
    if (!s.turn || s.turn.cancelled) return Promise.resolve(false)
    return new Promise((resolve) => {
      const finish = (allow, meta) => {
        this.pending.delete(id)
        heard?.(meta)
        resolve(allow)
      }
      this.pending.set(id, { s, finish })
      this.emit({
        id,
        method: 'session/request_permission',
        params: {
          sessionId: room ?? s.id,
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
    if (s.self) s.self.cancelled = true
    if (s.turn) {
      s.turn.cancelled = true
      s.turn.abort.abort()
      this.clear(s)
      s.turn.stop?.()
    }
  }
  close() {
    for (const s of this.sessions.values()) {
      this.cancel(s)
      s.hostTasks?.close()
    }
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
            '默认逐条确认，已授权目标可免确认。标准输出会发送给当前模型。发送 /host-ssh off 关闭。',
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
    // What the owner granted this project and VM for good is not for a chat held to the VM.
    if (s.confined) return hold(s)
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
    // Auto review is temporary even when the other grants are remembered.
    // An account can be rebound without changing the VM's visible selector.
    if (s.autoReview && (s.autoReview.scope !== scope || s.autoReview.ticket !== ticket))
      delete s.autoReview
    if (s.access?.scope !== scope || s.access?.ticket !== ticket) delete s.access
    if (!ticket) return
    if (!s.access) {
      const grant = await this.unseal({
        helper: process.env.KITE_ISOLATION_HELPER,
        pin: process.env.KITE_ISOLATION_HELPER_PIN,
        scope,
        ticket,
        signal,
      }).catch(() => {
        signal.throwIfAborted()
        throw damagedAccess()
      })
      signal.throwIfAborted()
      check(
        scope === accessScope(account, dir) && ticket === ticketAt(this.runtime, scope),
        '授权已更改，请重试。',
      )
      s.access = { ...grant, scope, ssh: null }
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
      s.hostTasks?.close('本机授权已撤销，已停止')
      delete s.panel
      delete s.autoReview
      delete s.access
      delete s.direct
      saveTicket(this.runtime, scope)
      this.text(
        s,
        '已清除此项目和账号的永久授权，撤销本次会话额外权限并关闭直连。本机后台任务会停止，已执行的操作不会撤回。',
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
        delete s.panel
        delete s.autoReview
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
        delete s.panel
        delete s.autoReview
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
    check(!s.confined || !/^\/(access|host-ssh|direct-ssh)(?:\s|$)/i.test(text), heldOnly)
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
    const project = canonical()
    const identity = directoryID(project)
    // Cage shares the CLI cwd. Keep a resumed conversation in its original
    // guest project even when a temporary host grant expires.
    let separate = s.used && s.separate === true
    const workspace = () =>
      workspaceFor(project, account, this.collection, { separate, home: this.workspaceHome })
    let dir = workspace()
    let mountID = directoryID(dir)
    if (s.confined) {
      check(!shared, '共用虚拟机不能给访客用，请主人换成独立的虚拟机。')
      check(dir === project, '这个文件夹不能直接共享给虚拟机，请主人换成里面的具体项目。')
    }
    const direct = s.direct
    let extra, review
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
      check(
        canonical() === project &&
          directoryID(project) === identity &&
          workspace() === dir &&
          directoryID(dir) === mountID,
        '项目位置已改变，请重新确认',
      )
      if (extra || review) {
        const grant = extra ?? review
        check(
          !shared &&
            grant.scope === accessScope(account, project) &&
            grant.ticket === ticketAt(this.runtime, grant.scope),
          '授权已更改，请检查 /access status。',
        )
      }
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
    const turn = (s.turn = { cancelled: false, abort: new AbortController() })
    const call = (action, data) => this.call(this.cli, profile, action, data, turn.abort.signal)
    const liveWorkspaces = (data) => {
      const roots = validateStatus(data, dir)
      turn.until = Date.parse(data.safety.gate.until)
      return roots
    }
    const shares = turnShares({ rooms: this.rooms, session: s, profile, shared, trusted })
    const enter = () => this.rooms.enter(profile, { signal: turn.abort.signal })
    let leave, late
    try {
      leave = await enter()
      if (!leave) return { stopReason: 'cancelled' }
      if (this.idle?.session !== s) this.dropIdle()
      const restored = await this.refreshAccess(s, account, project, turn.abort.signal)
      if (turn.cancelled) return { stopReason: 'cancelled' }
      extra = s.access
      review = s.autoReview
      verify()
      if (restored) this.text(s, accessText(s) + '\n\n')
      const snapshot = await awake(this, s, profile, turn, call)
      if (turn.cancelled) return { stopReason: 'cancelled' }
      const open = snapshot.projects?.includes(project) && trusted(project)
      if (!s.used && extra?.windows && !shared && !open) {
        separate = true
        if (dir === project) {
          dir = workspace()
          mountID = directoryID(dir)
          verify()
        }
      }
      this.rooms.hold(s, profile, dir)
      const settled = await shares.settle({
        dir,
        roots: liveWorkspaces(snapshot),
        read: async () => liveWorkspaces(await call('status')),
        remove: (workspace) => call('project.remove', { workspace }),
        verify,
        cancelled: () => turn.cancelled,
        // An empty folder of Kite's own holds nothing to ask about.
        // Nor does the folder the owner picked for a guest, which is then the VM's only one.
        own: s.confined
          ? 'all'
          : dir !== project && (isFull(extra) ? 'all' : extra?.windows && 'alone'),
        alone: !!s.confined,
        ask: async (change, disconnect) => {
          this.dropIdle(s)
          // Other chats need not wait for the answer.
          leave()
          const ok = await this.ask(s, {
            toolCallId: randomUUID(),
            kind: 'other',
            status: 'pending',
            title:
              change +
              (shared ? '共用虚拟机里的其他账号也能访问此项目。' : '') +
              (dir !== project
                ? extra?.windows
                  ? '仅向虚拟机共享独立工作目录。本机文件可按原路径直接处理，无需复制到这里。'
                  : '仅共享独立工作目录，不共享原项目。本机命令授权另行管理。'
                : '') +
              '允许 ' +
              name +
              ' 持续读写 ' +
              dir +
              '？包括隐藏文件与 .git。相同项目会记住授权。',
            rawInput: {
              directory: dir,
              account: name,
              access: '持续读写，含隐藏文件和 .git',
              ...(disconnect ? { disconnect } : {}),
            },
          })
          leave = ok ? await enter() : null
          return !!leave
        },
      })
      if (!settled) return { stopReason: 'cancelled' }
      if (turn.cancelled) return { stopReason: 'cancelled' }
      verify()
      if (!shared) pin(owner, value)
      s.dir = project
      s.separate = separate
      turn.cwd = dir
      s.choice = value
      s.hint = profile
      const args = chatArguments(selector, review && !extra?.vm ? 'auto' : 'default')
      validateSelection(s.model, s.effort)
      if (s.model !== 'default') args.push('--model', s.model)
      if (s.effort !== 'auto') args.push('--effort', s.effort)
      args.push(...conversationArgs(s))
      turn.thoughts = true
      if (!shared)
        turn.surfaces = surfaces(
          s.local,
          path.basename(path.dirname(profile)),
          extra,
          turn.abort.signal,
        )
      args.push(
        '--append-system-prompt',
        (extra?.windows ? windowsInstruction : guestInstruction(dir !== project)) +
          planInstruction +
          (direct ? ' ' + (extra?.windows ? remoteChoice : remoteInstruction) : '') +
          (turn.surfaces?.instruction ?? ''),
      )
      if (!shared && !direct && !extra?.windows && !extra?.browser && !extra?.apps)
        turn.signature = JSON.stringify([
          identity,
          mountID,
          value,
          s.model,
          s.effort,
          !!extra?.vm,
          !!review,
          this.client,
          this.saving,
        ])
      turn.extra = extra
      if (direct || extra || turn.surfaces) {
        const off = !extra?.windows
          ? direct && ['Bash(ssh:*)', 'Bash(scp:*)', 'Bash(sftp:*)']
          : dir !== project && isFull(extra) && spareTools
        if (off) args.push('--disallowedTools', ...off)
        turn.direct = direct
        // Background commands outlive this turn. They hold on to the same grant, not to the turn.
        turn.holds = () => {
          try {
            const now = selectAccount(this.profile, s.choice, profile)
            return (
              this.sessions.get(s.id) === s &&
              now.value === value &&
              s.access?.windows === true &&
              s.access.scope === accessScope(now, canonical()) &&
              s.access.scope === extra?.scope &&
              s.access.ticket === ticketAt(this.runtime, s.access.scope)
            )
          } catch {
            return false
          }
        }
        // Calls that run side by side share one question to the VM and each check the answer.
        let asking
        turn.validate = async () => {
          asking ??= call('status').finally(() => (asking = undefined))
          const data = await asking
          const now = validateStatus(data, dir)
          check(now.includes(dir) && shares.allowed(now, dir), '共享目录已变化')
          verify()
          check(
            !turn.cancelled && s.turn === turn && s.direct === direct && s.access === extra,
            '授权已过期',
          )
          return Date.parse(data.safety.gate.until)
        }
        turn.confirm = () => patiently(turn.validate, () => turn.cancelled || s.turn !== turn)
      }
      if (content.some((b) => b.type === 'file')) {
        check(!shared, '文件副本仅支持独立环境，避免其他共用账号访问。')
        this.dropIdle(s)
      }
      const typed = extra?.windows ? expandCommand(content, project, this.workspaceHome) : content
      const given = hostAttachments(typed, extra?.windows)
      const prepared = await guestFiles(
        extra?.windows
          ? withNotes(s, turn, withNews(s, turn, given), hostNotes(project, this.workspaceHome))
          : given,
        this.cli,
        childEnvironment(profile),
        turn.abort.signal,
      )
      if (turn.cancelled) return { stopReason: 'cancelled' }
      verify()
      // The engine shares the folder as it starts the CLI, so the next chat waits for a first word.
      this.rooms.note(profile, dir)
      // Remembered before it is used, so that quitting Kite in this turn leaves no unknown share.
      pin(receipt(dir), 'confirmed')
      turn.started = leave
      late = setTimeout(leave, 20_000)
      return await this.run(s, turn, args, prepared, profile, name)
    } catch (error) {
      if (turn.cancelled) return { stopReason: 'cancelled' }
      throw error
    } finally {
      clearTimeout(late)
      turn.untell?.()
      leave?.()
      this.rooms.release(s)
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
      const report = (update) => this.update(s, update)
      const meter = turnMeter(s, report, displayName, (ask) => write(ask), this.windows)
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
            cwd: turn.cwd,
            windowsHide: true,
            shell: false,
            env: childEnvironment(profile, this.client),
            stdio: ['pipe', 'pipe', 'pipe'],
          })
      let failure,
        result,
        partial = '',
        emitted = false,
        ended = false,
        late = false,
        timer
      const direct = turn.direct
      const windows = turn.extra?.windows === true
      const surface = turn.surfaces
      const services = !!direct || windows || !!surface
      const init = services ? randomUUID() : null
      let ready = !services || reuse
      const active = new Set()
      const stopCalls = () => {
        for (const abort of active) abort.abort()
      }
      const pendingInput = new Set()
      const directCalls = new Set()
      const enter = createQueue()
      const activity = createActivity({
        session: s,
        direct,
        windows,
        surface,
        authorized: turn.extra?.ssh === direct,
        full: isFull(turn.extra),
        publish: (update, room) => this.update(room ? { id: room } : s, update),
        progress: (sessionId, progress, parent) =>
          this.emit({
            method: '_kite/tasks',
            params: { sessionId: parent ?? s.id, subagents: [{ sessionId, progress }] },
          }),
        report: (tasks) => {
          s.guestTasks = tasks
          publishTasks(this, s)
        },
      })
      const { calls, remoteCalls, tool, finishTool } = activity
      const replies = trackReplies(s)
      const recovery = createRecovery({ publish: (update) => this.update(s, update) })
      const notices = createNotices({
        publish: (update) => this.update(s, update),
        deny: (id, denied) => finishTool(id, true, undefined, undefined, { denied }),
      })
      let errorLine = ''
      const waiting = outlast({
        working: () => activity.working,
        asked: () => pendingInput.size > 0,
        replaced: (msg) => meter.segment(msg),
        done: (msg) => conclude(msg),
      })
      const control = new Map()
      const asks = guestControl((data) => write(data))
      const stop = (turn.stop = () => {
        stopCalls()
        proc.stdin.destroy()
        if (!proc.killed) proc.kill()
      })
      const fail = (reason) => {
        failure ??= new UserError(reason)
        stop()
      }
      let quiet = 0
      const reset = () => {
        quiet = 0
        again()
      }
      const again = () => {
        clearTimeout(timer)
        timer = setTimeout(
          () => {
            // Nothing is wrong while the person has not answered, or a tool works for hours.
            const asks = [...this.pending.values()].some((p) => p.s === s)
            if (ready && (asks || ((calls.size || waiting.on) && ++quiet < 12))) return again()
            fail('隔离引擎长时间没有响应，请检查环境和网络')
          },
          ready ? 15 * 60_000 : 15000,
        )
      }
      const write = (data) => {
        if (!ended && !turn.cancelled && proc.stdin.writable)
          proc.stdin.write(JSON.stringify(data) + '\n')
      }
      const handleDirect = async (key, rpc) => {
        const name = rpc?.params?.name
        const localWindows = windows && hostTools.has(name)
        const isSurface =
          surface && rpc?.method === 'tools/call' && !hostTools.has(name) && name !== 'exec'
        const lane = callLane(name, { local: localWindows, surface: isSurface })
        let leave
        const abort = new AbortController()
        let poll,
          expiry,
          revoked = false,
          reason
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
          leave = await enter(lane)
          if (!ready || !available() || directCalls.has(key) || directCalls.size >= 2000)
            return false
          reset()
          directCalls.add(key)
          active.add(abort)
          if (isSurface) return true // monitor validates before dispatch and during the action
          await turn.confirm()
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
          // A call that is over, or whose reply is, lost no grant.
          if (!available()) return
          revoked = true
          abort.abort()
        }
        // Without an answer the last one still counts, until what it confirmed runs out.
        const lost = (error) => {
          if (error instanceof UserError) reason = error.message
          if (error?.unsure && available()) watch()
          else revoke()
        }
        const watch = () => {
          clearTimeout(poll)
          poll = setTimeout(() => void monitor().catch(lost), 3000)
        }
        const monitor = async () => {
          const until = await turn.validate()
          if (!available() || until <= Date.now()) throw Error()
          clearTimeout(expiry)
          expiry = setTimeout(revoke, Math.min(60000, until - Date.now()))
          reason = undefined
          watch()
        }
        const begin = () => patiently(monitor, () => !available())
        const execute = async (command, how, about) => {
          if (!available()) throw Error()
          const called = rpc.params._meta?.['claudecode/toolUseId']
          const id = remoteCalls.has(called)
            ? called
            : remoteCalls.size === 1
              ? [...remoteCalls][0]
              : null
          const update = (title, more) => {
            const room = activity.roomOf(id)
            if (id && remoteCalls.has(id) && available())
              this.update(room ? { id: room } : s, {
                sessionUpdate: 'tool_call_update',
                toolCallId: id,
                title: plainTitle(title),
                ...more,
                status: 'in_progress',
              })
          }
          if (localWindows) {
            return hostCall(s, {
              name,
              input: command,
              about,
              background: how === 'background',
              run: this.windowsRun,
              signal: abort.signal,
              ops: {
                call: id,
                tasks: () => publishTasks(this, s),
                wake: () => wake(this, s),
                update,
                monitor: begin,
                settle: async () => {
                  if (!available()) throw Error()
                  await turn.confirm()
                },
                holds: turn.holds,
              },
            })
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
            validate: begin,
            revalidate: turn.confirm,
          })
          if (!available()) throw Error()
          await turn.confirm()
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
            ? await surface.call(rpc, approve, begin, abort.signal)
            : await directRequest(rpc, approve, execute, { ssh: !!direct, windows })
          if (surface && rpc?.method === 'tools/list' && response.result?.tools)
            response.result.tools.push(...(await surface.list()))
          if (revoked && control.has(key))
            return fail(
              (reason ?? '隔离授权已变化') + '。本机操作已停止，请先核对做到一半的步骤，再继续。',
            )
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
          active.delete(abort)
          leave?.()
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
          (windows && isHostTool(r.tool_name)) ||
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
        tool(id, r.tool_name, r.input, msg.parent_tool_use_id)
        const free = isFull(turn.extra) ? !questions.has(r.tool_name) : guestTools.has(r.tool_name)
        const elsewhere =
          windows &&
          turn.cwd !== s.dir &&
          misplaced((s.misplaced ??= new Set()), r.tool_name, r.input)
        if (elsewhere) {
          finishTool(id, true)
          write({
            type: 'control_response',
            response: {
              request_id: key,
              subtype: 'success',
              response: { behavior: 'deny', message: elsewhere },
            },
          })
          return
        }
        if (turn.extra?.vm && free) {
          await turn.confirm()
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
        const call = calls.get(id)
        if (call) call.approval = true
        const approval = randomUUID()
        let answer
        const permission = this.ask(s, askCard(r.tool_name, r.input, id), approval, {
          room: activity.roomOf(id),
          heard: (meta) => (answer = meta),
        })
        control.set(key, { finish: this.pending.get(approval)?.finish, toolCallId: id })
        const allow = await permission
        if (!control.delete(key) || ended || turn.cancelled || result) return
        if (!allow) finishTool(id, true, undefined, undefined, { denied: { by: 'user' } })
        else activity.approved(id)
        write({
          type: 'control_response',
          response: {
            request_id: key,
            subtype: 'success',
            response: askAnswer(r.input, allow, answer),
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
            return fail('当前客户端无法启用工作台工具，请检查虚拟机中的客户端版本。')
          if (
            (!s.catalog || s.catalog.stale) &&
            applyCatalog(s, msg.response.response?.models, this.catalogFile(s.choice))
          ) {
            s.readState = 'ready'
            this.update(s, {
              sessionUpdate: 'config_option_update',
              ...options(s, choices(this.profile)),
            })
          }
          learnCommands(this, s, msg.response.response?.commands)
          ready = true
          reset()
          sendPrompt()
          return
        }
        if (asks.take(msg)) return
        if (msg.type === 'control_request')
          return void respond(msg).catch(() => fail('权限确认失败'))
        if (msg.type === 'control_cancel_request') {
          const pending = control.get(msg.request_id)
          pending?.finish?.(false)
          if (pending?.toolCallId) finishTool(pending.toolCallId, true)
          control.delete(msg.request_id)
        }
        if (waiting.observe(msg)) {
          partial = ''
          emitted = false
        }
        meter.observe(msg)
        activity.observe(msg)
        replies.observe(msg)
        recovery.observe(msg)
        notices.observe(msg)
        if (msg.subtype === 'compact_boundary') {
          delete s.notes
          delete turn.notes
        }
        if (msg.type === 'stream_event') {
          const e = msg.event
          if (e?.type === 'message_start') partial = ''
          if (
            e?.type === 'content_block_delta' &&
            e.delta?.type === 'text_delta' &&
            typeof e.delta.text === 'string'
          ) {
            partial += e.delta.text
            this.text(s, e.delta.text, replies.id)
            emitted = true
          }
          if (e?.type === 'content_block_delta' && !msg.parent_tool_use_id)
            this.text(s, e.delta?.thinking, replies.id, 'agent_thought_chunk')
        }
        if (msg.type === 'assistant' && !msg.parent_tool_use_id) {
          let full = ''
          for (const block of msg.message?.content ?? []) {
            if (block.type === 'text') full += block.text
          }
          if (isErrorLine(msg)) errorLine = full
          else if (full) {
            if (full.startsWith(partial)) this.text(s, full.slice(partial.length), replies.id)
            partial = ''
            emitted = true
          }
        }
        if (msg.type === 'result') {
          if (msg.session_id && msg.session_id !== guestID(s)) return fail('隔离引擎会话编号不一致')
          const ids = [
            ...(Array.isArray(msg.user_message_uuids) ? msg.user_message_uuids : []),
            msg.user_message_uuid,
          ].filter((id) => typeof id === 'string' && id)
          // A resumed CLI first reports the background tasks that ended with the last
          // process. That result answers no message. The reply to this turn follows.
          // Once this turn has replied, such a result is its own: of a subagent it waited for.
          const news = msg.origin?.kind === 'task-notification' && !ids.length
          if (news && (!waiting.replied || pendingInput.size)) {
            meter.segment(msg)
            partial = ''
            emitted = false
            return
          }
          // Match Claude Code's next-step delivery. The CLI can finish the
          // preceding segment while the newly queued input is still unread.
          if (pendingInput.size) {
            const aborted = ['aborted_streaming', 'aborted_tools'].includes(msg.terminal_reason)
            if (!aborted) for (const id of ids) pendingInput.delete(id)
            if (
              aborted ||
              (pendingInput.size && ids.length && !msg.is_error && msg.subtype === 'success')
            ) {
              meter.segment(msg)
              partial = ''
              if (!emitted) this.text(s, msg.result)
              emitted = false
              return
            }
          }
          const goOn = (text) => {
            // A message the user sent meanwhile already takes the turn further.
            if (!pendingInput.size) write(userMessage([{ type: 'text', text }], randomUUID()))
          }
          if (!failure && !turn.cancelled && recovery.resume(msg, goOn)) {
            meter.segment(msg)
            activity.interrupt()
            partial = errorLine = ''
            emitted = false
            return
          }
          if (!failure && !turn.cancelled && waiting.take(msg)) {
            if (!emitted) this.text(s, msg.result)
            emitted = true
            return
          }
          conclude(msg)
        }
      }
      const conclude = (msg) => {
        if (ended || result) return
        if (msg.stop_reason === 'refusal') notices.refusal(errorLine)
        else if (!lostConnection(msg)) this.text(s, errorLine)
        delete turn.steer
        stopCalls()
        result = msg
        if (
          turn.signature &&
          !failure &&
          !turn.cancelled &&
          !control.size &&
          !calls.size &&
          msg.session_id === guestID(s) &&
          msg.subtype === 'success' &&
          !msg.is_error &&
          turn.until > Date.now() &&
          proc.exitCode === null &&
          proc.stdin.writable &&
          !proc.killed
        ) {
          // The kept process must be quiet, so the answer comes first.
          void readContext(s, asks, 1500).then(() => {
            if (ended) return
            if (!late) return settle(0, true)
            proc.stdin.end()
            clearTimeout(timer)
            timer = setTimeout(stop, 5000)
          })
          return
        }
        // The CLI answers what was asked before its input ended, so nobody waits for it.
        if (!msg.is_error) void readContext(s, asks)
        proc.stdin.end()
        clearTimeout(timer)
        timer = setTimeout(stop, 5000)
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
        turn.started?.()
        if (turn.cancelled || failure || ended || !line.trim()) return
        if (result) {
          if (!asks.hear(line)) late = true
          return
        }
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
        stopCalls()
        ended = true
        delete turn.steer
        if (s.guest === asks) delete s.guest
        asks.close()
        clearTimeout(timer)
        recovery.stop()
        waiting.stop()
        this.clear(s)
        notices.close()
        activity.close()
        if (keep) {
          proc.off('close', closed)
          proc.off('error', startup)
          proc.stdin.off('error', inputError)
          lines.off('error', outputError)
          lines.off('line', lineHandler)
          this.park(s, turn, proc, lines)
        }
        const stopReason = stopOf(result, recovery.reply, code)
        const done = stopReason !== null
        // The CLI already has what was said, even when the turn did not finish.
        const held = replies.end(done)
        if (held && turn.notes) s.notes = turn.notes
        if (held) delete turn.untell
        const kept = held || s.used
        if (turn.cancelled) meter.stopped()
        if (kept && (!done || turn.cancelled || failure))
          try {
            this.remember(s)
          } catch {
            // The next turn that finishes saves it.
          }
        if (turn.cancelled) return resolve({ stopReason: 'cancelled' })
        if (failure) return reject(failure)
        if (!done) {
          if (s.from && /No message found/.test(JSON.stringify(result?.errors ?? '')))
            return reject(new UserError('虚拟机里已经没有这条回复，请从更新的回复分出对话。'))
          return reject(unfinished(result, recovery.count))
        }
        if (result.session_id && result.session_id !== guestID(s))
          return reject(new UserError('隔离引擎会话编号不一致'))
        const reply = meter.finish(result)
        try {
          this.remember(s)
        } catch {
          return reject(new UserError('无法保存会话索引，请检查本地目录权限'))
        }
        if (!emitted && stopReason !== 'refusal') this.text(s, result.result)
        resolve({ ...reply, stopReason })
      }
      proc.once('error', startup)
      proc.stdin.on('error', inputError)
      proc.stderr.resume()
      lines.on('error', outputError)
      lines.on('line', lineHandler)
      proc.once('close', closed)
      const userMessage = (input, uuid, priority) => ({
        type: 'user',
        session_id: guestID(s),
        parent_tool_use_id: null,
        uuid,
        ...(priority ? { priority } : {}),
        message: { role: 'user', content: input },
      })
      const sendPrompt = () => {
        s.guest = asks
        const saving = this.saving ?? savingSettings()
        // As in Kite's own chats with Claude. A CLI that does not know it answers with an error.
        if (turn.thoughts && !reuse)
          write({
            type: 'control_request',
            request_id: randomUUID(),
            request: {
              subtype: 'apply_flag_settings',
              settings: {
                showThinkingSummaries: true,
                ...saving,
                env: { ...planSettings.env, ...saving.env },
              },
            },
          })
        write(userMessage(content, randomUUID()))
        turn.steer = (input) => {
          if (
            s.turn !== turn ||
            ended ||
            result ||
            failure ||
            turn.cancelled ||
            !proc.stdin.writable ||
            proc.killed ||
            proc.exitCode != null
          )
            return false
          const id = randomUUID()
          pendingInput.add(id)
          try {
            write(userMessage(input, id, 'next'))
          } catch (error) {
            pendingInput.delete(id)
            throw error
          }
          return true
        }
      }
      if (!reuse) {
        // What a subagent says comes only when asked for here.
        const sdkMcpServers = services ? [serverName] : []
        const request = {
          subtype: 'initialize',
          hooks: {},
          sdkMcpServers,
          forwardSubagentText: true,
          agentProgressSummaries: true,
        }
        if (init) write({ type: 'control_request', request_id: init, request })
        else {
          const { subtype, ...more } = request
          void asks
            .ask(subtype, more, 60_000)
            .then((answer) => learnCommands(this, s, answer?.commands))
        }
      }
      if (services && !reuse) {
        clearTimeout(timer)
        timer = setTimeout(() => fail('工作台工具启动超时，请检查客户端版本'), 15000)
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
