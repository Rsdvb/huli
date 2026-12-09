// Huli: 这台电脑可以被谁连接: each way a device reaches this computer (the local network,
// Tailscale, Kite Cloud's relay, the owner's own relay), whether it works now, and in plain words
// why not. Read from the remote host's report, which already says all of it.

import { useTranslation } from 'react-i18next'
import { addressKind } from '@shared/remote/link-log'
import type { DirectAddress } from '@shared/remote/protocol'
import type { RemoteStatus } from '@shared/remote/status'
import { useHostScope } from '@renderer/stores/host-scope'
import { addressText } from '@shared/remote/address'
import { useCloudOffHere } from './use-cloud-off-here'
import { useRemoteT } from './remote-words'

type Tone = 'ok' | 'warn' | 'bad' | 'off'

const WAY_NAMES = {
  lan: 'hosts.via.lanDirect',
  tailscale: 'hosts.via.short.tailscale',
  relay: 'hosts.via.relay',
  own: 'hosts.via.ownRelay',
} as const

interface Way {
  id: 'lan' | 'tailscale' | 'relay' | 'own'
  tone: Tone
  /** What it is, then where or why not. */
  detail: string
}

function addressesOf(status: RemoteStatus | null, kind: 'lan' | 'tailscale'): DirectAddress[] {
  const direct = status?.direct
  if (direct?.state !== 'listening') return []
  return direct.addresses.filter((address) => addressKind(address.host) === kind)
}

/** The ways in, as a list with a dot each; under the remote access switch. */
export function ReachRoutes() {
  const t = useRemoteT()
  const { t: ts } = useTranslation('settings')
  const { useRemoteStore, useSettingsStore } = useHostScope()
  const status = useRemoteStore((s) => s.status)
  const enabled = useSettingsStore((s) => s.settings.remote.enabled)
  const directOn = useSettingsStore((s) => s.settings.remote.direct.enabled)
  const officialOn = useSettingsStore((s) => s.settings.remote.relay)
  const ownOn = useSettingsStore((s) => s.settings.remote.ownRelayEnabled)
  const cloudOff = useCloudOffHere()
  const ways: Way[] = []
  const direct = status?.direct
  const off = (detail: string): Pick<Way, 'tone' | 'detail'> => ({ tone: 'off', detail })
  const directWay = (kind: 'lan' | 'tailscale'): Pick<Way, 'tone' | 'detail'> => {
    if (!enabled) return off(t('reach.allOff'))
    if (!direct || direct.state === 'off') {
      return directOn
        ? { tone: 'warn', detail: ts('remote.status.starting') }
        : off(t('reach.directOff'))
    }
    if (direct.state === 'failed') {
      return { tone: 'bad', detail: ts(`remote.status.cannotListenHint.${direct.reason}`) }
    }
    const found = addressesOf(status, kind)
    if (found.length === 0) {
      return off(t(kind === 'lan' ? 'reach.noLan' : 'reach.noTailscale'))
    }
    return {
      tone: 'ok',
      detail: found.slice(0, 3).map(addressText).join('  '),
    }
  }
  ways.push({ id: 'lan', ...directWay('lan') })
  ways.push({ id: 'tailscale', ...directWay('tailscale') })
  const relay = status?.relay
  if (!enabled) ways.push({ id: 'relay', ...off(t('reach.allOff')) })
  else if (cloudOff) ways.push({ id: 'relay', ...off(t('reach.cloudOff')) })
  else if (!officialOn || !relay || relay.state === 'off') {
    ways.push({ id: 'relay', ...off(t('reach.relayOff')) })
  } else if (relay.state === 'signed_out') {
    ways.push({ id: 'relay', tone: 'bad', detail: t('routes.failure.signedOut') })
  } else {
    const connected = relay.relays.filter((region) => region.connection.state === 'connected')
    const names = connected.map((region) => region.name ?? region.id).slice(0, 3)
    ways.push(
      connected.length > 0
        ? {
            id: 'relay',
            tone: 'ok',
            detail: t('reach.relayOn', { regions: names.join('、') }),
          }
        : relay.relays.some((region) => region.connection.state === 'connecting')
          ? { id: 'relay', tone: 'warn', detail: ts('remote.status.starting') }
          : { id: 'relay', tone: 'bad', detail: t('reach.failing') },
    )
  }
  const own = relay?.own
  if (ownOn || own) {
    const state = own?.connection?.state
    ways.push({
      id: 'own',
      ...(!enabled
        ? off(t('reach.allOff'))
        : state === 'connected'
          ? { tone: 'ok' as const, detail: own!.url.replace(/^https?:\/\//, '') }
          : state === 'connecting' || !state
            ? { tone: 'warn' as const, detail: ts('remote.status.starting') }
            : { tone: 'bad' as const, detail: t('reach.failing') }),
    })
  }
  return (
    <div className="ui-sg-row k-route-block">
      <ul className="k-routes">
        {ways.map((way) => (
          <li
            key={way.id}
            className="k-route"
            data-state={way.tone === 'ok' ? 'ok' : way.tone === 'bad' ? 'failed' : 'none'}
          >
            <span
              aria-hidden
              className="k-dot"
              data-tone={way.tone === 'off' ? undefined : way.tone}
            />
            <span className="k-route__name">
              <b>{ts(WAY_NAMES[way.id])}</b>
            </span>
            <span className="k-route__state">{way.detail}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
