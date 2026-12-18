// The sidebar with other hosts added: Needs you across the hosts, and each host's heading over
// its Bots, pins and projects, which says whether it is online.

import { memo, useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  Add01Icon,
  Alert02Icon,
  ArrowRight01Icon,
  MoreHorizontalIcon,
} from '@hugeicons/core-free-icons'
import { AnimatePresence } from 'motion/react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from '@renderer/components/ui/context-menu'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@renderer/components/ui/dropdown-menu'
import { Spinner } from '@renderer/components/ui/spinner'
import { prefetchRemoteDesktopHostStatus } from '@renderer/features/remote-desktop/remote-desktop-client'
import { HostIcon, OnlineDot } from '@renderer/features/settings/remote-parts'
import { connectionText, routeName, routeTip } from '@renderer/features/settings/host-text'
import { Glyph } from '@renderer/features/shell/glyph'
import { hostPlatform } from '@renderer/lib/platform'
import { useNow } from '@renderer/lib/use-now'
import { cn } from '@renderer/lib/utils'
import { useConnectionStore } from '@renderer/stores/connection'
import { switchHost } from '@renderer/stores/host-switch'
import { isAway, useOtherHost, type OtherHost } from '@renderer/stores/hosts'
import { hostOfPath } from '@renderer/lib/host-paths'
import {
  findProjectForPath,
  isProjectArchived,
  isSessionInArchivedProject,
  useProjectsStore,
} from '@renderer/stores/projects'
import {
  byActivity,
  hostGroup,
  hostOfSession,
  listedOrigin,
  needsYouSummaries,
  needsYouTree,
  sidebarRows,
  useSessionsStore,
} from '@renderer/stores/sessions'
import { needingTasks, useTasksStore } from '@renderer/stores/tasks'
import { useHostLabel } from './host-label'
import { showsHostAcrossHosts } from './host-pill-model'
import { GroupRenameHints } from './rename-hints'
import { RenameScope } from './rename-scope'
import { RowEnd } from './session-indicator'
import { SessionRow } from './session-row'
import { useIsGroupTabStop } from './tab-stop-store'
import { TaskRow } from './task-row'
import { NeedsYouAllowAll } from './quick-allow'

// Its rows' group, for the rename keys at its end; no project path looks like it.
const NEEDS_YOU_GROUP = 'needs-you'

/**
 * The sessions and tasks on the hosts shown that wait for you or failed, each naming its host; a
 * task stands alone there, without its steps.
 */
export const NeedsYouGroup = memo(function NeedsYouGroup({
  hosts,
  away,
}: {
  hosts: readonly (string | null)[]
  /** Hosts not connected now: what waits on them cannot be answered, so it is left out. */
  away: readonly string[]
}) {
  const { t } = useTranslation('sidebar')
  const projects = useProjectsStore((s) => s.projects)
  // The sessions that need you and their parents, so a sub-session's request lists its root.
  const summaries = useSessionsStore(useShallow((s) => needsYouSummaries(s.byId)))
  const shown = (host: string | null) =>
    hosts.includes(host) && !(host !== null && away.includes(host))
  const tasks = useTasksStore(
    useShallow((s) =>
      needingTasks(s.summaries).filter((task) => {
        if (!shown(hostOfPath(task.projectPath))) return false
        const owner = findProjectForPath(projects, task.projectPath)
        return !(owner && isProjectArchived(owner))
      }),
    ),
  )
  const rows = useMemo(
    () =>
      sidebarRows(
        needsYouTree(Object.fromEntries(summaries.map((x) => [x.id, x]))).filter((node) => {
          const host = hostOfSession(node.summary)
          return (
            hosts.includes(host) &&
            !(host !== null && away.includes(host)) &&
            !isSessionInArchivedProject(node.summary, projects)
          )
        }),
        tasks,
        byActivity,
      ),
    [summaries, hosts, away, tasks, projects],
  )
  // Huli: the sessions with requests waiting, for 全部允许 once two or more of them wait.
  const waiting = useMemo(
    () =>
      rows
        .flatMap((row) => (row.kind === 'session' ? [row.node] : row.origin ? [row.origin] : []))
        .filter((node) => node.permissionCount > 0),
    [rows],
  )
  if (rows.length === 0) return null
  // 仅当多台电脑同时显示时才在行尾标注远端来源主机；单选单台主机时隐藏冗余主机标。
  const showHost = showsHostAcrossHosts(hosts)
  return (
    <section aria-label={t('needsYou.label')} data-needs-you-group="" className="ui-as-side__group">
      <div className="ui-as-side__label kettu-host-label">
        <h3>{t('needsYou.label')}</h3>
        <span className="tabular-nums">{rows.length}</span>
        {waiting.length > 1 && <NeedsYouAllowAll nodes={waiting} />}
      </div>
      <ul className="flex flex-col">
        <RenameScope value={NEEDS_YOU_GROUP}>
          <AnimatePresence initial={false}>
            {rows.map((row) =>
              row.kind === 'session' ? (
                <SessionRow
                  key={row.id}
                  node={row.node}
                  tabStopDisabled
                  showHost={showHost}
                  asBot
                />
              ) : (
                <TaskRow key={row.id} task={row.task} tabStopDisabled showHost={showHost} flat />
              ),
            )}
          </AnimatePresence>
        </RenameScope>
        <GroupRenameHints scope={NEEDS_YOU_GROUP} />
      </ul>
    </section>
  )
})

