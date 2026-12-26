import {
  panelBits,
  panelIssue,
  presetChange,
  targetChange,
  toggleGrant,
  toggleProgram,
  type PanelChange,
  type PanelState,
} from './isolation-panel'

export type Control = {
  id: string
  title: string
  note?: string
  selected: boolean
  disabled?: boolean
  next: PanelChange
}
export function controls(s: PanelState, c: PanelChange, zh = true) {
  const label = (cn: string, en: string) => (zh ? cn : en)
  const modes = (['strict', 'smart', 'full'] as const).map((key, i) => {
    const next = presetChange(s, c, key)
    return {
      id: key,
      title: [
        label('严格隔离', 'Isolated'),
        label('受控访问', 'Controlled access'),
        label('完全访问本机', 'Full host access'),
      ][i],
      next,
      selected:
        key === 'strict'
          ? !c.flags && !c.autoReview && !c.target
          : key === 'full'
            ? !!(c.flags & 4)
            : !(c.flags & 4) && !!(c.flags || c.autoReview || c.target),
    }
  })
  const reviews: Control[] = [
    label('按需询问', 'Ask as needed'),
    label('自动审查', 'Auto review'),
    label('完全访问', 'Full access'),
  ].map((title, i) => {
    const flags = (c.flags & ~1) | (i === 2 ? 1 : 0)
    return {
      id: 'review-' + i,
      disabled: i === 1 && !!s.legacy,
      title,
      selected: i === (c.flags & 1 ? 2 : c.autoReview ? 1 : 0),
      next: {
        ...c,
        flags,
        autoReview: i === 1 ? true : undefined,
        remember: !!flags && c.remember,
      },
    }
  })
  const reviewHint = c.autoReview
    ? label(
        '仅本次会话。自动审查需要虚拟机里的 Claude Code、模型和账号支持。',
        'Session only. Requires support from Claude Code, the model and account.',
      )
    : c.flags & 1
      ? label(
          '自动允许虚拟机内常用工具。本机操作仍按下方授权执行。',
          'Auto-approve supported VM tools. Host access is separate.',
        )
      : label('需要授权时由你确认。', 'Confirm requests when prompted.')
  const collection = s.collection
    ? label(
        '当前是项目总目录。虚拟机使用独立工作区，不会共享整个目录。本机命令可以访问工作区外的文件。',
        'The VM uses a separate workspace for this project collection. Host commands can still reach other files.',
      )
    : ''
  const titles = [
    label('虚拟机内工具', 'VM tools'),
    label('本机浏览器', 'Host browser'),
    label('控制本机软件', 'Control host apps'),
    s.host + label(' 本机命令', ' commands'),
    label('允许使用所选 SSH 目标', 'Allow selected SSH target'),
  ]
  const notes = [
    label('允许在虚拟机内自动使用工具。', 'Automatically use tools inside this VM.'),
    label(
      '可操作纸鸢的本机浏览器。虚拟机浏览器仍单独隔离。',
      'Use the host browser. The VM browser stays separate.',
    ),
    label('允许查看和操作选中软件的窗口。', 'Read and interact with the selected windows.'),
    label(
      '可访问项目外的文件和凭据，也能操作未勾选的软件。',
      'Can access files and credentials outside this project and control other apps.',
    ),
    label(
      '关闭时每次连接仍需确认。宿主机 SSH 使用电脑上的身份，VM SSH 使用虚拟机密钥。',
      'When off, confirm each connection. Host SSH uses the computer’s identity. VM SSH uses VM keys.',
    ),
  ]
  const permissions: Control[] = panelBits.map((bit, i) => ({
    id: String(bit),
    title: titles[i],
    note: notes[i],
    next: toggleGrant(c, bit),
    selected: !!(c.flags & bit),
    disabled: bit === 2 ? !c.target : !!(bit & 24) && !s.connected && !(c.flags & bit),
  }))
  const programs: Control[] =
    c.flags & 16
      ? [
          {
            id: 'all',
            title: label('允许所有可控软件', 'Allow all supported apps'),
            selected: c.all,
            next: { ...c, all: !c.all, apps: [] },
          },
          ...(c.all
            ? []
            : s.programs.map((p) => ({
                id: p.id,
                title: p.name,
                selected: c.apps.includes(p.id),
                next: toggleProgram(c, p.id),
                disabled: c.apps.length >= 16 && !c.apps.includes(p.id),
              }))),
        ]
      : []
  const targets: Control[] = [{ id: '', name: label('不连接', 'No target') }, ...s.targets].map(
    (t) => ({ id: t.id, title: t.name, selected: t.id === c.target, next: targetChange(c, t.id) }),
  )
  const remember: Control = {
    id: 'remember',
    title: label('永久记住此授权', 'Remember access'),
    note: label(
      '仅限这台电脑上的当前环境、账号和项目。自动审查只在本次会话生效。关闭并保存会清除已记住的授权。',
      'Only for this computer, VM, account and project. Saving with this off clears stored grants.',
    ),
    selected: c.remember,
    disabled: !c.flags && !c.remember,
    next: { ...c, remember: !c.remember },
  }
  const guest = s.targets.find((t) => t.id === c.target)?.guest
  const issue = panelIssue(s, c)
  const hints = {
    app: label(
      '请选择要控制的软件，或关闭“控制本机软件”。',
      'Select an app or turn off host app control.',
    ),
    target: label('请重新选择 SSH 目标。', 'Select the SSH target again.'),
    login: label(
      '请填写 SSH 用户名，以小写字母或下划线开头，最多 32 个字符。',
      'Enter an SSH username starting with a lowercase letter or underscore, up to 32 characters.',
    ),
    connection: label(
      '请重新连接纸鸢工具，或关闭本机浏览器和软件控制。',
      'Reconnect the host tools or turn off host browser and app control.',
    ),
    remember: label(
      '请关闭永久授权，或选择要记住的权限。',
      'Turn off persistent access or select a permission to remember.',
    ),
  }
  const summary = [
    s.account + ' · ' + s.project,
    ...(collection ? [collection] : []),
    label('虚拟机内审批 · ', 'VM review · ') + reviews.find((r) => r.selected)?.title,
    reviewHint,
    ...permissions
      .slice(1)
      .filter((p) => p.selected)
      .map((p) => p.title),
    ...programs.filter((p) => p.selected).map((p) => p.title),
    ...(c.target ? [(guest ? c.login + '@' : '') + targets.find((t) => t.selected)?.title] : []),
    !c.flags && !c.autoReview
      ? label('撤销工具授权', 'Revoke tool access')
      : c.remember
        ? label('永久授权', 'Persistent access')
        : label('仅本次会话', 'This session only'),
  ]
  if (c.flags & 4) summary.push(notes[3])
  if (s.remember && (!c.remember || s.savedTarget))
    summary.push(
      label('将替换或清除原有的永久授权。', 'Previous saved grants will be replaced or removed.'),
    )
  return {
    hostHint:
      c.flags & 4
        ? notes[3]
        : c.flags & 24
          ? label(
              '本机浏览器和软件按下方开关授权。SSH 连接需单独选择。',
              'Host browser and app access follow the switches below. Configure SSH separately.',
            )
          : label('本机命令、软件和浏览器均未授权。', 'Host commands, apps and browser are off.'),
    reviews,
    reviewHint,
    collection,
    permissions,
    blockedReason: issue ? hints[issue] : '',
    programs,
    modes,
    targets,
    guest,
    remember,
    summary,
    offline: s.connected
      ? ''
      : label(
          '纸鸢工具未连接，浏览器和软件控制暂不可用。',
          'Host tools are disconnected. Browser and app control are unavailable.',
        ),
    pending: s.savedTarget
      ? label(
          '已记住的 SSH 目标未连接。保存前请重新选择，否则会清除该授权。',
          'Reselect the saved SSH target before saving to keep its grant.',
        )
      : '',
    appsHint: label(
      '最多选择 16 个软件。重新打开面板可刷新。',
      'Choose up to 16 running apps. Reopen to refresh.',
    ),
    sshHint: label(
      '未发现可用的 SSH 配置或在线的 Tailscale 设备。',
      'No SSH profiles or online Tailscale devices found.',
    ),
  }
}
