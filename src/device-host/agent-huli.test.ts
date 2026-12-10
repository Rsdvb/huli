// Huli: Kite's own cases of the agent-device commands, kept when Kettu trimmed agent.test.ts: what
// an agent writes never reads as a flag, a platform tool's command holds only what Kite made, and
// a file is written only inside the session's folder.

import { EventEmitter } from 'node:events'
import {
  existsSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DeviceAction } from '@shared/device-agent'
import type { FoundDevice, Tools } from './discovery'

// The agent-device command lines the device host runs, each answering as `answer` says, and the
// platform tools' (adb, simctl, ps) as `execAnswer` says.
const runs: string[][] = []
let answer: (args: string[]) => { code: number; stdout: string } = () => ({ code: 0, stdout: 'ok' })
const execs: { file: string; args: string[] }[] = []
let execAnswer: (file: string, args: string[]) => string = () => ''

vi.mock('node:child_process', () => ({
  execFile: (
    file: string,
    args: string[],
    _options: unknown,
    callback: (error: Error | null, stdout: string, stderr: string) => void,
  ) => {
    execs.push({ file, args })
    const stdout = execAnswer(file, args)
    setImmediate(() => callback(null, stdout, ''))
  },
  spawn: (_file: string, argv: string[]) => {
    const args = argv.slice(1)
    runs.push(args)
    const child = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      kill: vi.fn(),
    })
    const { code, stdout } = answer(args)
    setImmediate(() => {
      child.stdout.emit('data', Buffer.from(stdout))
      child.emit('exit', code)
    })
    return child
  },
}))

vi.mock('./runtime', () => ({
  packageRoot: () => '/kite/node_modules/agent-device',
  nodeCommand: (env: NodeJS.ProcessEnv) => ({ file: 'node', env }),
}))

const { AgentActions } = await import('./agent')

const simulator = {
  id: 'ios-sim:SIM',
  platform: 'ios',
  kind: 'simulator',
  target: 'SIM',
} as unknown as FoundDevice

const emulator = {
  id: 'android:emulator-5554',
  platform: 'android',
  kind: 'emulator',
  target: 'emulator-5554',
} as unknown as FoundDevice

const ADB = '/sdk/platform-tools/adb'

function actions() {
  return new AgentActions(
    '/data',
    async () => ({}),
    async () => ({ xcrun: null, adb: ADB, emulator: null }) as unknown as Tools,
    () => {},
  )
}

const ok = { code: 0, stdout: 'ok' }
const json = (data: unknown) => ({ code: 0, stdout: JSON.stringify({ success: true, data }) })
const signal = () => new AbortController().signal
const tail = (args: string[]) => args.slice(args.indexOf('--') + 1)
const made: string[] = []
/** A session folder of its own, as the disk names it. */
function sessionFolder(): string {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), 'kite-device-')))
  made.push(folder)
  return folder
}

afterAll(() => {
  for (const folder of made) rmSync(folder, { recursive: true, force: true })
})

/** The command line one action runs, after the session it opens first. */
async function commandOf(action: DeviceAction): Promise<string[]> {
  runs.length = 0
  await actions().run('s1', simulator, action, signal())
  return runs.at(-1)!
}

beforeEach(() => {
  answer = () => ok
  execAnswer = () => ''
  execs.length = 0
  runs.length = 0
})

describe('the agent-device commands', () => {
  it('put what the agent wrote after --, where no word reads as a flag', async () => {
    const typed = await commandOf({ type: 'type', text: '--udid=OTHER' })
    expect(typed.slice(typed.indexOf('--'))).toEqual(['--', '--udid=OTHER'])
    const filled = await commandOf({ type: 'fill', ref: '@e3', text: '--out=/tmp/x' })
    expect(filled[0]).toBe('fill')
    expect(filled.slice(filled.indexOf('--'))).toEqual(['--', '@e3', '--out=/tmp/x'])
  })

  it('pass payloads, apps and settings after --, where no word reads as a flag', async () => {
    const pushed = await commandOf({
      type: 'push',
      app: 'com.example',
      payload: { aps: { alert: '--udid=OTHER' } },
    })
    expect(pushed[0]).toBe('push')
    expect(tail(pushed)).toEqual(['com.example', '{"aps":{"alert":"--udid=OTHER"}}'])
    expect(await commandOf({ type: 'reset_app', app: 'com.example', keychain: false })).toEqual([
      'settings',
      '--session',
      expect.stringMatching(/^kettu-/),
      '--',
      'clear-app-state',
      'com.example',
    ])
    const permission = await commandOf({
      type: 'permission',
      app: 'com.example',
      permission: 'camera',
      state: 'reset',
    })
    expect(permission).toEqual(expect.arrayContaining(['--app', 'com.example']))
    expect(tail(permission)).toEqual(['permission', 'reset', 'camera'])
  })
})

describe('files and platform tools', () => {
  it('write no baseline through a link that leads out of the session folder', async () => {
    const folder = sessionFolder()
    const outside = sessionFolder()
    const link = path.join(folder, 'screens')
    // A junction on Windows needs no administrator; elsewhere it is a plain link.
    symlinkSync(outside, link, 'junction')
    answer = (args) => {
      if (args[0] === 'screenshot') writeFileSync(tail(args)[0]!, 'png')
      return ok
    }
    try {
      await expect(
        actions().run(
          's1',
          simulator,
          { type: 'screenshot_compare', baseline: 'screens/home.png' },
          signal(),
          folder,
        ),
      ).rejects.toThrow(/out of this session/)
      expect(existsSync(path.join(outside, 'home.png'))).toBe(false)
    } finally {
      unlinkSync(link)
    }
  })

  it("sample the app's CPU with commands made of the serial and the pid alone", async () => {
    const stat = (ticks: number) =>
      `4321 (com.example) S 1 1 0 0 -1 0 0 0 0 0 ${ticks} 0 0 0 20 0 1 0 100 0 0`
    execAnswer = (_file, args) =>
      args.includes('pidof')
        ? '4321\n'
        : [stat(100), '500.00 900.00', stat(150), '501.00 902.00'].join('\n')
    answer = (args) =>
      args[0] === 'perf' ? json({ metrics: { memory: { totalPssKb: 1024 } } }) : ok
    const agent = actions()
    await expect(agent.run('s1', emulator, { type: 'perf' }, signal())).rejects.toMatchObject({
      code: 'no_app',
    })
    await agent.run('s1', emulator, { type: 'launch', app: 'com.example' }, signal())
    await agent.run('s1', emulator, { type: 'perf' }, signal())
    expect(execs.map((exec) => exec.args)).toEqual([
      ['-s', 'emulator-5554', 'shell', 'pidof', 'com.example'],
      [
        '-s',
        'emulator-5554',
        'shell',
        'cat /proc/4321/stat /proc/uptime; sleep 1; cat /proc/4321/stat /proc/uptime',
      ],
    ])
  })
})
