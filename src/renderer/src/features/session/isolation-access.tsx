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
}: {
  hostId: string | null
  sessionId?: string
  choice?: unknown
  disabled?: boolean
}) {
  const { i18n } = useTranslation()
  const zh = (i18n.resolvedLanguage ?? i18n.language ?? 'zh').startsWith('zh')
  const tr = (a: string, b: string) => (zh ? a : b)
  const edit = useMemo(
    () =>
      editor((change) =>
        hostAt(hostId, 'sessions.isolationAccess', {
          sessionId: sessionId ?? '',
          choice: String(choice),
          change,
        }),
      ),
    [hostId, sessionId, choice],
  )
  const { open, data, busy, error, confirm } = useSyncExternalStore(edit.subscribe, edit.read)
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
        onCheckedChange={() => edit.change(item.next)}
      />
    </label>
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
        onClick={edit.open}
        className="shrink-0 rounded-md px-2 py-1 text-small text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
      >
        {tr('权限', 'Access')}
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
                  <div className="flex gap-1 rounded-lg bg-muted p-1">
                    {rows.modes.map((m) => (
                      <button
                        type="button"
                        key={m.id}
                        aria-pressed={m.selected}
                        className={
                          'flex-1 rounded-md py-1.5 disabled:opacity-50 ' +
                          (m.selected
                            ? 'bg-background font-medium shadow-sm'
                            : 'text-muted-foreground')
                        }
                        disabled={m.disabled}
                        onClick={() => edit.change(m.next)}
                      >
                        {m.title}
                      </button>
                    ))}
                  </div>
                  {rows.offline && <p className="mt-2 text-muted-foreground">{rows.offline}</p>}
                  {rows.permissions.slice(0, 3).map(line)}
                  {rows.programs.length > 0 && (
                    <div className="rounded-lg bg-muted px-3">
                      {!data.draft.all && (
                        <p className="pt-2 text-xs text-muted-foreground">{rows.appsHint}</p>
                      )}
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
                    {rows.targets.length === 1 && (
                      <p className="text-xs text-muted-foreground">{rows.sshHint}</p>
                    )}
                    {rows.pending && <p className="text-destructive">{rows.pending}</p>}
                    {line(rows.permissions[4])}
                  </div>
                  <div className="border-t">{line(rows.remember)}</div>
                </>
              ))}
          </div>
          {rows?.blockedReason && (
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
                disabled={!data || !canApply(data.state, data.draft)}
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
