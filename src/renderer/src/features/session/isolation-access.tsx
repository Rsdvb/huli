import { useId, useMemo, useSyncExternalStore, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert02Icon, Shield01Icon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { controls, type Control } from '@shared/isolation-controls'
import { editor } from '@shared/isolation-editor'
import { canApply, type PanelList } from '@shared/isolation-panel'
import { hostAt } from '@renderer/lib/host'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@renderer/components/ui/dialog'
import { SegmentedControl } from '@renderer/components/segmented-control'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@renderer/components/ui/select'
import { Switch } from '@renderer/components/ui/switch'
import { toast } from '@renderer/components/ui/toast'
import { openSettings } from '@renderer/stores/view'

/** One of three, with what the chosen one means under it. */
function Choice({
  label,
  items,
  hint,
  danger,
  onPick,
}: {
  label: string
  items: Control[]
  hint: string
  danger?: boolean
  onPick: (item: Control) => void
}) {
  const id = useId()
  return (
    <section className="grid gap-2">
      <h3 id={id} className="text-ui font-medium text-foreground">
        {label}
      </h3>
      <SegmentedControl
        aria-labelledby={id}
        value={items.find((item) => item.selected)?.id ?? ''}
        segments={items.map((item) => ({
          value: item.id,
          label: item.title,
          disabled: item.disabled,
          tooltip: item.disabled ? item.note : undefined,
        }))}
        onChange={(next) => {
          const item = items.find((one) => one.id === next)
          if (item) onPick(item)
        }}
        className="w-full"
        itemClassName="min-w-0 flex-1"
      />
      <p className={'text-xs ' + (danger ? 'text-danger' : 'text-muted-foreground')}>{hint}</p>
    </section>
  )
}

function Rows({ children }: { children: ReactNode }) {
  return (
    <div className="divide-y divide-border-soft overflow-hidden rounded-lg bg-card shadow-outline">
      {children}
    </div>
  )
}

function Row({ title, note, children }: { title: string; note?: string; children?: ReactNode }) {
  return (
    <div className="flex min-h-11 items-center justify-between gap-4 px-3 py-2">
      <span className="min-w-0">
        <span className="block text-control wrap-anywhere text-foreground">{title}</span>
        {note && <span className="block text-xs text-muted-foreground">{note}</span>}
      </span>
      {children && <span className="flex shrink-0 items-center gap-2">{children}</span>}
    </div>
  )
}

function Note({ tone, children }: { tone?: 'warning' | 'danger'; children: ReactNode }) {
  const color =
    tone === 'danger'
      ? 'bg-danger-tint text-danger'
      : tone === 'warning'
        ? 'bg-warning-tint text-warning'
        : 'bg-muted text-muted-foreground'
  return (
    <p className={'flex items-start gap-2 rounded-lg px-3 py-2 text-xs ' + color}>
      {tone && <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.9} className="mt-px size-3.5" />}
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </p>
  )
}

