// What the phone asks of a computer must be something the computer serves to a device: every host
// method the phone names is one of HOST_METHODS or the owner's host-admin methods, and none is
// refused to devices. And every kind of thread entry has a place in the phone's EntryView, so an
// upstream merge that adds one cannot leave it drawn as nothing.

import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { HOST_METHODS } from '@shared/agent-host'
import { forbiddenToDevices } from '@shared/remote/allow-list'
import { isHostAdminMethod } from '@shared/remote/host-admin'
import { PREVIEW_CLOSE, PREVIEW_OPEN } from '@shared/dev-preview'
import { NOTIFICATIONS_GET, NOTIFICATIONS_SET } from '@shared/remote/push'
import { TERMINAL_METHODS } from '@shared/terminal-host'
import type { ThreadEntry } from '@shared/thread'

const SRC = path.resolve(import.meta.dirname, '..', 'src')

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) return sources(full)
    return /\.tsx?$/.test(name) ? [full] : []
  })
}

/** Each method the phone's code names at a call site, with where. */
function methodsCalled(): Map<string, string> {
  // link.request('x.y', …), call(link, 'x.y', …), admin(link, 'x.y'), requestOnce(link, 'x.y', …),
  // deliver(link, 'x.y', …), with a type argument or a line break anywhere between.
  const site =
    /\b(?:request|call|admin|requestOnce|deliver)(?:<[^>()]*>)?\(\s*(?:[\w.]+\s*,\s*)?'([a-z][a-zA-Z]*\.[a-z][a-zA-Z]*)'/g
  const found = new Map<string, string>()
  for (const file of sources(SRC)) {
    const text = readFileSync(file, 'utf8')
    for (const match of text.matchAll(site)) {
      if (!found.has(match[1]!)) found.set(match[1]!, path.relative(SRC, file))
    }
  }
  return found
}

/**
 * What the remote host answers itself or hands to the terminal host, beside the agent host's and
 * its owner's methods: `REMOTE_HOST_OWN` and the routing in `src/remote-host/server.ts`.
 */
const CHANNEL_METHODS = new Set<string>([
  NOTIFICATIONS_GET,
  NOTIFICATIONS_SET,
  PREVIEW_OPEN,
  PREVIEW_CLOSE,
  'media.read',
  'ports.list',
  'ports.forward',
  'ports.unforward',
  'artifacts.openFrame',
  'artifacts.closeFrame',
  'artifacts.frameRuntime',
  ...TERMINAL_METHODS,
])

describe('the methods the phone asks for', () => {
  const called = methodsCalled()
  const served = new Set<string>(HOST_METHODS)

  it('are found at the call sites', () => {
    // A pattern that stopped matching would pass everything below.
    expect(called.size).toBeGreaterThan(150)
    expect(called.has('sessions.queue')).toBe(true)
    expect(called.has('remote.removeDevice')).toBe(true)
    expect(called.has('sessions.detach')).toBe(true)
  })

  it('are each served to a device', () => {
    const unknown = [...called].filter(
      ([method]) =>
        !served.has(method) && !isHostAdminMethod(method) && !CHANNEL_METHODS.has(method),
    )
    expect(unknown.map(([method, file]) => `${method} (${file})`)).toEqual([])
  })

  it('are none refused to devices', () => {
    const refused = [...called].filter(([method]) => forbiddenToDevices(method, {}))
    expect(refused.map(([method, file]) => `${method} (${file})`)).toEqual([])
  })
})

/**
 * Every kind of thread entry. `satisfies` makes the type check fail when ThreadEntry gains a kind
 * this does not list, or loses one it does.
 */
const ENTRY_KINDS = {
  agent: true,
  artifact: true,
  bot_change: true,
  bot_channel_reply: true,
  bot_delivery: true,
  bot_dispatch: true,
  bot_event: true,
  bot_handoff: true,
  decision: true,
  extension_change: true,
  file_access: true,
  bot_notice: true,
  bot_receipt: true,
  bot_ssh_access: true,
  bot_target_access: true,
  bot_work_request: true,
  browser_origin: true,
  compaction: true,
  computer_app: true,
  computer_setup: true,
  control_ask: true,
  control_note: true,
  device_access: true,
  genui: true,
  git: true,
  market_publish: true,
  mcp_change: true,
  memory: true,
  notice: true,
  plan: true,
  plugin_approval: true,
  plugin_denial: true,
  problem_report: true,
  project_hooks: true,
  project_mcp: true,
  recall: true,
  remote_delegation: true,
  routine_change: true,
  secret_request: true,
  session_message: true,
  session_started: true,
  settings_change: true,
  ssh_access: true,
  ssh_alert: true,
  ssh_exec: true,
  subagent: true,
  surface_access: true,
  takeover: true,
  task_delivery: true,
  theme_change: true,
  thought: true,
  tool: true,
  turn_end: true,
  user: true,
} as const satisfies Record<ThreadEntry['kind'], true>

describe('the kinds of thread entries', () => {
  it('each have a case in EntryView', () => {
    const view = readFileSync(path.join(SRC, 'components', 'EntryView.tsx'), 'utf8')
    const missing = Object.keys(ENTRY_KINDS).filter((kind) => !view.includes(`case '${kind}':`))
    expect(missing).toEqual([])
  })

  it('end in a fallback, never in drawing nothing', () => {
    const view = readFileSync(path.join(SRC, 'components', 'EntryView.tsx'), 'utf8')
    expect(view).toMatch(/const unhandled: never = entry/)
    expect(view).not.toMatch(/default:\s*return null/)
  })
})
