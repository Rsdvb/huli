import { useMemo, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { controls, type Control } from '@shared/isolation-controls'
import { editor } from '@shared/isolation-editor'
import { canApply } from '@shared/isolation-panel'
import { hostAt } from '@renderer/lib/host'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@renderer/components/ui/dialog'
import { Button } from '@renderer/components/ui/button'
import { Switch } from '@renderer/components/ui/switch'

export function IsolationAccess({
  hostId,
  sessionId,
  choice,
  disabled,
  onOpen,
}: {
  hostId: string | null
  sessionId?: string
  choice?: unknown
  disabled?: boolean
  onOpen?: () => void
}) {
  const { i18n } = useTranslation()
  const zh = (i18n.resolvedLanguage ?? i18n.language ?? 'zh').startsWith('zh')
  const tr = (a: string, b: string) => (zh ? a : b)
  const edit = useMemo(
    () =>
      editor((change, inventory) =>
        hostAt(hostId, 'sessions.isolationAccess', {
          sessionId: sessionId ?? '',
          choice: String(choice),
          ...(inventory ? { inventory } : {}),
          change,
        }),
      ),
    [hostId, sessionId, choice],
  )
  const { open, data, busy, error, confirm, loadingList, listError } = useSyncExternalStore(
    edit.subscribe,
    edit.read,
  )
  const loadList = (section: 'programs' | 'targets') =>
    data?.state.pendingLists?.includes(section) && (
      <button
        type="button"
        className="my-1 rounded-md border bg-background px-3 py-1.5 font-medium text-primary hover:bg-accent disabled:opacity-50"
        disabled={!!loadingList}
        onClick={() => void edit.expand(section)}
      >
        {loadingList === section
          ? tr('正在读取…', 'Loading…')
          : section === 'programs'
            ? tr('读取软件列表', 'Load apps')
            : tr('读取 SSH 和 Tailscale 设备', 'Load SSH and Tailscale devices')}
      </button>
    )
  const selected = typeof choice === 'string' && /^cage-[a-f0-9]{24}$/.test(choice)
  const rows = data && controls(data.state, data.draft, zh)
  const line = (item: Control) => (
    <label
      key={item.id}
      className="flex cursor-pointer items-center justify-between gap-3 py-2 text-small"
    >
      <span className="min-w-0 break-words">
        {item.title}
        {item.note && (
          <span
            className={
              'block text-xs ' + (item.id === '4' ? 'text-destructive' : 'text-muted-foreground')
            }
          >
            {item.note}
          </span>
        )}
      </span>
      <Switch
        checked={item.selected}
        disabled={item.disabled}
        onCheckedChange={() => {
          edit.change(item.next)
          if ((item.id === '16' || item.id === 'all') && item.next.flags & 16 && !item.next.all)
            void edit.expand('programs')
        }}
      />
    </label>
  )
  const segments = (items: Control[]) => (
    <div className="flex gap-1 rounded-lg bg-muted p-1">
      {items.map((m) => (
        <button
          type="button"
          key={m.id}
          aria-pressed={m.selected}
          className={
            'flex-1 rounded-md py-1.5 disabled:opacity-50 ' +
            (m.selected ? 'bg-background font-medium shadow-sm' : 'text-muted-foreground')
          }
          disabled={m.disabled}
          onClick={() => edit.change(m.next)}
        >
          {m.title}
        </button>
      ))}
    </div>
  )
  const title = tr('隔离权限', 'VM permissions')
  return (
    <>
      <button
        type="button"
        title={
          !selected
            ? tr('请先选择虚拟机', 'Select a VM first')
            : disabled || !sessionId
              ? tr('请在对话空闲时设置权限', 'Available when the session is idle')
              : title
        }
        disabled={!selected || !sessionId || disabled}
        onClick={() => {
          onOpen?.()
          void edit.open()
        }}
        className="shrink-0 rounded-md border border-primary/20 bg-primary/5 px-2.5 py-1 text-small font-medium text-primary hover:bg-primary/10 disabled:opacity-50"
      >
        {title}
      </button>
      <Dialog
        open={open}
        onOpenChange={(v) => {
          if (!v) edit.close()
        }}
      >
        <DialogContent protected className="flex max-h-[85vh] flex-col gap-3">
          <DialogHeader>
            <DialogTitle>{confirm ? tr('确认权限变更', 'Confirm changes') : title}</DialogTitle>
            {data && (
              <div className="truncate text-small text-muted-foreground">
                {data.state.account} · {data.state.project}
              </div>
            )}
          </DialogHeader>
          <div
            className="min-h-0 overflow-y-auto px-1 text-small"
            key={confirm ? 'confirm' : 'settings'}
          >
            {busy && <p role="status">{tr('正在与电脑同步…', 'Syncing…')}</p>}
            {error && (
              <p role="alert" className="break-words text-destructive">
                {error}
              </p>
            )}
            {rows &&
              data &&
              (confirm ? (
                <div className="space-y-2 rounded-lg bg-muted p-3">
                  {rows.summary.map((s, i) => (
                    <p key={i} className="break-words">
                      {s}
                    </p>
                  ))}
                </div>
              ) : (
                <>
                  {rows.collection && (
                    <p className="mb-3 text-muted-foreground">{rows.collection}</p>
                  )}
                  <p className="mb-1 font-medium">{tr('快速设置', 'Presets')}</p>
                  {segments(rows.modes)}
                  <p
                    className={
                      data.draft.flags & 4
                        ? 'mt-1 text-xs text-destructive'
                        : 'mt-1 text-xs text-muted-foreground'
                    }
                  >
                    {rows.hostHint}
                  </p>
                  <p className="mt-4 mb-1 font-medium">{tr('虚拟机内审批', 'Review in the VM')}</p>
                  {segments(rows.reviews)}
                  {data.state.legacy && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {tr('更新电脑端后可用自动审查。', 'Update the host for auto review.')}
                    </p>
                  )}
                  <p className="mt-1 text-xs text-muted-foreground">{rows.reviewHint}</p>
                  <p className="mt-4 border-t pt-3 font-medium">{tr('本机访问', 'Host access')}</p>
                  {rows.offline && <p className="mt-2 text-muted-foreground">{rows.offline}</p>}
                  {rows.permissions.slice(1, 3).map(line)}
                  {rows.programs.length > 0 && (
                    <div className="rounded-lg bg-muted px-3">
                      {!data.draft.all && (
                        <p className="pt-2 text-xs text-muted-foreground">{rows.appsHint}</p>
                      )}
                      {!data.draft.all && loadList('programs')}
                      {rows.programs.map(line)}
                    </div>
                  )}
                  {line(rows.permissions[3])}
                  <div className="mt-2 border-t pt-3">
                    <label>
                      {tr('SSH 目标', 'SSH target')}
                      <select
                        className="my-1 w-full rounded-md border bg-background p-2"
                        value={data.draft.target}
                        onChange={(e) => {
                          const row = rows.targets.find((t) => t.id === e.currentTarget.value)
                          if (row) edit.change(row.next)
                        }}
                      >
                        {rows.targets.map((t) => (
                          <option value={t.id} key={t.id}>
                            {t.title}
                          </option>
                        ))}
                      </select>
                    </label>
                    {rows.guest && (
                      <input
                        className="w-full rounded-md border p-2"
                        value={data.draft.login ?? ''}
                        placeholder={tr('SSH 用户名', 'SSH username')}
                        onChange={(e) =>
                          edit.change({ ...data.draft, login: e.currentTarget.value })
                        }
                      />
                    )}
                    {loadList('targets')}
                    {rows.targets.length === 1 && !data.state.pendingLists?.includes('targets') && (
                      <p className="text-xs text-muted-foreground">{rows.sshHint}</p>
                    )}
                    {rows.pending && <p className="text-destructive">{rows.pending}</p>}
                    {line(rows.permissions[4])}
                  </div>
                  <div className="border-t">{line(rows.remember)}</div>
                </>
              ))}
          </div>
          {listError && (
            <p role="alert" className="text-small text-destructive">
              {listError}
            </p>
          )}
          {!loadingList && rows?.blockedReason && (
            <p role="status" className="text-small text-muted-foreground">
              {rows.blockedReason}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={confirm ? edit.back : edit.close}>
              {confirm ? tr('返回修改', 'Back') : tr('取消', 'Cancel')}
            </Button>
            {error ? (
              <Button type="button" onClick={edit.open}>
                {tr('重新读取', 'Reload')}
              </Button>
            ) : (
              <Button
                type="button"
                disabled={!!loadingList || !data || !canApply(data.state, data.draft)}
                onClick={edit.submit}
              >
                {confirm ? tr('确认保存', 'Confirm') : tr('检查变更', 'Review')}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