export function IsolationAccess({
  hostId,
  sessionId,
  choice,
  disabled,
  onOpen,
  outlined,
}: {
  hostId: string | null
  sessionId?: string
  choice?: unknown
  disabled?: boolean
  onOpen?: () => void
  /** Framed, for a settings row. Beside the message box it stays as quiet as its neighbours. */
  outlined?: boolean
}) {
  const { i18n } = useTranslation()
  const zh = (i18n.resolvedLanguage ?? i18n.language ?? 'zh').startsWith('zh')
  const tr = (a: string, b: string) => (zh ? a : b)
  const edit = useMemo(
    () =>
      editor(
        (change, inventory) =>
          hostAt(hostId, 'sessions.isolationAccess', {
            sessionId: sessionId ?? '',
            choice: String(choice),
            ...(inventory ? { inventory } : {}),
            change,
          }),
        () => toast(zh ? '隔离权限已更新' : 'Permissions updated'),
      ),
    [hostId, sessionId, choice, zh],
  )
  const { open, data, busy, error, confirm, loadingList, listError } = useSyncExternalStore(
    edit.subscribe,
    edit.read,
  )
  const selected = typeof choice === 'string' && /^cage-[a-f0-9]{24}$/.test(choice)
  const view = data && controls(data.state, data.draft, zh)
  const pick = (item: Control) => edit.change(item.next)
  const waiting = (section: PanelList) => !!data?.state.pendingLists?.includes(section)
  const load = (section: PanelList) => (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={!!loadingList || busy}
      onClick={() => void edit.expand(section)}
    >
      {loadingList === section
        ? tr('正在读取…', 'Loading…')
        : section === 'programs'
          ? tr('读取列表', 'Load apps')
          : tr('读取设备', 'Load devices')}
    </Button>
  )
  const toggle = (item: Control, title = item.title) => (
    <Switch
      checked={item.selected}
      disabled={item.disabled || busy}
      aria-label={title}
      onCheckedChange={() => {
        pick(item)
        if ((item.id === '16' || item.id === 'all') && item.next.flags & 16 && !item.next.all)
          void edit.expand('programs')
      }}
    />
  )
  const title = tr('隔离权限', 'VM permissions')
  const target = view && (view.targets.find((t) => t.selected)?.title ?? '')
  const ready = !busy && !loadingList && !!data && canApply(data.state, data.draft)
  return (
    <>
      <Button
        type="button"
        variant={outlined ? 'outline' : 'quiet'}
        size="sm"
        title={
          !selected
            ? tr('请先选择虚拟机', 'Select a VM first')
            : disabled || !sessionId
              ? tr('本轮结束后可以修改', 'Available once this turn ends')
              : title
        }
        disabled={!selected || !sessionId || disabled}
        onClick={() => {
          onOpen?.()
          void edit.open()
        }}
      >
        <HugeiconsIcon icon={Shield01Icon} strokeWidth={1.9} />
        <span className="kettu-vm-label">{title}</span>
      </Button>
      <Dialog
        open={open}
        onOpenChange={(v) => {
          if (!v) edit.close()
        }}
      >
        <DialogContent protected className="flex max-h-[85vh] flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{confirm ? tr('确认权限变更', 'Confirm changes') : title}</DialogTitle>
            <DialogDescription>
              {data
                ? data.state.account + ' · ' + data.state.project
                : error
                  ? tr('没有读到当前权限', 'Could not read permissions')
                  : tr('正在读取当前权限…', 'Reading permissions…')}
            </DialogDescription>
          </DialogHeader>
          {error && (
            <div role="alert">
              <Note tone="danger">{error}</Note>
            </div>
          )}
          {!data && !error && (
            <div role="status" aria-busy="true" className="grid gap-3">
              {[72, 96, 72].map((height, i) => (
                <div key={i} style={{ height }} className="animate-pulse rounded-lg bg-muted" />
              ))}
            </div>
          )}
          {view && data && (
            <div
              key={confirm ? 'confirm' : 'settings'}
              // Room for the rows' own shadows, which the scroller would cut.
              className="-mx-1 grid min-h-0 gap-5 overflow-x-hidden overflow-y-auto px-1 pb-1 [scrollbar-width:thin]"
            >
              {confirm ? (
                <>
                  <Rows>
                    {(
                      [
                        ['added', tr('新增', 'Added'), 'text-success'],
                        ['removed', tr('移除', 'Removed'), 'text-danger'],
                        ['kept', tr('不变', 'Unchanged'), 'text-muted-foreground'],
                      ] as const
                    ).map(
                      ([key, name, color]) =>
                        view.review[key].length > 0 && (
                          <div key={key} className="flex gap-4 px-3 py-2.5 text-control">
                            <span className={'w-16 shrink-0 ' + color}>{name}</span>
                            <ul className="grid min-w-0 gap-1">
                              {view.review[key].map((row) => (
                                <li key={row} className="wrap-anywhere">
                                  {row}
                                </li>
                              ))}
                            </ul>
                          </div>
                        ),
                    )}
                    <div className="flex gap-4 px-3 py-2.5 text-control">
                      <span className="w-16 shrink-0 text-muted-foreground">
                        {tr('有效期', 'Lasts')}
                      </span>
                      <span>{view.review.lasts}</span>
                    </div>
                  </Rows>
                  {view.review.warning && <Note tone="danger">{view.review.warning}</Note>}
                  {view.collection && <Note>{view.collection}</Note>}
                </>
              ) : (
                <>
                  {view.damaged && <Note tone="warning">{view.damaged}</Note>}
                  <div className="grid gap-2.5">
                    <Choice
                      label={tr('访问这台电脑', 'Access to this computer')}
                      items={view.modes}
                      hint={view.modeHint}
                      danger={view.mode === 'full'}
                      onPick={pick}
                    />
                    <Rows>
                      <Row title={view.browser.title} note={view.browser.note}>
                        {toggle(view.browser)}
                      </Row>
                      <Row title={view.apps.title} note={view.apps.note}>
                        {toggle(view.apps)}
                      </Row>
                      {view.programs.length > 0 && (
                        <div className="bg-muted/40 py-1 pl-3">
                          {view.programs.map((item) => (
                            <Row
                              key={item.id}
                              title={item.title}
                              note={item.id === 'all' && !item.selected ? view.appsHint : undefined}
                            >
                              {item.id === 'all' &&
                                !item.selected &&
                                waiting('programs') &&
                                load('programs')}
                              {toggle(item)}
                            </Row>
                          ))}
                        </div>
                      )}
                    </Rows>
                    {view.offline && <Note tone="warning">{view.offline}</Note>}
                  </div>
                  <Choice
                    label={tr('虚拟机里的操作', 'Actions inside the VM')}
                    items={view.reviews}
                    hint={view.reviewHint}
                    onPick={pick}
                  />
                  <section className="grid gap-2">
                    <h3 className="text-ui font-medium text-foreground">
                      {tr('远程连接', 'Remote connection')}
                    </h3>
                    <Rows>
                      <Row
                        title={tr('SSH 目标', 'SSH target')}
                        note={
                          view.targets.length === 1 && !waiting('targets')
                            ? view.sshHint
                            : undefined
                        }
                      >
                        {waiting('targets') && load('targets')}
                        {view.targets.length > 1 && (
                          <Select
                            value={data.draft.target}
                            items={view.targets.map((t) => ({ value: t.id, label: t.title }))}
                            disabled={busy}
                            onValueChange={(id) => {
                              const row = view.targets.find((t) => t.id === id)
                              if (row) pick(row)
                            }}
                          >
                            <SelectTrigger
                              aria-label={tr('SSH 目标', 'SSH target')}
                              title={target || undefined}
                              className="w-60 min-w-0"
                            >
                              <SelectValue className="min-w-0">
                                <span className="truncate">
                                  {target || tr('请重新选择', 'Select again')}
                                </span>
                              </SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                              {view.targets.map((t) => (
                                <SelectItem key={t.id} value={t.id}>
                                  {t.title}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        )}
                      </Row>
                      {view.guest && (
                        <Row title={tr('SSH 用户名', 'SSH username')}>
                          <Input
                            className="w-60"
                            autoComplete="off"
                            spellCheck={false}
                            aria-label={tr('SSH 用户名', 'SSH username')}
                            value={data.draft.login ?? ''}
                            disabled={busy}
                            onChange={(e) =>
                              edit.change({ ...data.draft, login: e.currentTarget.value })
                            }
                          />
                        </Row>
                      )}
                      {data.draft.target && (
                        <Row title={view.ssh.title} note={view.ssh.note}>
                          {toggle(view.ssh)}
                        </Row>
                      )}
                    </Rows>
                    {view.pending && <Note tone="warning">{view.pending}</Note>}
                  </section>
                  <Rows>
                    <Row title={view.remember.title} note={view.remember.note}>
                      {toggle(view.remember)}
                    </Row>
                  </Rows>
                  {view.collection && <Note>{view.collection}</Note>}
                </>
              )}
            </div>
          )}
          {(listError || (view?.blockedReason && !loadingList)) && (
            <p
              role={listError ? 'alert' : 'status'}
              className={'text-xs ' + (listError ? 'text-danger' : 'text-warning')}
            >
              {listError || view?.blockedReason}
            </p>
          )}
          <DialogFooter>
            <div className="mr-auto flex gap-2">
              {!confirm && hostId === null && window.kettu.app.isolation && (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    edit.close()
                    openSettings('isolation')
                  }}
                >
                  {tr('管理虚拟机', 'Manage VMs')}
                </Button>
              )}
              {!confirm && view?.granted && (
                <Button
                  type="button"
                  variant="ghost"
                  className="text-danger hover:text-danger"
                  disabled={busy || !!loadingList}
                  onClick={() => {
                    edit.change(view.revoke)
                    void edit.submit()
                  }}
                >
                  {tr('全部撤销', 'Revoke all')}
                </Button>
              )}
            </div>
            <Button
              type="button"
              variant="outline"
              disabled={busy && !!data}
              onClick={confirm ? edit.back : edit.close}
            >
              {confirm ? tr('返回修改', 'Back') : tr('取消', 'Cancel')}
            </Button>
            {error ? (
              <Button type="button" onClick={edit.open}>
                {tr('重新读取', 'Reload')}
              </Button>
            ) : (
              <Button type="button" disabled={!ready} onClick={edit.submit}>
                {busy && data
                  ? tr('正在保存…', 'Saving…')
                  : confirm
                    ? tr('确认授权', 'Allow')
                    : view?.needsReview
                      ? tr('下一步', 'Next')
                      : tr('保存', 'Save')}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