/**
 * A host's heading in the all-hosts view, the only heading over its Bots, pins and projects: its
 * system and name, and whether it is online and how it is reached. It folds the host; on hover
 * its More and New buttons take the end, and its context menu is its More menu.
 */
export const HostHeading = memo(function HostHeading({
  hostId,
  open,
  onToggle,
  handleRef,
  status,
  menu,
  addMenu,
}: {
  hostId: string | null
  open: boolean
  onToggle: () => void
  /** Where a drag picks the host's group up, with other hosts to move it among. */
  handleRef?: (element: Element | null) => void
  /** What the folded host holds that is most urgent, before how it is reached. */
  status?: ReactNode
  /** The host's menu, built when its More button or context menu opens. */
  menu: () => ReactNode
  /** What can be started on the host, built when its New button opens; none while it is away. */
  addMenu?: () => ReactNode
}) {
  const { t } = useTranslation('sidebar')
  const host = useOtherHost(hostId)
  const name = useHostLabel(hostId)
  const groupKey = hostGroup(hostId)
  const groupStop = useIsGroupTabStop(groupKey)
  const [ctxOpen, setCtxOpen] = useState(false)
  const [ctxMounted, setCtxMounted] = useState(false)
  if (ctxOpen && !ctxMounted) setCtxMounted(true)
  const [moreOpen, setMoreOpen] = useState(false)
  const [moreMounted, setMoreMounted] = useState(false)
  if (moreOpen && !moreMounted) setMoreMounted(true)
  const [addOpen, setAddOpen] = useState(false)
  const [addMounted, setAddMounted] = useState(false)
  if (addOpen && !addMounted) setAddMounted(true)
  const stateText = host ? (
    <HostStateText host={host} />
  ) : hostId === null ? (
    <LocalStateText />
  ) : null
  const state = stateText ? <span className="kettu-host-label__state">{stateText}</span> : null
  // 多机分组头中，本机与远端主机统一使用操作系统图标。
  const platform = hostId === null ? hostPlatform() : (host?.platform ?? 'linux')
  const row = (
    <button
      ref={handleRef}
      type="button"
      data-sidebar-row=""
      data-sidebar-group={groupKey}
      tabIndex={groupStop ? 0 : -1}
      aria-expanded={open}
      onClick={(event) => {
        // A drag that ends on the heading clicks it; its list folds it then, if it was a press.
        if (!event.defaultPrevented) onToggle()
      }}
      onKeyDown={(event) => {
        if (event.defaultPrevented) return
        if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
          event.preventDefault()
          setMoreOpen(true)
        } else if (event.key === 'ArrowRight' && !open) onToggle()
        else if (event.key === 'ArrowLeft' && open) onToggle()
      }}
      data-kettu-slot="sidebar-item"
      className="ui-as-side__item ui-as-chat-folder kettu-host-row__item"
    >
      <span className="kettu-host-row__logo" aria-hidden>
        <HostIcon platform={platform} className="size-[13.5px]" />
      </span>
      <span className="ui-as-side__text">{name}</span>
      <span className="ui-as-chat-folder__arrow" aria-hidden>
        <Glyph icon={ArrowRight01Icon} size={13} />
      </span>
      <RowEnd empty={!status && !state}>
        {status}
        {state}
      </RowEnd>
    </button>
  )
  const prefetchRemoteDesktop = () => {
    if (hostId !== null && host && !isAway(host.connection)) {
      prefetchRemoteDesktopHostStatus(hostId)
    }
  }
  return (
    <div
      className="ui-as-chat-folder-row kettu-host-row"
      data-has-tools=""
      data-menu={ctxOpen || moreOpen || addOpen || undefined}
      onPointerEnter={prefetchRemoteDesktop}
      onFocus={prefetchRemoteDesktop}
    >
      <ContextMenu
        onOpenChange={setCtxOpen}
        onOpenChangeComplete={(next) => {
          if (!next) setCtxMounted(false)
        }}
      >
        <ContextMenuTrigger render={row} />
        {ctxMounted && <ContextMenuContent className="w-56">{menu()}</ContextMenuContent>}
      </ContextMenu>
      <span className="ui-as-chat-row__tools">
        <DropdownMenu
          open={moreOpen}
          onOpenChange={setMoreOpen}
          onOpenChangeComplete={(next) => {
            if (!next) setMoreMounted(false)
          }}
        >
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                tabIndex={-1}
                aria-label={t('row.moreFor', { title: name })}
                title={t('row.more')}
                className="ui-as-chat-row__tool"
              />
            }
          >
            <Glyph icon={MoreHorizontalIcon} size={15} />
          </DropdownMenuTrigger>
          {moreMounted && (
            <DropdownMenuContent align="start" className="w-56">
              {menu()}
            </DropdownMenuContent>
          )}
        </DropdownMenu>
        {addMenu && (
          <DropdownMenu
            open={addOpen}
            onOpenChange={setAddOpen}
            onOpenChangeComplete={(next) => {
              if (!next) setAddMounted(false)
            }}
          >
            <DropdownMenuTrigger
              render={
                <button
                  type="button"
                  tabIndex={-1}
                  aria-label={t('hosts.newOn', { name })}
                  title={t('hosts.new')}
                  className="ui-as-chat-row__tool"
                />
              }
            >
              <Glyph icon={Add01Icon} size={14} />
            </DropdownMenuTrigger>
            {addMounted && <DropdownMenuContent align="start">{addMenu()}</DropdownMenuContent>}
          </DropdownMenu>
        )}
      </span>
    </div>
  )
})

