// Huli: Kite's own checks of the device tools' arguments, kept when Kettu trimmed tools.test.ts:
// nothing an agent passes reaches agent-device's command line as a flag, another command, or a
// path past the session's folder.

import { describe, expect, it, vi } from 'vitest'
import type { DeviceAccessAnswer, DeviceCall, DeviceCallAnswer } from '@shared/device-agent'
import { actionOf, DeviceArgsError, DeviceTools, type DeviceToolDeps } from './tools'

const caller = { sessionId: 's1', project: '/work/app' }
const SIM = 'ios-sim:0E02CA7B-60D9-40F6-BCE1-C66A3DECAAEF'

// By default the user connected the simulator to the session, so the agent asks before using it.
function tools(
  answer: DeviceAccessAnswer,
  always: string[] = [],
  device: { kind: string; sessionId: string | null } = { kind: 'simulator', sessionId: 's1' },
  extra: Partial<DeviceToolDeps> = {},
) {
  const calls: DeviceCall[] = []
  const stored = new Set(always)
  const deps: DeviceToolDeps = {
    call: async (call): Promise<DeviceCallAnswer> => {
      calls.push(call)
      if (call.kind === 'list') {
        const listed = { id: SIM, name: 'iPhone 17 Pro', ...device }
        return { result: { text: '', value: { devices: [listed] } } }
      }
      return { result: { text: 'done' } }
    },
    sessionOf: (sessionId) => sessionId,
    agentName: () => 'Claude Code',
    projectOf: () => '/work/app',
    ask: vi.fn(async () => answer),
    alwaysAllowed: (id) => stored.has(id),
    allowAlways: (id) => stored.add(id),
    ...extra,
  }
  return { tools: new DeviceTools(deps), deps, calls, stored }
}

