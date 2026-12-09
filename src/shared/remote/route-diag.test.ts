// What a route report may carry: the diagnostics a user copies hold no pairing link, secret or
// token, and a report from another process is taken only when every field is what it should be.

import { describe, expect, it } from 'vitest'
import { parseHostPairingState } from './hosts'
import { diagnosticsText, parseHostRouteReport, parseRouteTries, type RouteTry } from './route-diag'

const routes: RouteTry[] = [
  {
    key: '192.168.1.5:4567',
    kind: 'lan',
    label: '192.168.1.5:4567',
    state: 'failed',
    failure: 'timeout',
    ms: 15000,
  },
  { key: '100.64.1.2:4567', kind: 'tailscale', label: '100.64.1.2:4567', state: 'ok', ms: 120 },
  { key: 'relay', kind: 'relay', label: '', state: 'failed', failure: 'signed_out' },
]

describe('diagnosticsText', () => {
  it('names each route and its cause, and nothing it was not given', () => {
    const text = diagnosticsText({
      action: 'add computer',
      app: { version: '1.2.3', platform: 'win32' },
      outcome: 'failed (unreachable)',
      routes,
      now: 0,
    })
    expect(text).toContain('- lan 192.168.1.5:4567: timeout 15000ms')
    expect(text).toContain('- tailscale 100.64.1.2:4567: ok 120ms')
    expect(text).toContain('- relay: not signed in to Kite Cloud')
    expect(text).not.toMatch(/pair#|secret|token=/)
  })

  it('cuts what is not printable ASCII from labels', () => {
    const text = diagnosticsText({
      action: 'x\u0000y',
      app: { version: '1', platform: 'p' },
      outcome: 'ok',
      routes: [{ key: 'k', kind: 'lan', label: 'a\nb', state: 'ok' }],
      now: 0,
    })
    expect(text).not.toContain('\u0000')
    expect(text.split('\n')).toContain('- lan a?b: ok')
  })
})

describe('parseRouteTries', () => {
  it('takes routes as sent', () => {
    expect(parseRouteTries(routes)).toEqual(routes)
  })

  it('refuses a route with an unknown cause, kind or state, or a control character', () => {
    expect(parseRouteTries([{ ...routes[0], failure: 'boom' }])).toBeNull()
    expect(parseRouteTries([{ ...routes[0], kind: 'wifi' }])).toBeNull()
    expect(parseRouteTries([{ ...routes[0], state: 'maybe' }])).toBeNull()
    expect(parseRouteTries([{ ...routes[0], label: 'a\u0007' }])).toBeNull()
    expect(parseRouteTries(new Array(25).fill(routes[1]))).toBeNull()
  })

  it('carries routes in a pairing that connects or failed, and refuses bad ones', () => {
    expect(parseHostPairingState({ state: 'connecting', routes })).toEqual({
      state: 'connecting',
      routes,
    })
    expect(parseHostPairingState({ state: 'failed', reason: 'unreachable', routes })).toEqual({
      state: 'failed',
      reason: 'unreachable',
      routes,
    })
    expect(parseHostPairingState({ state: 'connecting', routes: [{ key: 1 }] })).toBeNull()
  })
})

describe('parseHostRouteReport', () => {
  it('takes a report and refuses one with a bad attempt', () => {
    const report = {
      hostId: 'h',
      routes: [{ key: 'relay', kind: 'relay', label: 'relay.example' }],
      attempts: [{ key: 'relay', kind: 'relay', at: 1, ms: 2, ok: false, failure: 'offline' }],
      relayFailure: 'signed_out',
    }
    expect(parseHostRouteReport(report)).toEqual(report)
    expect(
      parseHostRouteReport({ ...report, attempts: [{ ...report.attempts[0], failure: 'x' }] }),
    ).toBeNull()
  })
})
