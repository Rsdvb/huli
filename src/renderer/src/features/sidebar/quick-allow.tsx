import {
  useCallback,
  useEffect,
  useState,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from 'react'
import { ArrowDown01Icon } from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { requestQueue, type QueuedRequest } from '@shared/permission-queue'
import { Button } from '@renderer/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@renderer/components/ui/popover'
import { Spinner } from '@renderer/components/ui/spinner'
import { toast } from '@renderer/components/ui/toast'
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip'
import { answeredBy, labelText, toolLabel } from '@renderer/features/session/entries/helpers'
import { RiskBadge } from '@renderer/features/session/entries/risk-badge'
import { KIND_GLYPH } from '@renderer/features/session/entries/tool-call-model'
import { Glyph } from '@renderer/features/shell/glyph'
import { errorMessage, host } from '@renderer/lib/host'
import { useOtherHosts } from '@renderer/stores/hosts'
import {
  hostOfSession,
  sessionTitle,
  useSessionsStore,
  type SessionNode,
} from '@renderer/stores/sessions'
import { useSettingsStore } from '@renderer/stores/settings'
import { allowAllOf, type AllowAll, type AllowPart, type QuickAllow } from './quick-allow-model'
import { useQuickAllow, useRowActive } from './use-quick-allow'
import { mayAllow, rowWaitingSources, type WaitingSource } from './waiting'

type Tr = TFunction<['sidebar', 'session']>

/**
 * How a row's tools make room: for 允许 alone, with the list's button beside it, or for 全部允许
 * alone, which a parent whose sub-sessions wait shows when 允许 has nothing to allow.
 */
export type QuickAllowRoom = 'one' | 'many' | 'all'

/** The popover's key for the list of a parent's tree, which no request id looks like. */
const TREE = 'tree'

/** A request in words, on one line: what it runs, the file it touches or the tool it calls. */
function requestText(entry: QueuedRequest, projectPath: string): string {
  return (entry.question ?? labelText(toolLabel(entry, projectPath))).split('\n')[0]!.trim()
}

/** Says why an answer did not go: answered somewhere first, or the host's error. */
function failed(t: Tr, error: unknown): void {
  const by = answeredBy(error)
  if (by !== undefined) {
    toast(
      by
        ? t('session:permission.answeredOn', { device: by.name })
        : t('session:permission.answeredInWindow'),
    )
    return
  }
  toast(t('quickAllow.failed', { error: errorMessage(error) }), undefined, { tone: 'warning' })
}

// The sidebar's arrows move between rows; inside a popup they stay its own.
const keepArrows = (event: KeyboardEvent): void => {
  if (['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) event.stopPropagation()
}

const riskText = (t: Tr, entry: QueuedRequest): string => {
  const risk = entry.permission.risk
  return risk
    ? `${t(`session:permission.risk.${risk.level}`)} · ${risk.reason}`
    : t('quickAllow.noRisk')
}

/** Where a row's wait is, when it is not the row's own session. */
const placeText = (t: Tr, source: WaitingSource | undefined): string | null =>
  !source || source.place === 'here'
    ? null
    : t(source.place === 'subagent' ? 'waiting.subagent' : 'waiting.subSession', {
        title: sessionTitle(source.summary),
      })

/** What a 全部允许 over several sessions sent. */
interface AllowAllSent {
  /** The requests answered. */
  answered: string[]
  /** The requests the host skipped, as no longer waiting or not plain. */
  skipped: number
  /** The sessions that could not be answered. */
  failures: number
}

/** Allows once what `all` lists in each of its sessions, as the thread's 全部同意 would. */
async function sendAllowAll(all: AllowAll): Promise<AllowAllSent> {
  const parts = all.parts.filter((part) => part.answered.length > 0)
  const results = await Promise.allSettled(
    parts.map((part) =>
      host('permissions.respondAll', {
        sessionId: part.sessionId,
        requestIds: part.answered.map((entry) => entry.permission.requestId),
        decision: 'allow',
      }),
    ),
  )
  const sent: AllowAllSent = { answered: [], skipped: 0, failures: 0 }
  for (const result of results) {
    if (result.status === 'rejected') {
      sent.failures += 1
    } else {
      sent.answered.push(...result.value.answered)
      sent.skipped += result.value.skipped.length
    }
  }
  return sent
}

/** Says what a 全部允许 over several sessions did and how many it left for the user. */
function sentToast(t: Tr, sent: AllowAllSent, left: number): void {
  const leftNow = left + sent.skipped
  if (sent.answered.length > 0) {
    toast(
      t('quickAllow.allowedAll', { count: sent.answered.length }),
      undefined,
      sent.failures > 0
        ? { tone: 'warning', description: t('quickAllow.groupFailed', { count: sent.failures }) }
        : {
            tone: 'success',
            ...(leftNow > 0 ? { description: t('quickAllow.leftForYou', { count: leftNow }) } : {}),
          },
    )
  } else if (sent.failures > 0) {
    toast(t('quickAllow.groupFailed', { count: sent.failures }), undefined, { tone: 'warning' })
  } else {
    toast(t('quickAllow.groupNothing'))
  }
}

/**
 * Huli: 一键允许 in a waiting row's tools. 允许 answers the oldest request of the session the row's
 * first wait is in with allow once, without opening it; its tooltip says what it allows and how
 * risky the host judged it. With two or more plain requests waiting there, a second button lists
 * them and offers 全部允许 as the thread's 全部同意 does, high ones left for the user. A row whose
 * oldest request is a question, a plan, a form or a high one gets no 允许.
 *
 * With `tree`, a parent whose sub-sessions wait lists every session of its tree there instead,
 * and offers 全部允许 for them all; without a 允许 of its own it shows that 全部允许 alone.
 * Settings › Appearance › 侧栏一键允许 turns all of it off.
 */
export function QuickAllowTools({
  row,
  rootId,
  count,
  tree,
  onRoom,
  onOpenChange,
}: {
  /** The row, whose pointer and focus start the read. */
  row: RefObject<HTMLElement | null>
  rootId: string
  /** The row's waiting count. */
  count: number
  /** The row stands for its sub-sessions, as a project's parent row or a row of Needs you. */
  tree: boolean
  onRoom: (room: QuickAllowRoom | null) => void
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation(['sidebar', 'session'])
  // A host older than the switch sends none, which keeps it on.
  const on = useSettingsStore((s) => s.settings.appearance.sidebarQuickAllow !== false)
  const active = useRowActive(row)
  // The popover goes with the request it opened on, or with the tree's list: once that request is
  // answered, or nothing is left to allow, it closes.
  const [openFor, setOpenFor] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const { allow, all, answered } = useQuickAllow(
    rootId,
    count,
    tree,
    on && (active || openFor !== null),
    openFor === TREE,
  )
  const many = !!allow && (all ? all.total > 1 : allow.answered.length > 1)
  const alone = !allow && !!all && all.total > 0
  const listKey = all ? TREE : (allow?.head.permission.requestId ?? null)
  const open = (many || alone) && openFor !== null && openFor === listKey
  const room: QuickAllowRoom | null = allow ? (many ? 'many' : 'one') : alone ? 'all' : null

  useEffect(() => onRoom(room), [room, onRoom])
  useEffect(() => onOpenChange(open), [open, onOpenChange])
  useEffect(
    () => () => {
      onRoom(null)
      onOpenChange(false)
    },
    [onRoom, onOpenChange],
  )

  // A tool that goes while it has the focus, as 允许 once its request is answered, hands the focus
  // to the row, so the row stays active and the keyboard stays in its place.
  const keepFocus = useCallback(
    (element: HTMLElement | null) => {
      if (!element) return
      return () => {
        if (document.activeElement !== element) return
        row.current?.querySelector<HTMLElement>('[data-sidebar-row]')?.focus()
      }
    },
    [row],
  )

  const change = (next: boolean) => setOpenFor(next ? listKey : null)

  if (!allow && !alone) return null

  const allowAll = async (list: AllowAll) => {
    if (busy) return
    setBusy(true)
    const sent = await sendAllowAll(list)
    setBusy(false)
    answered(sent.answered)
    change(false)
    sentToast(t, sent, list.left)
  }

  const treeList = (list: AllowAll, trigger: ReactElement, label: ReactNode) => (
    <Popover open={open} onOpenChange={change}>
      <PopoverTrigger render={trigger}>{label}</PopoverTrigger>
      <PopoverContent
        side="right"
        align="start"
        sideOffset={8}
        className="kettu-allow-pop w-84"
        onKeyDown={keepArrows}
      >
        <AllowAllList all={list} />
        <div className="kettu-allow-pop__buttons">
          <Button size="xs" variant="ghost" disabled={busy} onClick={() => change(false)}>
            {t('quickAllow.cancel')}
          </Button>
          <Button size="xs" disabled={busy || list.total === 0} onClick={() => void allowAll(list)}>
            {busy && <Spinner className="size-3" />}
            {t('quickAllow.allowAll', { count: list.total })}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )

  if (!allow) {
    if (!all) return null
    return treeList(
      all,
      <button
        ref={keepFocus}
        type="button"
        aria-label={t('quickAllow.treeLabel', { count: all.total })}
        aria-busy={busy || undefined}
        className="ui-as-chat-row__tool kettu-quick-allow focus-ring"
      />,
      t('quickAllow.allowAll', { count: all.total }),
    )
  }

  const { byId } = useSessionsStore.getState()
  const projectPath = byId[allow.sessionId]?.projectPath ?? ''
  const source = rowWaitingSources(byId, rootId, count).find(
    (s) => s.summary.id === allow.sessionId,
  )
  const where = placeText(t, source)
  const what = requestText(allow.head, projectPath)
  const risk = riskText(t, allow.head)

  const allowOne = async () => {
    if (busy) return
    const { requestId } = allow.head.permission
    setBusy(true)
    try {
      await host('permissions.respond', {
        sessionId: allow.sessionId,
        requestId,
        optionId: allow.optionId,
      })
      answered([requestId])
      change(false)
      toast(t('quickAllow.allowed', { what }), undefined, { tone: 'success' })
    } catch (error) {
      failed(t, error)
    } finally {
      setBusy(false)
    }
  }

  const allowSession = async () => {
    if (busy) return
    const requestIds = allow.answered.map((entry) => entry.permission.requestId)
    setBusy(true)
    try {
      const result = await host('permissions.respondAll', {
        sessionId: allow.sessionId,
        requestIds,
        decision: 'allow',
      })
      answered(result.answered)
      change(false)
      const left = allow.skipped.length + result.skipped.length
      toast(t('quickAllow.allowedAll', { count: result.answered.length }), undefined, {
        tone: 'success',
        ...(left > 0 ? { description: t('quickAllow.leftForYou', { count: left }) } : {}),
      })
    } catch (error) {
      failed(t, error)
    } finally {
      setBusy(false)
    }
  }

  const moreButton = (total: number) => (
    <button
      ref={keepFocus}
      type="button"
      aria-label={t('quickAllow.moreLabel', { count: total })}
      className="ui-as-chat-row__tool kettu-quick-allow__more focus-ring"
    />
  )

  return (
    <>
      <Tooltip>
        <TooltipTrigger
          delay={250}
          render={
            <button
              ref={keepFocus}
              type="button"
              aria-label={t('quickAllow.label', { what, risk })}
              aria-busy={busy || undefined}
              // Not disabled, which would drop the focus while it answers.
              aria-disabled={busy || undefined}
              onClick={() => void allowOne()}
              className="ui-as-chat-row__tool kettu-quick-allow focus-ring"
            />
          }
        >
          {busy ? <Spinner className="size-3" /> : t('quickAllow.allow')}
        </TooltipTrigger>
        <TooltipContent
          side="right"
          sideOffset={8}
          className="max-w-72 flex-col items-start gap-1 py-1.5"
        >
          <span className="font-medium">{t('quickAllow.once')}</span>
          <span className="max-w-64 truncate font-mono" dir="auto">
            {what}
          </span>
          <span className="opacity-80">{risk}</span>
          {where && <span className="opacity-70">{where}</span>}
          {allow.queue.length > 1 && (
            <span className="opacity-60">
              {t('quickAllow.later', { count: allow.queue.length - 1 })}
            </span>
          )}
        </TooltipContent>
      </Tooltip>
      {many &&
        (all ? (
          treeList(all, moreButton(all.total), <Glyph icon={ArrowDown01Icon} size={12} />)
        ) : (
          <Popover open={open} onOpenChange={change}>
            <PopoverTrigger render={moreButton(allow.answered.length)}>
              <Glyph icon={ArrowDown01Icon} size={12} />
            </PopoverTrigger>
            <PopoverContent
              side="right"
              align="start"
              sideOffset={8}
              className="kettu-allow-pop w-80"
              onKeyDown={keepArrows}
            >
              <AllowLists allow={allow} projectPath={projectPath} where={where} />
              <div className="kettu-allow-pop__buttons">
                <Button size="xs" variant="ghost" disabled={busy} onClick={() => void allowOne()}>
                  {t('quickAllow.allowOldest')}
                </Button>
                <Button size="xs" disabled={busy} onClick={() => void allowSession()}>
                  {t('quickAllow.allowAll', { count: allow.answered.length })}
                </Button>
              </div>
            </PopoverContent>
          </Popover>
        ))}
    </>
  )
}

/** What 全部允许 answers in one session and what it leaves, as the popover lists them. */
function AllowLists({
  allow,
  projectPath,
  where,
}: {
  allow: QuickAllow
  projectPath: string
  where: string | null
}) {
  const { t } = useTranslation(['sidebar', 'session'])
  return (
    <>
      <p className="kettu-allow-pop__title">
        {t('quickAllow.listTitle', { count: allow.answered.length })}
      </p>
      {where && <p className="kettu-allow-pop__where">{where}</p>}
      <RequestList entries={allow.answered} projectPath={projectPath} />
      {allow.skipped.length > 0 && (
        <>
          <p className="kettu-allow-pop__title">{t('quickAllow.skippedTitle')}</p>
          <RequestList entries={allow.skipped} projectPath={projectPath} />
        </>
      )}
    </>
  )
}

function RequestList({
  entries,
  projectPath,
}: {
  entries: readonly QueuedRequest[]
  projectPath: string
}) {
  return (
    <ul className="kettu-allow-pop__list">
      {entries.map((entry) => {
        const risk = entry.permission.risk
        return (
          <li key={entry.id} className="kettu-allow-pop__row">
            <Glyph icon={KIND_GLYPH[entry.toolKind]} size={13} className="shrink-0" />
            <span className="kettu-allow-pop__what" dir="auto">
              {requestText(entry, projectPath)}
            </span>
            {risk && <RiskBadge level={risk.level} />}
          </li>
        )
      })}
    </ul>
  )
}

/**
 * What a 全部允许 over several sessions answers in each and what it leaves, by session, before it
 * sends anything; with `hostName`, each session names its host.
 */
function AllowAllList({
  all,
  hostName,
}: {
  all: AllowAll
  hostName?: (hostId: string | null) => string
}) {
  const { t } = useTranslation(['sidebar', 'session'])
  const { byId } = useSessionsStore.getState()
  const toAllow = all.parts.filter((part) => part.answered.length > 0)
  const skipped = all.parts.filter((part) => part.skipped.length > 0)
  const skippedCount = skipped.reduce((n, part) => n + part.skipped.length, 0)
  const others = all.parts.reduce((n, part) => n + part.others, 0)
  const block = (part: AllowPart, entries: readonly QueuedRequest[]) => {
    const summary = byId[part.sessionId]
    return (
      <SessionBlock
        key={part.sessionId}
        title={summary ? sessionTitle(summary) : ''}
        hostName={summary && hostName ? hostName(hostOfSession(summary)) : null}
        entries={entries}
        projectPath={summary?.projectPath ?? ''}
      />
    )
  }
  return (
    <div className="kettu-allow-pop__scroll">
      {all.total > 0 ? (
        <>
          <p className="kettu-allow-pop__title">
            {t('quickAllow.groupTitle', { count: all.total })}
          </p>
          {toAllow.map((part) => block(part, part.answered))}
        </>
      ) : (
        <p className="kettu-allow-pop__title">{t('quickAllow.groupNone')}</p>
      )}
      {skippedCount > 0 && (
        <>
          <p className="kettu-allow-pop__title">
            {t('quickAllow.skippedCount', { count: skippedCount })}
          </p>
          {skipped.map((part) => block(part, part.skipped))}
        </>
      )}
      {others > 0 && (
        <p className="kettu-allow-pop__note">{t('quickAllow.othersLeft', { count: others })}</p>
      )}
    </div>
  )
}

type GroupRead =
  { state: 'loading' } | { state: 'ready'; all: AllowAll } | { state: 'error'; message: string }

/** The sessions whose requests the rows count, each once. */
function waitingSessions(nodes: readonly SessionNode[]): WaitingSource[] {
  const { byId } = useSessionsStore.getState()
  const seen = new Set<string>()
  return nodes.flatMap((node) =>
    rowWaitingSources(byId, node.summary.id, node.permissionCount).filter((source) => {
      if (seen.has(source.summary.id) || !mayAllow(source)) return false
      seen.add(source.summary.id)
      return true
    }),
  )
}

async function readAll(nodes: readonly SessionNode[]): Promise<AllowAll> {
  const queues = await Promise.all(
    waitingSessions(nodes).map(async ({ summary, count }) => {
      const { entries } = await host('sessions.requests', { sessionId: summary.id })
      return { sessionId: summary.id, queue: requestQueue(entries), count }
    }),
  )
  return allowAllOf(queues)
}

/**
 * Huli: 全部允许 on Needs you's title, for the plain requests of every session it lists. It reads
 * them when chosen and lists what each session's allow once answers and what it leaves, as the
 * thread's 全部同意 confirms; nothing is sent before the confirming click.
 */
export function NeedsYouAllowAll({ nodes }: { nodes: readonly SessionNode[] }) {
  const { t } = useTranslation(['sidebar', 'session'])
  const others = useOtherHosts()
  const [open, setOpen] = useState(false)
  const [read, setRead] = useState<GroupRead>({ state: 'loading' })
  const [sending, setSending] = useState(false)

  const load = () => {
    setRead({ state: 'loading' })
    readAll(nodes).then(
      (all) => setRead({ state: 'ready', all }),
      (error: unknown) => setRead({ state: 'error', message: errorMessage(error) }),
    )
  }

  const hostName = (hostId: string | null): string =>
    hostId === null
      ? t('hosts.thisComputer')
      : (others.find((h) => h.id === hostId)?.name ?? t('hosts.unknown'))

  const total = read.state === 'ready' ? read.all.total : 0

  const confirm = async () => {
    if (sending || read.state !== 'ready' || total === 0) return
    setSending(true)
    const sent = await sendAllowAll(read.all)
    setSending(false)
    setOpen(false)
    sentToast(t, sent, read.all.left)
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) load()
      }}
    >
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-label={t('quickAllow.groupLabel')}
            className="kettu-needs-you-allow focus-ring"
          />
        }
      >
        {t('quickAllow.groupAllow')}
      </PopoverTrigger>
      <PopoverContent
        side="right"
        align="start"
        sideOffset={8}
        className="kettu-allow-pop w-84"
        onKeyDown={keepArrows}
      >
        {read.state === 'loading' ? (
          <p className="kettu-allow-pop__status">
            <Spinner className="size-3" />
            {t('quickAllow.loading')}
          </p>
        ) : read.state === 'error' ? (
          <p role="alert" className="kettu-allow-pop__status text-danger">
            {t('quickAllow.failed', { error: read.message })}
          </p>
        ) : (
          <AllowAllList all={read.all} hostName={hostName} />
        )}
        <div className="kettu-allow-pop__buttons">
          <Button size="xs" variant="ghost" disabled={sending} onClick={() => setOpen(false)}>
            {t('quickAllow.cancel')}
          </Button>
          {total > 0 && (
            <Button size="xs" disabled={sending} onClick={() => void confirm()}>
              {sending && <Spinner className="size-3" />}
              {t('quickAllow.groupDo', { count: total })}
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}

function SessionBlock({
  title,
  hostName,
  entries,
  projectPath,
}: {
  title: string
  hostName: string | null
  entries: readonly QueuedRequest[]
  projectPath: string
}) {
  return (
    <div className="kettu-allow-pop__session">
      <p className="kettu-allow-pop__where">
        <span className="min-w-0 truncate" dir="auto">
          {title}
        </span>
        {hostName && <span className="shrink-0 opacity-70">{hostName}</span>}
      </p>
      <RequestList entries={entries} projectPath={projectPath} />
    </div>
  )
}
