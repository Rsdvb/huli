// What can be done to a session from the phone, by the desktop's menu rules: retry or stop it, pin,
// rename, mark unread, mute, move to a folder, fork, open its pull request, copy its resume
// command, archive it (asking first when work runs, with Undo after) or restore it, and delete it
// through the desktop's dialog. The list, the archive and search each offer their part of it, as
// the system's context menu on a long press (`menu`).
//
// A session of another computer than the active one (全部电脑) goes through that computer's own
// light link (`linkFor`); what needs the active computer's full link, deleting and forking, is
// left out of its menu.

import { binnedOne } from '../recycleBin'
import { shareSessionMarkdown } from '../sessionExport'
import { useState, type ReactNode } from 'react'
import { Alert } from 'react-native'
import type { SessionSummary } from '@shared/agent-host'
import { BOARD_STATUSES, type BoardStatus } from '@shared/session-board'
import type { HostLink } from '@shared/remote/link'
import { call, sessionFolder } from '../git'
import { fleetLink } from '../fleet'
import { entryShownOnPhone, maySession, useAgents, useComputerId, useMaybeLink } from '../host'
import { muteHint, muteSession, sessionMuted } from '../push/muted'
import { errorText, sessionTitle } from '../sessions'
import {
  canRetry,
  isRunning,
  resumeCommand,
  sessionPullRequests,
  workItems,
  workLabel,
} from '../sessionMenu'
import { haptic } from '../ui/haptics'
import { afterMenu, joinGroups, type MenuNode } from '../ui/menu'
import { openMenuSheet } from '../ui/MenuSheet'
import { showNotice } from '../ui/NoticeBar'
import { copyText } from '../ui/session/feedback'
import { DeleteSessionDialog } from './DeleteSessionDialog'
import { RenameDialog } from './RenameDialog'
import { ShareSheet, canShare } from './ShareSheet'
import { openUrl } from '../system/openUrl'
import { BOARD_ICON, BOARD_LABEL, boardStatusOf } from '../board'
import { planReturns, snoozePresets } from '@shared/session-tidy'
import { PRESET_LABEL, laterTimes, restoreTidy } from '../tidy'
import { momentText } from '../ui/session/format'
import { openSession } from '../openSession'

export type ActionsPlace = 'list' | 'archive' | 'session'

/** What a list adds to a session's menu: its folders, forking and selecting. */
export interface MenuExtras {
  /** 移到文件夹's submenu, built by `moveToFolderNodes`; none on a computer without folders. */
  folders?: MenuNode[]
  /** Forks the whole session; none when its agent cannot. */
  fork?: () => void
  /** Starts selecting with this session. */
  select?: () => void
}

export interface SessionActions {
  /** Opens the session's menu as a sheet, where no context menu can be shown. */
  open(summary: SessionSummary): void
  /** The session's menu, for a context menu. */
  menu(summary: SessionSummary, extras?: MenuExtras): MenuNode[]
  /** The swipe actions: each at once, with a haptic for how it went. */
  togglePin(summary: SessionSummary): void
  /** Asks first when work of its runs, then archives with Undo. */
  archive(summary: SessionSummary): void
  restore(summary: SessionSummary): void
  rename(summary: SessionSummary): void
  toggleUnread(summary: SessionSummary): void
  retry(summary: SessionSummary): void
  stop(summary: SessionSummary): void
  /** Huli: moves it to a column of the user's task board. */
  setBoard(summary: SessionSummary, status: BoardStatus): void
  /** Huli: snoozes it until a time or its plan's reset, with Undo (会话整理). */
  snooze(summary: SessionSummary, until: number | 'reset'): void
  /** Huli: settles it out of the list with Undo, or brings it back. */
  settle(summary: SessionSummary, settled: boolean): void
  /** Huli: brings a snoozed session back now. */
  wake(summary: SessionSummary): void
  /** Huli: 永不收起: the settings' rules never settle it. */
  setNeverSettle(summary: SessionSummary, never: boolean): void
  /** Mutes or unmutes its notifications, on its computer when that keeps mutes. */
  toggleMute(summary: SessionSummary, on: boolean): void
  copyResume(summary: SessionSummary): void
  copySessionId(summary: SessionSummary): void
  /** Huli: 分享为 Markdown: the whole session as one Markdown file, in the share sheet. */
  shareMarkdown(summary: SessionSummary): void
  /** Its resume command, or null for an agent without one. */
  resumeOf(summary: SessionSummary): string | null
  /** Asks with the desktop's dialog, then deletes; refused while a turn runs. */
  remove(summary: SessionSummary): void
  /** Renders the dialogs; put it anywhere in the screen. */
  element: ReactNode
}