describe('the agent-device commands the tools pass on', () => {
  it('refuses arguments that do not fit the command', () => {
    const refused: [Parameters<typeof actionOf>[0], Record<string, unknown>][] = [
      ['device_wait', {}],
      ['device_wait', { text: 'a', selector: 'label="b"' }],
      ['device_wait', { selector: '500' }],
      ['device_wait', { selector: '@e3' }],
      ['device_wait', { selector: 'stable' }],
      ['device_wait', { text: 'a', quietMs: 100 }],
      ['device_wait', { text: 'a', timeoutMs: 600_000 }],
      ['device_find', { query: 'label' }],
      ['device_find', { query: 'x', action: 'delete' }],
      ['device_find', { query: 'x', action: 'fill' }],
      ['device_find', { query: 'x', value: 'y' }],
      ['device_find', { query: 'x', timeoutMs: 1000 }],
      ['device_is', { predicate: 'gone', selector: 'label="x"' }],
      ['device_is', { predicate: 'text', selector: 'label="x"' }],
      ['device_get', { format: 'html', ref: 'e1' }],
      ['device_get', { format: 'text' }],
      ['device_get', { format: 'text', ref: 'e1', selector: 'label="x"' }],
      ['device_alert', { action: 'tap' }],
      ['device_alert', { action: 'accept', timeoutMs: 1000 }],
      ['device_keyboard', { action: 'type' }],
      ['device_snapshot', { level: 'full' }],
      ['device_is', { predicate: 'visible', selector: 'label="x"\u0007' }],
    ]
    for (const [tool, input] of refused) {
      expect(() => actionOf(tool, input), `${tool} ${JSON.stringify(input)}`).toThrow(
        DeviceArgsError,
      )
    }
  })

  it('accepts both agent-device 0.22+ (-sN) and legacy (~sN) pinned snapshot refs', () => {
    expect(actionOf('device_tap', { ref: '@e12-s4' })).toEqual({
      type: 'tap',
      ref: '@e12-s4',
      long: false,
    })
    expect(actionOf('device_tap', { ref: 'e12-s4' })).toEqual({
      type: 'tap',
      ref: '@e12-s4',
      long: false,
    })
    expect(actionOf('device_tap', { ref: '@e12~s4' })).toEqual({
      type: 'tap',
      ref: '@e12~s4',
      long: false,
    })
    expect(() => actionOf('device_tap', { ref: '@e12--flag' })).toThrow(DeviceArgsError)
  })

  it('rebuilds each batch step from the keys its command takes', () => {
    expect(
      actionOf('device_batch', {
        steps: [
          { command: 'press', input: { ref: 'e12', settle: true } },
          { command: 'fill', input: { selector: 'id="email"', text: 'qa@example.com' } },
          { command: 'fill', input: { ref: '@e3', text: '' } },
          { command: 'scroll', input: { direction: 'down', until: 'label="Privacy"' } },
          { command: 'wait', input: { text: 'Saved', timeoutMs: 3000 } },
          {
            command: 'find',
            input: { query: 'Done', locator: 'label', action: 'click', last: true },
          },
          { command: 'is', input: { predicate: 'visible', selector: 'label="Done"' } },
          { command: 'snapshot', input: { interactiveOnly: true } },
          { command: 'home' },
        ],
        level: 'digest',
      }),
    ).toEqual({
      type: 'batch',
      stopOnError: true,
      level: 'digest',
      steps: [
        { command: 'press', input: { ref: '@e12', settle: true } },
        { command: 'fill', input: { selector: 'id="email"', text: 'qa@example.com' } },
        { command: 'fill', input: { ref: '@e3', text: '' } },
        { command: 'scroll', input: { direction: 'down', until: 'label="Privacy"' } },
        { command: 'wait', input: { text: 'Saved', timeoutMs: 3000 } },
        {
          command: 'find',
          input: { query: 'Done', locator: 'label', action: 'click', last: true },
        },
        { command: 'is', input: { predicate: 'visible', selector: 'label="Done"' } },
        { command: 'snapshot', input: { interactiveOnly: true } },
        { command: 'home', input: {} },
      ],
    })
  })

  it('refuses batch steps outside what it runs', () => {
    const refused: unknown[] = [
      [],
      Array.from({ length: 21 }, () => ({ command: 'home' })),
      [{ command: 'install', input: { path: '/tmp/evil.app' } }],
      [{ command: 'open', input: { app: 'com.apple.Preferences' } }],
      [{ command: 'press', input: { ref: '@e1', session: 'other' } }],
      [{ command: 'press', input: { ref: '@e1', selector: 'label="x"' } }],
      [{ command: 'press', input: {} }],
      [{ command: 'type', input: { text: 'a', out: '/tmp/x' } }],
      [{ command: 'snapshot', input: { scope: 'a\u0000' } }],
      [{ command: 'wait', input: { text: 'a', stable: true } }],
      [{ command: 'home', input: {}, args: ['--help'] }],
      [{ command: 'press', input: 'ref=@e1' }],
      ['press @e1'],
    ]
    for (const steps of refused) {
      expect(() => actionOf('device_batch', { steps }), JSON.stringify(steps)).toThrow(
        DeviceArgsError,
      )
    }
  })

  it('checks a push payload for the platform it goes to', () => {
    expect(
      actionOf('device_push', { deviceId: SIM, payload: { aps: { alert: 'Hi', badge: 1 } } }),
    ).toEqual({ type: 'push', payload: { aps: { alert: 'Hi', badge: 1 } } })
    expect(
      actionOf('device_push', {
        deviceId: 'android:emulator-5554',
        app: 'com.example',
        payload: {
          action: 'com.example.PUSH',
          receiver: 'com.example/.PushReceiver',
          extras: { title: 'Hi; rm -rf /', count: 2, silent: true },
        },
      }),
    ).toEqual({
      type: 'push',
      app: 'com.example',
      payload: {
        action: 'com.example.PUSH',
        receiver: 'com.example/.PushReceiver',
        extras: { title: 'Hi; rm -rf /', count: 2, silent: true },
      },
    })
  })

  it('refuses paths, names and payloads that could reach past the session folder or a flag', () => {
    const android = 'android:emulator-5554'
    const refused: [Parameters<typeof actionOf>[0], Record<string, unknown>][] = [
      ['device_record_start', { name: '../escape' }],
      ['device_record_start', { name: '--out=/tmp/x' }],
      ['device_record_start', { name: '.hidden' }],
      ['device_record_start', { name: 'a/b' }],
      ['device_screenshot_compare', { baseline: '/etc/passwd.png' }],
      ['device_screenshot_compare', { baseline: 'C:\\Windows\\x.png' }],
      ['device_screenshot_compare', { baseline: '~/x.png' }],
      ['device_screenshot_compare', { baseline: 'screens/../../x.png' }],
      ['device_screenshot_compare', { baseline: '\\\\server\\share\\x.png' }],
      ['device_screenshot_compare', { baseline: 'screens/-x.png' }],
      ['device_screenshot_compare', { baseline: 'screens/home.jpg' }],
      ['device_screenshot_compare', { baseline: 'screens/a:b.png' }],
      ['device_screenshot_compare', { threshold: 2 }],
      ['device_screenshot_compare', { update: true }],
      ['device_network', { limit: 0 }],
      ['device_network', { include: 'all' }],
      ['device_set_permission', { app: 'com.example', permission: 'camera', state: 'revoke' }],
      ['device_set_permission', { app: 'com.example', permission: 'siri', state: 'grant' }],
      [
        'device_set_permission',
        { app: 'com.example', permission: 'camera', state: 'grant', grant: true },
      ],
      ['device_reset_app', { deviceId: SIM, app: '--all' }],
      ['device_reset_app', { deviceId: android, app: 'com.example', keychain: true }],
      ['device_push', { deviceId: SIM, payload: { alert: 'no aps' } }],
      ['device_push', { deviceId: SIM, payload: [] }],
      ['device_push', { deviceId: SIM, payload: { aps: { alert: 'x'.repeat(5000) } } }],
      ['device_push', { deviceId: 'ios:00008110-0001', payload: { aps: {} } }],
      ['device_push', { deviceId: SIM, app: '-x', payload: { aps: {} } }],
      ['device_push', { deviceId: android, payload: { extras: { a: { nested: 1 } } } }],
      ['device_push', { deviceId: android, payload: { extras: { 'a b': 'x' } } }],
      ['device_push', { deviceId: android, payload: { action: '-n evil/.X' } }],
      ['device_push', { deviceId: android, payload: { receiver: 'evil' } }],
      ['device_push', { deviceId: android, payload: { component: 'x' } }],
    ]
    for (const [tool, input] of refused) {
      expect(() => actionOf(tool, input), `${tool} ${JSON.stringify(input)}`).toThrow(
        DeviceArgsError,
      )
    }
  })

  it('answers a malformed call with invalid_params, before the device sees it', async () => {
    const { tools: subject, calls } = tools('session')
    const result = await subject.call(caller, 'device_batch', {
      deviceId: SIM,
      steps: [{ command: 'install', input: {} }],
    })
    expect(result.structuredContent).toMatchObject({ code: 'invalid_params' })
    expect(calls.filter((call) => call.kind === 'action')).toHaveLength(0)
  })
})
