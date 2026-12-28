import { useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useDock, forget, type Target } from './dock-state'
import { BrowserAccess } from './browser-access'
import {
  ArrowUpRight01Icon,
  Cancel01Icon,
  FullScreenIcon,
  MinimizeScreenIcon,
  Settings02Icon,
  Shield01Icon,
} from '@hugeicons/core-free-icons'
import type { IsolationBounds } from '@shared/isolation'
import { openSettings, useViewStore } from '@renderer/stores/view'
import { toast } from '@renderer/components/ui/toast'
import { PaneIcon } from '@renderer/features/shell/panel-button'
import { covers, observeOverlayGeometry } from '@renderer/features/browser/overlay-cover'

export function IsolationSplit({ children }: { children: ReactNode }) {
  const target = useDock((s) => (s.target?.panel === null ? s.target : null))
  const [wide, setWide] = useState(false)
  return (
    <div className="absolute inset-0 flex">
      <div className="relative min-w-0 flex-1">{children}</div>
      {target && (
        <aside
          className={
            wide
              ? 'absolute inset-x-0 bottom-0 top-11 z-20 flex border-t bg-background'
              : 'absolute inset-x-0 bottom-0 top-11 z-20 flex border-t bg-background xl:relative xl:inset-auto xl:mt-11 xl:w-[56%] xl:border-l'
          }
        >
          <IsolationDock target={target} wide={wide} expand={() => setWide(!wide)} />
        </aside>
      )}
    </div>
  )
}

// A portal tooltip can overlap the native view on narrow screens. Native
// titles stay outside the overlay system, including after focus restoration.
function DockButton({ label, className, ...props }: ComponentProps<'button'> & { label: string }) {
  return (
    <button
      type="button"
      className={'kp-tool app-region-no-drag ' + (className ?? '')}
      title={label}
      aria-label={label}
      {...props}
    />
  )
}

export function IsolationDock({
  target,
  wide,
  expand,
}: {
  target: Target
  wide?: boolean
  expand?: () => void
}) {
  const { t } = useTranslation('settings')
  const area = useRef<HTMLDivElement>(null)
  const { id, key } = target
  const blocked = useViewStore((s) => s.settings.open || s.searchOpen)
  const [busy, setBusy] = useState(false)
  useLayoutEffect(() => {
    const node = area.current
    const call = window.kettu.app.isolation
    if (!call || !node) return
    let active = true
    let previous = ''
    const layout = (rect: IsolationBounds | null) => {
      void call({ action: 'layout', id, key, rect })
        .then((result) => {
          if (active && result.error === 'stale') forget(key)
        })
        .catch(() => {})
    }
    const measure = () => {
      const { x, y, width, height } = node.getBoundingClientRect()
      const rect =
        blocked ||
        document.hidden ||
        !node.checkVisibility() ||
        x < 0 ||
        y < 0 ||
        !width ||
        !height ||
        covers(node)
          ? null
          : { x, y, width, height }
      const next = JSON.stringify(rect)
      if (previous === next) return
      previous = next
      layout(rect)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    const dispose = observeOverlayGeometry(measure)
    document.addEventListener('visibilitychange', measure)
    window.addEventListener('resize', measure)
    const timer = window.setInterval(() => {
      previous = ''
      measure()
    }, 4000)
    measure()
    return () => {
      active = false
      observer.disconnect()
      dispose()
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', measure)
      window.removeEventListener('resize', measure)
      layout(null)
    }
  }, [id, key, blocked])
  const leave = async (popup: boolean) => {
    setBusy(true)
    try {
      const response = await window.kettu.app.isolation?.(
        popup ? { action: 'open', id } : { action: 'closeView', id, key },
      )
      if (!response || (response.error && response.error !== 'stale')) throw Error('failed')
      forget(key)
      if (!popup)
        toast(t('isolation.closed'), {
          label: t('isolation.manage'),
          onClick: () => openSettings('isolation'),
        })
    } catch {
      toast(t('isolation.error.failed'), undefined, { tone: 'warning' })
    } finally {
      setBusy(false)
    }
  }
  return (
    <div
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-background"
      data-isolation-dock={id}
    >
      <div className="flex h-10 shrink-0 items-center gap-1 border-b px-2">
        <PaneIcon icon={Shield01Icon} />
        <span className="min-w-0 flex-1 truncate text-sm font-medium">
          {t('isolation.workbench')} · {target.name}
        </span>
        <button
          type="button"
          className="app-region-no-drag shrink-0 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            try {
              const response = await window.kettu.app.isolation?.({ action: 'settings', id, key })
              if (!response || response.error) throw Error('failed')
              if (response.settingsPending)
                toast(t('isolation.loginFirst'), undefined, { duration: 8200 })
            } catch {
              toast(t('isolation.error.failed'), undefined, { tone: 'warning' })
            } finally {
              setBusy(false)
            }
          }}
        >
          {t('isolation.actions.settings')}
        </button>
        <DockButton label={t('isolation.manage')} onClick={() => openSettings('isolation')}>
          <PaneIcon icon={Settings02Icon} />
        </DockButton>
        {expand && (
          <DockButton
            className="max-xl:hidden!"
            label={wide ? t('isolation.split') : t('isolation.expand')}
            onClick={expand}
          >
            <PaneIcon icon={wide ? MinimizeScreenIcon : FullScreenIcon} />
          </DockButton>
        )}
        <DockButton label={t('isolation.popout')} disabled={busy} onClick={() => void leave(true)}>
          <PaneIcon icon={ArrowUpRight01Icon} />
        </DockButton>
        <DockButton label={t('isolation.close')} disabled={busy} onClick={() => void leave(false)}>
          <PaneIcon icon={Cancel01Icon} />
        </DockButton>
      </div>
      {target.panel &&
        (target.canControl ? (
          <BrowserAccess key={key} target={target} />
        ) : (
          <div className="shrink-0 border-b px-3 py-2 text-xs text-muted-foreground">
            {t('isolation.manualBrowser')}
          </div>
        ))}
      <div ref={area} className="min-h-0 flex-1 bg-muted/30" />
    </div>
  )
}