/** 展示远端主机在线路由、连接中、离线时长或异常停止状态。 */
export function HostStateText({ host }: { host: OtherHost }) {
  const { t } = useTranslation('settings')
  const now = useNow()
  const { connection } = host
  if (connection.state === 'online') {
    return (
      <span className="inline-flex shrink-0 items-center gap-[5px]" title={routeTip(t, host)}>
        <OnlineDot />
        <span>{routeName(t, host)}</span>
        <span className="sr-only">{t('hosts.state.online')}</span>
      </span>
    )
  }
  return (
    <span
      className={cn(
        'inline-flex min-w-0 shrink items-center gap-[5px]',
        connection.state === 'stopped' && 'text-warning',
      )}
    >
      {connection.state === 'connecting' && <Spinner className="size-3 shrink-0" />}
      {connection.state === 'offline' && (
        <span
          aria-hidden
          data-kettu-slot="status-dot"
          data-status="idle"
          className="size-1.75 shrink-0 rounded-(--status-dot-radius) bg-(--status-dot-idle)"
        />
      )}
      {connection.state === 'stopped' && (
        <Glyph icon={Alert02Icon} size={14} className="shrink-0" />
      )}
      <span className="truncate">{connectionText(t, host, now)}</span>
    </span>
  )
}

/** In place of a host's projects while it lists no session, or why this computer lists none. */
export function HostEmpty({ hostId = null }: { hostId?: string | null }) {
  const { t } = useTranslation('sidebar')
  const trouble = useLocalTrouble()
  if (hostId === null && trouble) {
    return <span className="ui-as-side__empty">{trouble.reason}</span>
  }
  return <span className="ui-as-side__empty">{t('hosts.empty')}</span>
}

