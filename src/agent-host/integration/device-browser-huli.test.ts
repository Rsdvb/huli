// Huli: Kite's own case of where an agent's browser calls go, kept when Kettu trimmed
// device-browser.test.ts: a desktop host's agent keeps to its own browser, never the browser (and
// sign-ins) of the desktop app that watched the session. A unit test, here because a root
// agent-host test must pair with a module of its name.

import { describe, expect, it } from 'vitest'
import { browserTarget, type BrowserPorts } from '../device-browser'

describe('browserTarget', () => {
  const viewer = { id: 'b'.repeat(32), name: 'DESKTOP-N120658', browser: true as const }
  const sender = { portId: 'port-b', device: viewer }
  const ports = (open: boolean): BrowserPorts => ({
    deviceOf: (portId) => (open && portId === 'port-b' ? viewer : null),
    browserPort: () => null,
  })

  it("keeps a desktop host's calls on its own browser whoever sent the turn", () => {
    // The owner watched a session of DESKTOP-7M5UN44 from DESKTOP-N120658: its agent must not
    // drive the viewer's browser, with the viewer's sign-ins, nor lose the tabs it opened.
    expect(browserTarget(sender, ports(true), true)).toEqual({ kind: 'main' })
    expect(browserTarget(sender, ports(false), true)).toEqual({ kind: 'main' })
    expect(browserTarget(null, ports(true), true)).toEqual({ kind: 'main' })
  })

  it("sends a daemon's calls to the desktop app that sent the turn, which has the browser", () => {
    expect(browserTarget(sender, ports(true), false)).toEqual({ kind: 'device', portId: 'port-b' })
    expect(browserTarget(sender, ports(false), false)).toEqual({ kind: 'gone' })
    expect(
      browserTarget({ portId: 'phone', device: { id: 'p', name: 'Phone' } }, ports(true), false),
    ).toEqual({ kind: 'main' })
  })
})
