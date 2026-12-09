// Huli: the routes to a computer and how each went, as Add computer lists them live and a
// computer's page shows them under 连接诊断, with 复制诊断信息, which copies the routes' kinds,
// addresses and causes and never the pairing link, a key or a token.

import { useEffect, useState } from 'react'
import { Copy01Icon, RefreshIcon, Tick02Icon } from '@hugeicons/core-free-icons'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import {
  diagnosticsText,
  type HostRouteReport,
  type RouteAttempt,
  type RouteTry,
} from '@shared/remote/route-diag'
import type { HostStatus } from '@shared/remote/hosts'
import { Icon } from '@renderer/components/affect/app-shell'
import { TurnDots } from '@renderer/features/session/turn-dots'
import { shortAgo } from '@renderer/lib/format'
import { errorMessage } from '@renderer/lib/host'
import { platform } from '@renderer/lib/platform'
import { useAppInfo } from '@renderer/lib/use-app-info'
import { useNow } from '@renderer/lib/use-now'
import { ControlError, SetButton } from './controls'
import { routeFailureText, routeKindText } from './route-text'
import { GroupLabel, GroupNote, RowGroup } from './rows'

type T = TFunction<'settings'>

function stateOf(route: RouteTry | RouteAttempt): RouteTry['state'] {
  return 'state' in route ? route.state : route.ok ? 'ok' : 'failed'
}

/** The line after a route's name: trying, succeeded in how long, or why it failed. */
function outcomeText(t: T, route: RouteTry | RouteAttempt): string {
  const state = stateOf(route)
  if (state === 'trying') return t('remote.routes.trying')
  if (state === 'ok') {
    return route.ms ? t('remote.routes.okIn', { ms: Math.round(route.ms) }) : t('remote.routes.ok')
  }
  return routeFailureText(t, route.kind, route.failure ?? 'error')
}

const TONE = { trying: 'warn', ok: 'ok', failed: 'bad' } as const

/** One route: a dot, its kind and address, and how it went. */
function RouteLine({ route, extra }: { route: RouteTry | RouteAttempt; extra?: string }) {
  const { t } = useTranslation('settings')
  const state = stateOf(route)
  const own = 'own' in route && route.own === true
  return (
    <li className="k-route" data-state={state}>
      {state === 'trying' ? (
        <TurnDots phase="working" className="size-3" />
      ) : (
        <span aria-hidden className="k-dot" data-tone={TONE[state]} />
      )}
      <span className="k-route__name">
        <b>{routeKindText(t, route.kind, own)}</b>
        {route.label && <span className="k-mono">{route.label}</span>}
      </span>
      <span className="k-route__state">
        {outcomeText(t, route)}
        {extra && <span className="k-route__when"> · {extra}</span>}
      </span>
    </li>
  )
}

/** The routes a pairing tries, live: each with its state and, once it failed, why. */
export function RouteList({ routes }: { routes: readonly RouteTry[] }) {
  const { t } = useTranslation('settings')
  if (routes.length === 0) return null
  return (
    <ul className="k-routes" aria-label={t('remote.routes.label')} aria-live="polite">
      {routes.map((route) => (
        <RouteLine key={route.key} route={route} />
      ))}
    </ul>
  )
}

/** Copies the diagnostics `build` makes, and says so for a moment. */
export function CopyDiagnostics({ build }: { build: (version: string) => string }) {
  const { t } = useTranslation('settings')
  const info = useAppInfo()
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(timer)
  }, [copied])
  return (
    <>
      <ControlError error={error} />
      <SetButton
        size="md"
        variant="ghost"
        icon={<Icon icon={copied ? Tick02Icon : Copy01Icon} size={14} />}
        onClick={() => {
          setError(null)
          navigator.clipboard.writeText(build(info?.version ?? '?')).then(
            () => setCopied(true),
            (err: unknown) => setError(errorMessage(err)),
          )
        }}
      >
        {t(copied ? 'remote.routes.copied' : 'remote.routes.copy')}
      </SetButton>
    </>
  )
}