interface LocalTrouble {
  waiting: boolean
  label: string
  reason: string
}

/**
 * Why this computer's sessions may be missing: its agent host restarting or stopped, or its
 * session list failing; null while it answers.
 */
function useLocalTrouble(): LocalTrouble | null {
  const { t } = useTranslation(['sidebar', 'shell'])
  const state = useConnectionStore((s) => s.agentHost)
  const error = useSessionsStore((s) => s.error)
  if (state === 'reconnecting' || state === 'resuming') {
    return {
      waiting: true,
      label: t('hosts.local.restarting'),
      reason: t(
        state === 'resuming' ? 'shell:hostBanner.reconnecting' : 'shell:hostBanner.restarting',
      ),
    }
  }
  if (state === 'failed') {
    return {
      waiting: false,
      label: t('hosts.local.stopped'),
      reason: t('shell:hostBanner.stopped'),
    }
  }
  if (state === 'revoked') {
    return {
      waiting: false,
      label: t('hosts.local.stopped'),
      reason: t('shell:hostBanner.windowRevoked'),
    }
  }
  if (error) {
    return {
      waiting: false,
      label: t('hosts.local.listFailed'),
      reason: t('hosts.local.listFailedReason', { error }),
    }
  }
  return null
}

/** This computer's heading says nothing while it answers, and why not otherwise. */
function LocalStateText() {
  const trouble = useLocalTrouble()
  if (!trouble) return null
  return (
    <span
      title={trouble.reason}
      className={cn(
        'inline-flex min-w-0 shrink items-center gap-[5px]',
        !trouble.waiting && 'text-warning',
      )}
    >
      {trouble.waiting ? (
        <Spinner className="size-3 shrink-0" />
      ) : (
        <Glyph icon={Alert02Icon} size={14} className="shrink-0" />
      )}
      <span className="truncate">{trouble.label}</span>
    </span>
  )
}

/**
 * While the window shows another computer alone, which hides this computer's sessions: says so,
 * with how many it hides, and shows every computer again.
 */
export function HostFilterBar({ hosts }: { hosts: readonly (string | null)[] }) {
  const { t } = useTranslation('sidebar')
  const only = hosts.length === 1 ? hosts[0] : undefined
  const name = useHostLabel(only ?? null)
  const hidden = useSessionsStore((s) =>
    only === undefined || only === null
      ? 0
      : Object.values(s.byId).filter(
          (x) => !x.archivedAt && !x.parentId && listedOrigin(x) && hostOfSession(x) === null,
        ).length,
  )
  const filtered = only !== undefined && only !== null
  useEffect(() => {
    if (filtered) {
      console.warn(
        `[sidebar] the window shows only computer ${only}, which hides this computer's ${hidden} sessions`,
      )
    }
  }, [filtered, only, hidden])
  if (!filtered) return null
  return (
    <div role="status" className="kettu-host-filter">
      <span className="min-w-0 flex-1">
        {hidden > 0
          ? t('hosts.filter.hiding', { host: name, count: hidden })
          : t('hosts.filter.only', { host: name })}
      </span>
      <button
        type="button"
        onClick={() => switchHost(null, false)}
        className="kettu-host-filter__all"
      >
        {t('hosts.filter.showAll')}
      </button>
    </div>
  )
}