export function useSessionActions(
  place: ActionsPlace,
  /** After the session was archived, restored or deleted, as a session screen leaves then. */
  onGone?: () => void,
  /** The computer a session is on, for a list that holds more than the active one's (全部电脑). */
  computerOf?: (summary: SessionSummary) => string | undefined,
): SessionActions {
  const active = useMaybeLink()
  const activeId = useComputerId()
  // Huli: the active computer's agents, whose plans say when 额度恢复后 is.
  const agents = useAgents()
  const [target, setTarget] = useState<SessionSummary | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [deleting, setDeleting] = useState<SessionSummary | null>(null)
  const [sharing, setSharing] = useState<SessionSummary | null>(null)

  /** The computer of a session that is not on the active one. */
  const elsewhere = (s: SessionSummary): string | undefined => {
    const computer = computerOf?.(s)
    return computer === activeId ? undefined : computer
  }
  /** The session's computer's link: another computer's own, else the active one's. */
  const linkOf = (s: SessionSummary): HostLink | null => {
    const other = elsewhere(s)
    return other === undefined ? active : fleetLink(other)
  }
  const onActive = (s: SessionSummary) => elsewhere(s) === undefined
  /** Huli: whether its computer takes this from the phone, which may be a guest's there. */
  const may = (s: SessionSummary, method: string) => maySession(s, method, elsewhere(s))

  const run = (
    s: SessionSummary,
    failed: string,
    request: (link: HostLink) => Promise<unknown>,
    after?: () => void,
  ) => {
    const link = linkOf(s)
    if (!link) {
      haptic.warning()
      Alert.alert(failed, '现在连不上这个会话所在的电脑。')
      return
    }
    request(link).then(
      () => {
        haptic.success()
        after?.()
      },
      (error: unknown) => {
        haptic.warning()
        Alert.alert(failed, errorText(error))
      },
    )
  }

  const archiveNow = (s: SessionSummary) =>
    run(
      s,
      '没能归档',
      (link) => link.request('sessions.archive', { sessionId: s.id }),
      () => {
        onGone?.()
        showNotice({
          text: `已归档“${sessionTitle(s)}”`,
          ms: 5000,
          action: {
            label: '撤销',
            onPress: () =>
              void linkOf(s)
                ?.request('sessions.unarchive', { sessionId: s.id })
                .catch((error: unknown) => Alert.alert('没能恢复', errorText(error))),
          },
        })
      },
    )

  // Archiving stops the agent's work and its terminals, so running work is named and confirmed.
  const archive = (s: SessionSummary) => {
    const link = linkOf(s)
    if (!link) return archiveNow(s)
    call(link, 'sessions.runningWork', { sessionIds: [s.id] })
      .then(({ sessions }) => workItems(sessions))
      .catch(() => [])
      .then((items) => {
        if (items.length === 0) return archiveNow(s)
        Alert.alert(
          '停止正在运行的工作并归档？',
          `归档会停止以下内容，撤销也不会恢复：\n\n${items
            .map((item) => `${item.name} · ${workLabel(item)}`)
            .join('\n')}`,
          [
            { text: '取消', style: 'cancel' },
            { text: '停止并归档', style: 'destructive', onPress: () => archiveNow(s) },
          ],
        )
      })
  }

  // Huli: 会话整理. Undo puts back what the session was before, a snooze or a settle.
  const tidyUndo = (s: SessionSummary, change: 'snooze' | 'settle') => {
    const link = linkOf(s)
    if (!link) return
    restoreTidy(link, s, change).catch((error: unknown) =>
      Alert.alert('没能撤销', errorText(error)),
    )
  }

  const snooze = (s: SessionSummary, until: number | 'reset') =>
    run(
      s,
      '没能推迟',
      (link) => link.request('sessions.snooze', { sessionId: s.id, until }),
      () =>
        showNotice({
          text:
            until === 'reset'
              ? `已推迟“${sessionTitle(s)}”，额度恢复后再提醒`
              : `已推迟“${sessionTitle(s)}”，${momentText(until)} 再提醒`,
          ms: 5000,
          action: { label: '撤销', onPress: () => tidyUndo(s, 'snooze') },
        }),
    )

  const settle = (s: SessionSummary, settled: boolean) =>
    run(
      s,
      settled ? '没能收起' : '没能移回列表',
      (link) => link.request('sessions.settle', { sessionId: s.id, settled }),
      settled
        ? () =>
            showNotice({
              text: `已收起“${sessionTitle(s)}”`,
              ms: 5000,
              action: { label: '撤销', onPress: () => tidyUndo(s, 'settle') },
            })
        : undefined,
    )

  const wake = (s: SessionSummary) =>
    run(s, '没能取消推迟', (link) =>
      link.request('sessions.snooze', { sessionId: s.id, until: null }),
    )

  const setNeverSettle = (s: SessionSummary, never: boolean) =>
    run(s, '没能设置', (link) =>
      link.request('sessions.setNeverSettle', { sessionId: s.id, never }),
    )

  const toggleMute = (s: SessionSummary, on: boolean) =>
    muteSession(linkOf(s), s, on).then(
      () => haptic.success(),
      () => {
        haptic.warning()
        showNotice({
          text: on ? '没能静音通知，请再试一次。' : '没能取消静音，请再试一次。',
          tone: 'warning',
        })
      },
    )

  /** 稍后提醒's submenu: the quick times, the plan's reset, more times, and 取消推迟. */
  const snoozeNodes = (s: SessionSummary): MenuNode[] => {
    const now = Date.now()
    const agent = onActive(s) ? agents.get(s.agentId) : undefined
    const reset = planReturns(s, agent, now)
    // Another computer's agents are not known here; that computer says when it cannot.
    const resetKnown = reset !== null || !onActive(s)
    return joinGroups([
      snoozePresets(now).map(({ preset, until }) => ({
        key: `snooze:${preset}`,
        label: PRESET_LABEL[preset],
        subtitle: momentText(until, now),
        onPress: () => snooze(s, until),
      })),
      [
        {
          key: 'snooze:reset',
          label: '额度恢复后',
          subtitle: reset !== null ? momentText(reset, now) : resetKnown ? undefined : '额度没用完',
          disabled: !resetKnown,
          onPress: () => snooze(s, 'reset'),
        },
        {
          key: 'snooze:later',
          label: '更多时间',
          items: laterTimes(now).map((time) => ({
            key: `snooze:${time.key}`,
            label: time.label,
            subtitle: momentText(time.until, now),
            onPress: () => snooze(s, time.until),
          })),
        },
      ],
      s.snooze
        ? [
            {
              key: 'snooze:wake',
              label: '取消推迟',
              onPress: () => wake(s),
            },
          ]
        : [],
    ])
  }

  /** 稍后提醒, 收起 and 永不收起, for a session of the user's own in the list. */
  const tidyNodes = (s: SessionSummary): MenuNode[] => {
    if (
      s.parentId !== null ||
      s.origin !== 'user' ||
      s.archivedAt !== null ||
      !entryShownOnPhone('phone.snooze')
    ) {
      return []
    }
    return [
      {
        key: 'snooze',
        label: '稍后提醒',
        icon: 'alarm',
        ...(s.snooze ? { subtitle: `${momentText(s.snooze.until)} 提醒` } : {}),
        items: snoozeNodes(s),
      },
      s.settled
        ? {
            key: 'unsettle',
            label: '移回列表',
            icon: 'arrow.uturn.backward',
            onPress: () => settle(s, false),
          }
        : {
            key: 'settle',
            label: '收起',
            icon: 'tray.and.arrow.down',
            onPress: () => settle(s, true),
          },
      ...(may(s, 'sessions.setNeverSettle')
        ? [
            {
              key: 'never',
              label: '永不收起',
              icon: 'tray' as const,
              checked: s.neverSettle === true,
              onPress: () => setNeverSettle(s, s.neverSettle !== true),
            },
          ]
        : []),
    ]
  }

  const remove = (s: SessionSummary) =>
    afterMenu(() => {
      if (isRunning(s)) {
        Alert.alert('它正在运行', '先停止这个会话，才能删除。')
        return
      }
      setDeleting(s)
    })

  const rename = (s: SessionSummary) =>
    afterMenu(() => {
      setTarget(s)
      setRenaming(true)
    })

  const resumeOf = (s: SessionSummary) => resumeCommand(s, sessionFolder(s))

  const actions = {
    togglePin: (s: SessionSummary) =>
      run(s, '没能置顶', (link) =>
        link.request('sessions.pin', { sessionId: s.id, pinned: s.pinnedAt === null }),
      ),
    restore: (s: SessionSummary) =>
      run(s, '没能恢复', (link) => link.request('sessions.unarchive', { sessionId: s.id }), onGone),
    toggleUnread: (s: SessionSummary) =>
      run(s, '没能标记', (link) =>
        link.request('sessions.markUnread', { sessionId: s.id, unread: s.attention !== 'unread' }),
      ),
    retry: (s: SessionSummary) =>
      run(s, '没能重试', (link) => link.request('sessions.retry', { sessionId: s.id })),
    stop: (s: SessionSummary) =>
      run(s, '没能停止', (link) => link.request('sessions.cancel', { sessionId: s.id })),
    // Huli: 单独拉出来: a sub-session becomes a top-level session that may start sessions.
    detach: (s: SessionSummary) =>
      run(
        s,
        '没能拉出来',
        (link) => link.request('sessions.detach', { sessionId: s.id }),
        () => showNotice({ text: '已单独拉出来，它下一轮起就能开新会话', tone: 'success' }),
      ),
    setBoard: (s: SessionSummary, status: BoardStatus) =>
      run(s, '没能移动', (link) =>
        link.request('sessions.setBoardStatus', { sessionId: s.id, status }),
      ),
    copyResume: (s: SessionSummary) => {
      const command = resumeOf(s)
      if (!command) return
      void copyText(command).then(() => showNotice({ text: '已复制恢复命令', tone: 'success' }))
    },
    copySessionId: (s: SessionSummary) =>
      void copyText(s.acpSessionId ?? s.id).then(() =>
        showNotice({ text: '已复制会话 ID', tone: 'success' }),
      ),
    shareMarkdown: (s: SessionSummary) => {
      const link = linkOf(s)
      if (!link) {
        haptic.warning()
        Alert.alert('没能分享', '现在连不上这个会话所在的电脑。')
        return
      }
      showNotice({ text: '正在准备 Markdown…', tone: 'info' })
      shareSessionMarkdown(link, s, agents.get(s.agentId)?.name ?? s.agentId).catch(
        (error: unknown) => Alert.alert('没能分享', errorText(error)),
      )
    },
  }

  const menu = (s: SessionSummary, extras: MenuExtras = {}): MenuNode[] => {
    const running = isRunning(s)
    const topLevel = s.parentId === null
    const here = onActive(s)
    const muted = sessionMuted(s.id, s)
    const hint = muteHint(s, muted)
    const prs = sessionPullRequests(s)
    const resume = resumeOf(s)
    // Huli: one the computer's owner shared with the user here is the owner's to arrange.
    if (s.shared) {
      return joinGroups([
        s.shared === 'send' && running
          ? [
              {
                key: 'stop',
                label: '停止',
                icon: 'stop.circle',
                onPress: () => actions.stop(s),
              },
            ]
          : [],
        [
          {
            key: 'share-md',
            label: '分享为 Markdown',
            icon: 'square.and.arrow.up',
            onPress: () => actions.shareMarkdown(s),
          },
        ],
      ])
    }
    if (place === 'archive') {
      return joinGroups([
        [
          {
            key: 'restore',
            label: '恢复到会话列表',
            icon: 'arrow.uturn.backward',
            onPress: () => actions.restore(s),
          },
          { key: 'rename', label: '重命名…', icon: 'pencil', onPress: () => rename(s) },
        ],
        here && !running
          ? [
              {
                key: 'delete',
                label: '删除…',
                icon: 'trash',
                destructive: true,
                onPress: () => remove(s),
              },
            ]
          : [],
      ])
    }
    const state: MenuNode[] = running
      ? [
          {
            key: 'stop',
            label: '停止',
            icon: 'stop',
            destructive: true,
            onPress: () => actions.stop(s),
          },
        ]
      : canRetry(s)
        ? [
            {
              key: 'retry',
              label: '重试',
              icon: 'arrow.clockwise',
              onPress: () => actions.retry(s),
            },
          ]
        : []
    const own: MenuNode[] = [
      { key: 'rename', label: '重命名…', icon: 'pencil', onPress: () => rename(s) },
      ...(topLevel
        ? [
            {
              key: 'pin',
              label: s.pinnedAt !== null ? '取消置顶' : '置顶',
              icon: s.pinnedAt !== null ? ('pin.slash' as const) : ('pin' as const),
              onPress: () => actions.togglePin(s),
            },
          ]
        : []),
      {
        key: 'unread',
        label: s.attention === 'unread' ? '标为已读' : '标为未读',
        icon: s.attention === 'unread' ? 'checkmark.circle' : 'circlebadge',
        onPress: () => actions.toggleUnread(s),
      },
      {
        key: 'mute',
        label: muted ? '取消静音' : '静音通知',
        ...(hint ? { subtitle: hint } : {}),
        icon: muted ? 'bell' : 'bell.slash',
        onPress: () => toggleMute(s, !muted),
      },
    ]
    const board = entryShownOnPhone('phone.boardMenu') ? boardStatusOf(s) : null
    const organize: MenuNode[] = [
      ...(board
        ? [
            {
              key: 'board',
              label: '看板',
              subtitle: BOARD_LABEL[board],
              icon: BOARD_ICON[board].sf,
              items: BOARD_STATUSES.map((status) => ({
                key: `board:${status}`,
                label: BOARD_LABEL[status],
                icon: BOARD_ICON[status].sf,
                checked: status === board,
                onPress: () => actions.setBoard(s, status),
              })),
            },
          ]
        : []),
      ...(topLevel && extras.folders && may(s, 'folders.move')
        ? [{ key: 'move', label: '移到文件夹', icon: 'folder' as const, items: extras.folders }]
        : []),
      // `derived` is absent from computers that cannot take a sub-session out.
      ...(s.origin === 'user' &&
      s.derived !== undefined &&
      s.archivedAt === null &&
      (s.parentId !== null || s.derived) &&
      may(s, 'sessions.detach')
        ? [
            {
              key: 'detach',
              label: '单独拉出来',
              icon: 'arrow.up.left.square' as const,
              onPress: () => actions.detach(s),
            },
          ]
        : []),
      ...(extras.fork && here && may(s, 'sessions.fork')
        ? [
            {
              key: 'fork',
              label: '分叉',
              icon: 'arrow.triangle.branch' as const,
              onPress: extras.fork,
            },
          ]
        : []),
      ...(topLevel
        ? [
            s.archivedAt !== null
              ? {
                  key: 'restore',
                  label: '恢复到会话列表',
                  icon: 'arrow.uturn.backward' as const,
                  onPress: () => actions.restore(s),
                }
              : {
                  key: 'archive',
                  label: '归档',
                  icon: 'archivebox' as const,
                  onPress: () => archive(s),
                },
          ]
        : []),
    ]
    const more: MenuNode[] = [
      ...prs.slice(0, 3).map((p) => ({
        key: `pr:${p.url}`,
        label: `打开 Pull Request #${p.number}`,
        icon: 'arrow.triangle.pull' as const,
        onPress: () => openUrl(p.url),
      })),
      ...(resume
        ? [
            {
              key: 'resume',
              label: '复制恢复命令',
              icon: 'apple.terminal' as const,
              onPress: () => actions.copyResume(s),
            },
          ]
        : []),
      {
        key: 'copy-id',
        label: '复制会话 ID',
        icon: 'doc.on.doc',
        onPress: () => actions.copySessionId(s),
      },
      {
        key: 'share-md',
        label: '分享为 Markdown',
        icon: 'square.and.arrow.up',
        onPress: () => actions.shareMarkdown(s),
      },
      ...(canShare(s) && may(s, 'sessions.share')
        ? [
            {
              key: 'share-guests',
              label: '共享给访客…',
              icon: 'person.2' as const,
              onPress: () => afterMenu(() => setSharing(s)),
            },
          ]
        : []),
    ]
    const end: MenuNode[] = [
      ...(extras.select
        ? [
            {
              key: 'select',
              label: '选择',
              icon: 'checkmark.circle' as const,
              onPress: extras.select,
            },
          ]
        : []),
      { key: 'more', label: '更多', icon: 'ellipsis.circle', items: more },
    ]
    const del: MenuNode[] =
      here && !running
        ? [
            {
              key: 'delete',
              label: '删除…',
              icon: 'trash',
              destructive: true,
              onPress: () => remove(s),
            },
          ]
        : []
    return joinGroups([state, own, tidyNodes(s), organize, end, del])
  }

  const element = (
    <>
      <ShareSheet summary={sharing} linkOf={linkOf} onClose={() => setSharing(null)} />
      <RenameDialog
        visible={renaming && target !== null}
        title={target?.title ?? ''}
        onClose={() => setRenaming(false)}
        onSave={async (title) => {
          const link = target ? linkOf(target) : null
          if (!link || !target) throw new Error('现在连不上这个会话所在的电脑。')
          await link.request('sessions.rename', { sessionId: target.id, title })
        }}
      />
      <DeleteSessionDialog
        summary={deleting}
        visible={deleting !== null}
        onClose={() => setDeleting(null)}
        onArchive={() => {
          const s = deleting
          setDeleting(null)
          if (s) archive(s)
        }}
        onDelete={() => {
          const s = deleting
          setDeleting(null)
          if (s) {
            run(
              s,
              '没能删除',
              (link) => link.request('sessions.delete', { sessionId: s.id }),
              () => {
                onGone?.()
                // Huli: it waits in the recycle bin; 撤销 puts it back.
                binnedOne(linkOf(s), 'session', s.id, sessionTitle(s))
              },
            )
          }
        }}
      />
    </>
  )

  return {
    open: (summary) => openMenuSheet(sessionTitle(summary), menu(summary)),
    menu,
    ...actions,
    snooze,
    settle,
    wake,
    setNeverSettle,
    toggleMute,
    archive,
    rename,
    resumeOf,
    remove,
    element,
  }
}

/** Asks, then forks a whole session on the active computer and opens the new one. */
export function forkSession(link: HostLink | null, summary: SessionSummary): void {
  if (!link) return
  Alert.alert('分叉这个会话？', '新会话会带上目前的整个对话，原来的会话不受影响。', [
    { text: '取消', style: 'cancel' },
    {
      text: '分叉',
      onPress: () =>
        void link.request('sessions.fork', { sessionId: summary.id }).then(
          (made) => {
            haptic.success()
            openSession((made as SessionSummary).id)
          },
          (error: unknown) => Alert.alert('没能分叉', errorText(error)),
        ),
    },
  ])
}