type Test = 'all' | 'direct' | 'relay'

/**
 * 连接诊断 on a computer's page: each route it is known at, the last try of each and why it
 * failed, and tests of all routes, the direct ones or the relay. Read when the page opens and
 * after each test; nothing runs while it shows.
 */
export function HostDiagnosticsGroup({ host }: { host: HostStatus }) {
  const { t } = useTranslation('settings')
  const now = useNow()
  const [report, setReport] = useState<HostRouteReport | null>(null)
  const [testing, setTesting] = useState<Test | null>(null)
  const [error, setError] = useState<string | null>(null)
  const online = host.connection.state === 'online'
  // The connection changing is a new try whose routes are worth reading again.
  const connectionKey = host.connection.state
  useEffect(() => {
    let live = true
    window.kettu.hosts.routes(host.id).then(
      (next) => {
        if (live) setReport(next)
      },
      () => {},
    )
    return () => {
      live = false
    }
  }, [host.id, connectionKey])
  const test = (which: Test): void => {
    setTesting(which)
    setError(null)
    window.kettu.hosts
      .routes(host.id, which)
      .then(setReport, (err: unknown) => setError(errorMessage(err)))
      .finally(() => setTesting(null))
  }
  const attempts = new Map((report?.attempts ?? []).map((attempt) => [attempt.key, attempt]))
  const routes = report?.routes ?? []
  const facts = [
    `connection: ${host.connection.state}`,
    ...(report?.relayFailure ? [`relay not tried: ${report.relayFailure}`] : []),
  ]
  return (
    <section aria-label={t('remote.diag.title')} className="k-group">
      <GroupLabel
        group={{
          id: 'diagnostics',
          label: t('remote.diag.title'),
          actions: (
            <CopyDiagnostics
              build={(version) =>
                diagnosticsText({
                  action: 'connection diagnostics',
                  app: { version, platform },
                  outcome: online ? 'online' : 'not connected',
                  routes: routes.map(
                    (route) =>
                      attempts.get(route.key) ?? {
                        ...route,
                        state: 'trying' as const,
                        label: route.label,
                      },
                  ),
                  facts,
                })
              }
            />
          ),
        }}
      />
      <RowGroup>
        <div className="ui-sg-row k-route-block">
          {report === null ? (
            <p className="ui-sg-hint">{t('remote.diag.loading')}</p>
          ) : (
            <ul className="k-routes">
              {routes.map((route) => {
                const attempt = attempts.get(route.key)
                return attempt ? (
                  <RouteLine
                    key={route.key}
                    route={{ ...attempt, label: attempt.label || route.label }}
                    extra={shortAgo(attempt.at, now)}
                  />
                ) : (
                  <li key={route.key} className="k-route" data-state="none">
                    <span aria-hidden className="k-dot" />
                    <span className="k-route__name">
                      <b>{routeKindText(t, route.kind)}</b>
                      {route.label && <span className="k-mono">{route.label}</span>}
                    </span>
                    <span className="k-route__state">
                      {route.kind === 'relay' && report.relayFailure
                        ? routeFailureText(t, 'relay', report.relayFailure)
                        : t('remote.diag.untried')}
                    </span>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
        {!report?.ssh && (
          <div className="ui-sg-row k-route-actions">
            <ControlError error={error} />
            <SetButton
              loading={testing === 'all'}
              disabled={testing !== null}
              icon={<Icon icon={RefreshIcon} size={14} />}
              onClick={() => test('all')}
            >
              {t('remote.diag.testAll')}
            </SetButton>
            <SetButton
              disabled={testing !== null}
              loading={testing === 'direct'}
              onClick={() => test('direct')}
            >
              {t('remote.diag.testDirect')}
            </SetButton>
            <SetButton
              disabled={testing !== null}
              loading={testing === 'relay'}
              onClick={() => test('relay')}
            >
              {t('remote.diag.testRelay')}
            </SetButton>
          </div>
        )}
      </RowGroup>
      <GroupNote>{t('remote.diag.note')}</GroupNote>
    </section>
  )
}
