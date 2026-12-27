import { randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import { hostLabel, panelHelper, parseAccess } from './direct-ssh.mjs'
import { resolveHost } from './host-ssh.mjs'

// The same words as the panel: nothing, some or all of this computer.
export function accessText(s) {
  const grant = s.access
  const labels = [
    grant?.vm && '虚拟机内自动允许',
    s.autoReview && '虚拟机内自动审查（仅本次对话）',
    grant?.windows && hostLabel + ' 命令和文件',
    grant?.browser && '本机浏览器',
    grant?.apps &&
      (grant.apps === '*' ? '全部本机软件' : grant.apps.split(',').length + ' 个指定软件'),
    grant?.ssh && grant.ssh === s.direct && '当前 SSH 目标',
  ].filter(Boolean)
  const savedSSH = grant?.ticket && grant.target !== '-' && (!grant.ssh || grant.ssh !== s.direct)
  const mode = grant?.windows
    ? '完全访问本机'
    : grant?.browser || grant?.apps
      ? '部分访问本机'
      : '不访问本机'
  return [
    mode + '。',
    labels.length
      ? '已允许 ' +
        labels.join('、') +
        '，' +
        (grant?.ticket ? '已为此项目记住。' : '仅本次对话有效。')
      : '',
    s.direct && grant?.ssh !== s.direct ? 'SSH 目标已选，每次连接需确认。' : '',
    savedSSH ? '已记住的 SSH 权限在选回原目标后生效。' : '',
    grant?.windows ? '可按原路径处理文件，包括项目以外的文件和凭据。' : '',
    s.local ? '' : '纸鸢工具未连接，本机浏览器和软件不可用。',
    labels.length || savedSSH
      ? '在输入框旁的「隔离权限」中修改，或发送 /access off 全部撤销。'
      : '在输入框旁的「隔离权限」中修改，或发送 /access。',
  ].join('')
}

// Kite's window or a paired device requests this for a chat of its own, a guest's device too.
// The IPC never carries keys, native receipts, project paths or executable paths.
export async function accessPanel(bridge, s, p, ops) {
  const {
    check,
    selectAccount,
    projectPath,
    accessScope,
    destination,
    ticketAt,
    saveTicket,
    directoryID,
  } = ops
  const stale = '授权范围已改变，请重新打开权限设置。'
  check(bridge.hostAvailable, '当前引擎不支持宿主机授权，请在电脑端检查隔离引擎。')
  check(!s.turn && p.choice === s.choice, stale)
  const account = selectAccount(bridge.profile, s.choice, s.hint)
  check(!account.shared, '共用虚拟机不支持宿主机授权，请使用独立环境。')
  const dir = projectPath(s.dir, account.profile, bridge.runtime, bridge.collection)
  const scope = accessScope(account, dir)
  // An unreadable grant counts as none, so the owner can still replace it here.
  let damaged = false
  const readable = (error) => {
    if (!error?.damaged) throw error
    damaged = true
    return null
  }
  const saved = () => {
    try {
      return ticketAt(bridge.runtime, scope)
    } catch (error) {
      return readable(error)
    }
  }
  const ticket = saved()
  const initial = s.direct
  const turn = (s.turn = { cancelled: false, abort: new AbortController() })
  const signal = turn.abort.signal
  const verify = () => {
    signal.throwIfAborted()
    const current = selectAccount(bridge.profile, p.choice, account.profile)
    check(
      !current.shared &&
        s.choice === p.choice &&
        s.direct === initial &&
        bridge.sessions.get(s.id) === s &&
        scope ===
          accessScope(
            current,
            projectPath(s.dir, current.profile, bridge.runtime, bridge.collection),
          ) &&
        saved() === ticket,
      stale,
    )
  }
  try {
    await bridge.refreshAccess(s, account, dir, signal).catch(readable)
    if (damaged) {
      delete s.access
      delete s.autoReview
    }
    verify()
    let held = ticket
    const { change, inventory } = p
    const section = inventory?.section
    const view = s.panel
    const lookup = ops.lookup ?? panelHelper
    check(
      inventory === undefined ||
        (!change && (inventory === 'summary' || section === 'programs' || section === 'targets')),
      stale,
    )
    const verifyView = () =>
      check(
        view &&
          s.panel === view &&
          view.revision === (change ?? inventory)?.revision &&
          view.scope === scope &&
          view.direct === initial &&
          view.ticket === ticket &&
          view.access === s.access &&
          Date.now() < view.until,
        stale,
      )
    let programs = [],
      rows = [],
      pendingLists = []
    if (change !== undefined || section) {
      verifyView()
      ;({ programs, rows, pendingLists } = view)
    }
    if (change === undefined) {
      // Older clients receive both lists. New clients fetch just the list being
      // opened. Keep the snapshot and its deadline so SSH indices never shift.
      if (section) check(pendingLists.includes(section), stale)
      const quick = inventory === 'summary'
      const loadApps = s.local && (!inventory || section === 'programs')
      const loadTargets = !inventory || section === 'targets'
      const [apps, targets] = await Promise.all([
        loadApps ? lookup('--access-apps', signal).catch(() => null) : '',
        loadTargets ? lookup('targets', signal).catch(() => null) : rows,
      ])
      verify()
      if (section) {
        verifyView()
        check(apps !== null && targets !== null, '读取列表失败，请检查电脑端连接后重试。')
        pendingLists = pendingLists.filter((k) => k !== section)
      }
      if (quick) pendingLists = s.local ? ['programs', 'targets'] : ['targets']
      if (section !== 'targets') {
        const list = new Map()
        for (const line of (apps ?? '').split(/\r?\n/)) {
          const [id, name] = line.split('\t')
          if (/^[a-f0-9]{64}$/.test(id) && name && name.length <= 255) list.set(id, name)
        }
        if (s.access?.apps && s.access.apps !== '*')
          for (const id of s.access.apps.split(','))
            if (!list.has(id)) list.set(id, quick ? '已授权 · 未读取名称' : '已授权 · 未运行')
        programs = [...list].map(([id, name]) => ({ id, name: name + ' · ' + id.slice(0, 6) }))
      }
      rows = targets ?? []
    } else {
      const { flags, all, apps, target, remember, login } = change
      check(
        Number.isInteger(flags) &&
          flags >= 0 &&
          flags <= 31 &&
          (change.autoReview === undefined || (change.autoReview === true && !(flags & 1))) &&
          (!remember || flags !== 0) &&
          typeof remember === 'boolean' &&
          typeof all === 'boolean' &&
          typeof target === 'string' &&
          Array.isArray(apps) &&
          apps.length <= 16 &&
          new Set(apps).size === apps.length &&
          apps.every((id) => programs.some((a) => a.id === id)) &&
          !!(flags & 16) === (all || apps.length > 0) &&
          !(all && apps.length) &&
          (!(flags & 24) || s.local) &&
          (!(flags & 2) || target) &&
          (target !== 'current' || initial),
        '请检查授权范围和纸鸢工具连接。',
      )
      let direct = target === 'current' ? initial : undefined
      if (target && target !== 'current') {
        check(/^(0|[1-9]\d{0,3})$/.test(target) && rows[+target], '请重新选择目标。')
        const vm = !rows[+target].target
        check(
          !vm || (typeof login === 'string' && /^[a-z_][\w.-]{0,31}$/.test(login)),
          '请填写 SSH 用户名。',
        )
        const choice = await resolveHost(
          rows,
          vm ? target + '\t' + login + '\t22\tid_ed25519' : target,
        )
        check(choice?.target, '身份不可用，请检查 SSH 配置和已知主机。')
        const t = choice.target
        direct = {
          target: t,
          stamp: choice.stamp,
          selectedRoute: choice.route,
          address: t.user + '@' + t.host + ':' + t.port,
          choice: s.choice,
          identity: directoryID(dir),
        }
      }
      const selected = all ? '*' : apps.join(',') || '-'
      const payload = 'v2 ' + flags + ' ' + (flags & 2 ? destination(direct) : '-') + ' ' + selected
      const grant = flags ? parseAccess(payload) : undefined
      let next
      if (flags && remember) {
        next = await panelHelper('--save-access', signal, scope + '\n' + payload + '\n')
        check(/^[a-zA-Z0-9+/]{20,8000}={0,2}$/.test(next), '保存授权失败。')
      }
      verify()
      verifyView()
      bridge.dropIdle(s)
      saveTicket(bridge.runtime, scope, next)
      held = next
      damaged = false
      s.direct = direct
      s.autoReview = change.autoReview ? { scope, ticket: next } : undefined
      s.access = grant
        ? { ...grant, scope, ticket: next, ssh: grant.ssh ? direct : null }
        : undefined
    }
    const a = s.access
    const revision = section ? view.revision : randomUUID()
    s.panel = {
      scope,
      revision,
      rows,
      programs,
      access: a,
      direct: s.direct,
      ticket: held,
      pendingLists,
      until: section ? view.until : Date.now() + 600000,
    }
    const targets = rows.map((r, i) => ({
      id: String(i),
      name: r.name + ' · ' + r.host + ' · ' + (r.target ? hostLabel + ' SSH' : 'VM SSH'),
      guest: !r.target,
    }))
    if (s.direct)
      targets.unshift({
        id: 'current',
        name: s.direct.address + ' · ' + (s.direct.target.alias ? hostLabel : 'VM'),
        guest: false,
      })
    return {
      revision,
      ...(inventory ? { pendingLists } : {}),
      account: account.name,
      project: basename(dir),
      collection: ops.isCollection(dir, bridge.collection),
      ...(damaged ? { damaged: true } : {}),
      ...(s.autoReview ? { autoReview: true } : {}),
      host: hostLabel,
      connected: !!s.local,
      programs,
      targets,
      target: s.direct ? 'current' : '',
      all: a?.apps === '*',
      apps: a?.apps && a.apps !== '*' ? a.apps.split(',') : [],
      flags:
        (a?.vm ? 1 : 0) |
        (s.direct && a?.ssh === s.direct ? 2 : 0) |
        (a?.windows ? 4 : 0) |
        (a?.browser ? 8 : 0) |
        (a?.apps ? 16 : 0),
      remember: !!a?.ticket,
      savedTarget: !!(a?.ticket && a.target !== '-' && !a.ssh),
    }
  } finally {
    s.turn = null
  }
}
