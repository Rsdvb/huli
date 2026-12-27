import {
  escalates,
  hostMode,
  panelIssue,
  presetChange,
  revokeAll,
  targetChange,
  toggleGrant,
  toggleProgram,
  type HostMode,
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
/** What the computer and the phone both show, in the same words. */
export function controls(s: PanelState, c: PanelChange, zh = true) {
  const label = (cn: string, en: string) => (zh ? cn : en)
  const offline = s.connected
    ? ''
    : label(
        '纸鸢工具未连接，暂时不能开放浏览器和软件。',
        'Kite tools are disconnected, so the browser and apps cannot be allowed.',
      )
  const modeText: Record<HostMode, [string, string]> = {
    strict: [
      label('不访问', 'None'),
      label(
        '只在虚拟机里工作。已共享的项目仍可读写。',
        'Works inside the VM only. Shared projects stay available.',
      ),
    ],
    smart: [
      label('部分访问', 'Limited'),
      label('只开放下面打开的项目。', 'Only what is switched on below.'),
    ],
    full: [
      label('完全访问', 'Full'),
      label(
        '和直接在这台电脑上运行的 Claude 一样：可以读写任何文件和凭据、运行命令、使用浏览器和软件、连接其他机器，不再逐次询问。',
        'The same as a Claude running on this computer. Any file or credential, commands, the browser and apps, every Kite tool and other machines, without asking each time.',
      ),
    ],
  }
  const mode = hostMode(c)
  const modes: Control[] = (['strict', 'smart', 'full'] as const).map((id) => ({
    id,
    title: modeText[id][0],
    note: modeText[id][1],
    selected: id === mode,
    // It would grant nothing, so a press would look ignored.
    disabled: id === 'smart' && !s.connected && id !== mode,
    next: id === mode ? c : presetChange(s, c, id),
  }))
  const reviewText = [
    [
      label('按需询问', 'Ask'),
      label('需要授权的操作由你逐次确认。', 'You confirm each action that needs approval.'),
    ],
    [
      label('自动审查', 'Auto review'),
      label(
        '由模型判断是否放行，只在本次对话有效。需要当前模型和账号支持。',
        'The model decides, for this chat only. Requires support from the model and account.',
      ),
    ],
    [
      label('自动允许', 'Allow'),
      label('虚拟机里的常用工具不再询问。', 'Common tools inside the VM run without asking.'),
    ],
  ]
  const reviews: Control[] = reviewText.map(([title, note], i) => {
    const flags = (c.flags & ~1) | (i === 2 ? 1 : 0)
    return {
      id: 'review-' + i,
      title: title!,
      note:
        i === 1 && s.legacy
          ? label('更新电脑端后可用自动审查。', 'Update the host for auto review.')
          : note,
      disabled: i === 1 && !!s.legacy,
      selected: i === (c.flags & 1 ? 2 : c.autoReview ? 1 : 0),
      next: {
        ...c,
        flags,
        autoReview: i === 1 ? true : undefined,
        remember: !!flags && c.remember,
      },
    }
  })
  const grant = (bit: number, title: string, note: string, disabled = false): Control => ({
    id: String(bit),
    title,
    note,
    disabled,
    selected: !!(c.flags & bit),
    next: toggleGrant(c, bit),
  })
  const away = (bit: number) => !s.connected && !(c.flags & bit)
  const browser = grant(
    8,
    label('本机浏览器', 'Host browser'),
    label(
      '操作纸鸢里的浏览器。虚拟机浏览器不受影响。',
      'Operate the browser in Kite. The VM browser is not affected.',
    ),
    away(8),
  )
  const apps = grant(
    16,
    label('本机软件', 'Host apps'),
    label('查看并操作所选软件的窗口。', 'See and operate the windows of chosen apps.'),
    away(16),
  )
  const guest = s.targets.find((t) => t.id === c.target)?.guest
  const ssh = grant(
    2,
    label('连接时不再询问', 'Connect without asking'),
    guest
      ? label('使用虚拟机里的密钥。', 'Uses the key inside the VM.')
      : label('使用这台电脑上的 SSH 身份。', 'Uses this computer’s SSH identity.'),
    !c.target,
  )
  const programs: Control[] =
    c.flags & 16
      ? [
          {
            id: 'all',
            title: label('全部软件', 'All apps'),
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
  const targets: Control[] = [{ id: '', name: label('不连接', 'None') }, ...s.targets].map((t) => ({
    id: t.id,
    title: t.name,
    selected: t.id === c.target,
    next: targetChange(c, t.id),
  }))
  const remember: Control = {
    id: 'remember',
    title: label('记住授权', 'Remember access'),
    note: !c.flags
      ? label('选择一项权限后可以记住。', 'Choose something to allow first.')
      : c.autoReview
        ? label(
            '下次打开此项目仍然有效，自动审查除外。仅限这台电脑和当前账号。',
            'Applies the next time you open this project, except auto review. This computer and account only.',
          )
        : label(
            '下次打开此项目仍然有效。仅限这台电脑和当前账号。',
            'Applies the next time you open this project. This computer and account only.',
          ),
    selected: c.remember,
    disabled: !c.flags && !c.remember,
    next: { ...c, remember: !c.remember },
  }
  const issue = panelIssue(s, c)
  const hints = {
    app: label('请选择要开放的软件，或关闭「本机软件」。', 'Choose an app, or turn off host apps.'),
    target: label('请重新选择 SSH 目标。', 'Select the SSH target again.'),
    login: label(
      '请填写 SSH 用户名，以小写字母或下划线开头，最多 32 个字符。',
      'Enter an SSH username starting with a lowercase letter or underscore, up to 32 characters.',
    ),
    connection: label(
      '纸鸢工具未连接。请关闭本机浏览器和本机软件，或重新连接后再保存。',
      'Kite tools are disconnected. Turn off the browser and apps, or reconnect before saving.',
    ),
    remember: label('请先选择要记住的权限。', 'Choose something to remember first.'),
  }
  // The access in words, for the difference between what holds now and the draft.
  const names = (x: PanelChange) => {
    const target = s.targets.find((t) => t.id === x.target)
    return [
      ...(x.flags & 1 ? [label('虚拟机内自动允许', 'Allow tools inside the VM')] : []),
      ...(x.autoReview ? [label('虚拟机内自动审查', 'Auto review inside the VM')] : []),
      ...(x.flags & 4
        ? [label('运行 ', 'Run ') + s.host + label(' 命令并读写文件', ' commands and change files')]
        : []),
      ...(x.flags & 8 ? [browser.title] : []),
      ...(x.flags & 16
        ? x.all
          ? [label('全部本机软件', 'All host apps')]
          : x.apps.map((id) => s.programs.find((p) => p.id === id)?.name ?? id.slice(0, 6))
        : []),
      ...(target
        ? [
            (x.flags & 2 ? 'SSH · ' : label('SSH（每次询问） · ', 'SSH (ask each time) · ')) +
              (target.guest && x.login ? x.login + '@' : '') +
              target.name,
          ]
        : []),
    ]
  }
  const before = names(s)
  const after = names(c)
  return {
    mode,
    modes,
    modeHint: modeText[mode][1],
    reviews,
    reviewHint: reviews.find((r) => r.selected)!.note!,
    browser,
    apps,
    ssh,
    programs,
    targets,
    guest,
    remember,
    revoke: revokeAll(s),
    /** Anything there is to take back. */
    granted: !!(s.flags || s.autoReview || s.target || s.remember || s.savedTarget || s.damaged),
    needsReview: escalates(s, c),
    review: {
      added: after.filter((n) => !before.includes(n)),
      removed: before.filter((n) => !after.includes(n)),
      kept: after.filter((n) => before.includes(n)),
      lasts: c.remember
        ? label(
            '记住授权，下次打开此项目仍然有效',
            'Remembered for the next time you open this project',
          )
        : label('仅本次对话有效', 'This chat only'),
      warning: c.flags & 4 ? modeText.full[1] : '',
    },
    blockedReason: issue ? hints[issue] : '',
    collection: s.collection
      ? label(
          '这是项目总目录，虚拟机使用独立工作区，不会共享整个目录。',
          'This is a project collection. The VM uses a separate workspace and does not share the whole folder.',
        )
      : '',
    offline,
    damaged: s.damaged
      ? label(
          '已记住的授权无法读取，目前按未授权处理。保存后会清除旧记录。',
          'The remembered access could not be read, so nothing is allowed now. Saving clears it.',
        )
      : '',
    pending: s.savedTarget
      ? label(
          '之前记住的 SSH 目标需要重新选择，否则保存后会失效。',
          'Select the remembered SSH target again, or saving will clear it.',
        )
      : '',
    appsHint: label('最多选 16 个。重新打开可刷新列表。', 'Up to 16. Reopen to refresh the list.'),
    sshHint: label(
      '没有找到可用的 SSH 配置或在线的 Tailscale 设备。',
      'No SSH profiles or online Tailscale devices found.',
    ),
  }
}
