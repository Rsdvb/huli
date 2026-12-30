// Agents' actions on devices, carried out by agent-device (MIT): one of its sessions per Kettu
// session and device, its state in Kettu's data folder, its update notice off. Kettu runs only the
// commands it builds here from checked arguments, the agent's words after `--`, where
// agent-device reads no flag.

import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, open, readFile, rename, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { deleteEnv, getEnv, type Env } from '../agent-host/find-command'
import {
  MAX_DEVICE_RECORDING_MS,
  type DeviceAction,
  type DeviceActionResult,
} from '@shared/device-agent'
import type { Platform } from '@shared/platform'
import { CaptureError, SessionFiles, exists } from './captures'
import {
  androidCpu,
  readAndroidCrashes,
  readIosSimulatorCrashes,
  simulatorCpu,
  tailLines,
  type CpuSample,
  type CrashReport,
} from './diagnostics'
import {
  classifyAndroidFailure,
  detectSilentAndroidActionFailure,
  extractAndroidDiagnosticLogPath,
} from './android-diagnostics'
import { run as runCommand, type FoundDevice, type Tools } from './discovery'
import {
  classifyPhysicalIosRunnerFailure,
  extractDiagnosticLogPath,
  findDevelopmentTeam,
  parseAgentDeviceFailureJson,
  readRunnerLogTail,
  type PhysicalIosRunnerProbeResult,
  type PhysicalIosRunnerProblem,
} from './ios-physical-setup'
import { nodeCommand, packageRoot } from './runtime'
import {
  compressDeviceScreenshotFile,
  type CompressedDeviceScreenshot,
} from './screenshot-compress'

const COMMAND_TIMEOUT_MS = 180_000
const PROBE_TIMEOUT_MS = 120_000
const ABORT_KILL_GRACE_MS = 2_000
const SESSION_CLOSE_TIMEOUT_MS = 2_000
const DAEMON_STOP_TIMEOUT_MS = 4_000
const DAEMON_REAP_WAIT_MS = 1_500
const DAEMON_REAP_KILL_WAIT_MS = 500
const DAEMON_REAP_POLL_MS = 50
export const IDLE_DAEMON_MS = 60_000
const MAX_OUTPUT = 512 * 1024
export const LOG_TAIL_INITIAL_BYTES = 64 * 1024
export const LOG_TAIL_MAX_BYTES = MAX_OUTPUT
const SPRINGBOARD = 'com.apple.springboard'
/** agent-device's own quiet window for `wait stable`, given when a timeout follows it. */
const STABLE_QUIET_MS = 500
/** The most a diagnostics answer carries, so one call cannot flood the agent's context. */
const MAX_ANSWER = 48 * 1024
/** The largest diff image a comparison shows inline; a larger one is only named. */
const MAX_INLINE_IMAGE = 4 * 1024 * 1024
const EMPTY_TOOLS: Pick<Tools, 'adb' | 'emulator'> = { adb: null, emulator: null }
const AGENT_DEVICE_DAEMON_CMD_RE =
  /(?:^|[\\/])dist[\\/]src[\\/](?:internal[\\/])?daemon\.js(?=$|[\s"'])|agent-device[^\n]*daemon\.js(?=$|[\s"'])/i

export class ActionError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly problem: PhysicalIosRunnerProblem | null = null,
  ) {
    super(message)
  }
}

function cli(): string {
  return path.join(packageRoot('agent-device'), 'bin', 'agent-device.mjs')
}

interface Output {
  code: number | null
  stdout: string
  stderr: string
}

/** A screen recording one session runs on one device, by agent-device session name. */
interface Recording {
  sessionId: string
  deviceId: string
  device: FoundDevice
  files: SessionFiles
  path: string
  startedAt: number
  /** Stops it at its limit; cleared once it stops. */
  timer: ReturnType<typeof setTimeout>
  /** Set once it began to stop, settling with what record stop answered. */
  stopped?: Promise<DeviceActionResult>
  atLimit?: boolean
}

/** What agent-device's `--json` answers: its `data`, or its error. */
function parsed(out: Output): Record<string, unknown> | null {
  try {
    const value = JSON.parse(out.stdout) as { data?: unknown }
    return typeof value.data === 'object' && value.data !== null
      ? (value.data as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

/** A value as JSON text of at most `MAX_ANSWER` characters. */
function jsonText(value: unknown): string {
  const text = JSON.stringify(value, null, 1)
  return text.length > MAX_ANSWER ? `${text.slice(0, MAX_ANSWER)}…` : text
}

function stamp(at: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}-${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}`
}

function clock(ms: number): string {
  const seconds = Math.round(ms / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

function megabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export interface AgentDeviceEnvInput {
  base: Env
  dataDir: string
  tools: Pick<Tools, 'adb' | 'emulator'>
  platform: Platform
  iosTeamId?: string | null
}

export interface AgentActionsOptions {
  /** Idle delay before stopping the background agent-device daemon after the last session closes. */
  idleDaemonMs?: number
  /** Injectable CLI runner for deterministic unit tests. */
  execCli?: (args: string[], signal: AbortSignal, env: Env, timeoutMs: number) => Promise<Output>
  /** Injectable process spawner for CLI abort/exit lifecycle unit tests. */
  spawnCli?: (command: string, args: readonly string[], options: SpawnOptions) => ChildProcess
  /** Grace period between SIGTERM and SIGKILL when aborting a CLI child process. */
  abortKillGraceMs?: number
  /** Injectable daemon state-file PID reader for unit tests. */
  readDaemonPid?: (stateDir: string) => Promise<number | null>
  /** Injectable fallback daemon reaper for unit tests. */
  reapDaemon?: (stateDir: string) => Promise<boolean>
  /** Injectable screenshot compressor for unit tests. */
  compressScreenshot?: (
    filePath: string,
    rawPng: Buffer,
    signal: AbortSignal,
  ) => Promise<CompressedDeviceScreenshot>
  /** Injectable UTF-8 log file reader for cross-platform unit tests. */
  readLogFile?: (filePath: string) => Promise<string>
}

interface ParsedLogsPath {
  file: string | null
  active: boolean | null
  failureMessage: string | null
  structured: boolean
}

const POSIX_LOG_PATH_RE = /(?:^|[\s"'=:])(\/[^\r\n"'`]*?\.log)(?=$|[\s"'`)\],;])/i
const WIN_DRIVE_LOG_PATH_RE = /(?:^|[\s"'=:])([A-Za-z]:[\\/][^\r\n"'`]*?\.log)(?=$|[\s"'`)\],;])/i
const WIN_UNC_LOG_PATH_RE = /(?:^|[\s"'=:])(\\\\[^\r\n"'`]*?\.log)(?=$|[\s"'`)\],;])/i

function nonEmptyTrimmed(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

/** Parses `agent-device logs path` output (JSON first, then space/Windows-aware plain text). */
function parseLogsPathOutput(stdout: string): ParsedLogsPath {
  const cleaned = stripVTControlCharacters(stdout).trim()
  if (cleaned.startsWith('{')) {
    try {
      const parsed = JSON.parse(cleaned) as Record<string, unknown>
      const data =
        parsed.data && typeof parsed.data === 'object'
          ? (parsed.data as Record<string, unknown>)
          : parsed
      return {
        file: nonEmptyTrimmed(data.path),
        active: typeof data.active === 'boolean' ? data.active : null,
        failureMessage: nonEmptyTrimmed(data.failureMessage) ?? nonEmptyTrimmed(data.failureReason),
        structured: true,
      }
    } catch {
      // Fall through to plain-text path extraction.
    }
  }
  for (const line of cleaned.split(/\r?\n/)) {
    const match =
      WIN_DRIVE_LOG_PATH_RE.exec(line) ??
      WIN_UNC_LOG_PATH_RE.exec(line) ??
      POSIX_LOG_PATH_RE.exec(line)
    if (match?.[1]) {
      return { file: match[1].trim(), active: null, failureMessage: null, structured: false }
    }
  }
  return { file: null, active: null, failureMessage: null, structured: false }
}

/** Strips user-specific paths from log error text before returning or logging it. */
function redactLogPaths(text: string, dataDir: string, extraPaths: readonly string[] = []): string {
  let out = text
  const targets = [...extraPaths, dataDir]
    .filter((entry) => entry.length > 0)
    .sort((a, b) => b.length - a.length)
  for (const target of targets) {
    out = out.split(target).join('<path>')
    const alt = target.includes('\\') ? target.replace(/\\/g, '/') : target.replace(/\//g, '\\')
    if (alt !== target) out = out.split(alt).join('<path>')
  }
  out = out.replace(/[A-Za-z]:[\\/][^\r\n"'`]*?\.log/gi, '<log-file>')
  out = out.replace(/\\\\[^\r\n"'`]*?\.log/gi, '<log-file>')
  out = out.replace(/\/[^\r\n"'`]*?\.log/gi, '<log-file>')
  return out.trim()
}

/** Formats an fs readFile error without leaking Node's embedded filesystem path. */
function formatLogReadReason(error: unknown, dataDir: string, file: string): string {
  const code = (error as NodeJS.ErrnoException | null)?.code
  switch (code) {
    case 'EACCES':
    case 'EPERM':
      return 'permission denied'
    case 'EISDIR':
      return 'log path points to a directory'
    case 'ENOENT':
      return 'log file not found'
    case 'EBUSY':
      return 'log file is busy'
    case 'ENOTDIR':
      return 'invalid log directory path'
    default:
      if (typeof code === 'string' && code.length > 0) return `filesystem error (${code})`
      return (
        redactLogPaths(error instanceof Error ? error.message : String(error), dataDir, [file]) ||
        'unknown read error'
      )
  }
}

export interface ReapDaemonDeps {
  platform?: Platform
  env?: Env
  readCommand?: (pid: number) => Promise<string | null>
  signal?: (pid: number, sig: NodeJS.Signals | 0) => boolean
  sleep?: (ms: number) => Promise<void>
  termWaitMs?: number
  killWaitMs?: number
}

export function agentDeviceStateDir(
  dataDir: string,
  platform: Platform = process.platform,
): string {
  const pathApi = platform === 'win32' ? path.win32 : path.posix
  return pathApi.join(dataDir, 'agent-device')
}

export function isAgentDeviceDaemonCommand(command: string): boolean {
  return AGENT_DEVICE_DAEMON_CMD_RE.test(command.trim())
}

/** Reads the PID recorded in `<stateDir>/daemon.json`, or null when absent/unusable. */
export async function readAgentDeviceDaemonPid(stateDir: string): Promise<number | null> {
  const infoPath = path.join(stateDir, 'daemon.json')
  const raw = await readFile(infoPath, 'utf8').catch(() => null)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as { pid?: unknown }
    const pid = parsed?.pid
    if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 1 || pid === process.pid) {
      return null
    }
    return pid
  } catch {
    return null
  }
}

function defaultSignal(pid: number, sig: NodeJS.Signals | 0): boolean {
  try {
    process.kill(pid, sig)
    return true
  } catch {
    return false
  }
}

async function defaultReadCommand(
  pid: number,
  platform: Platform,
  env: Env,
): Promise<string | null> {
  if (platform === 'win32') return null
  const psBin = platform === 'darwin' ? '/bin/ps' : 'ps'
  const out = await runCommand(psBin, ['-ww', '-o', 'command=', '-p', String(pid)], env).catch(
    () => null,
  )
  const trimmed = out?.trim()
  return trimmed ? trimmed : null
}

async function waitProcessExit(
  pid: number,
  waitMs: number,
  signal: (pid: number, sig: NodeJS.Signals | 0) => boolean,
  sleep: (ms: number) => Promise<void>,
): Promise<boolean> {
  for (let waited = 0; waited < waitMs; waited += DAEMON_REAP_POLL_MS) {
    if (!signal(pid, 0)) return true
    await sleep(Math.min(DAEMON_REAP_POLL_MS, waitMs - waited))
  }
  return !signal(pid, 0)
}

/**
 * Safety-net reaper for `<stateDir>/daemon.json`: removes stale records whose PID is gone, and
 * terminates a still-running `agent-device` `daemon.js` process only after verifying its command.
 */
export async function reapAgentDeviceDaemonByStateFile(
  stateDir: string,
  log: (message: string) => void,
  deps: ReapDaemonDeps = {},
): Promise<boolean> {
  const infoPath = path.join(stateDir, 'daemon.json')
  const pid = await readAgentDeviceDaemonPid(stateDir)
  if (pid === null) return false
  const signal = deps.signal ?? defaultSignal
  const sleep = deps.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)))
  if (!signal(pid, 0)) {
    await rm(infoPath, { force: true }).catch(() => undefined)
    return false
  }
  const platform = deps.platform ?? process.platform
  const command = deps.readCommand
    ? await deps.readCommand(pid)
    : await defaultReadCommand(pid, platform, deps.env ?? process.env)
  if (!command || !isAgentDeviceDaemonCommand(command)) {
    log(`Refused to signal pid ${pid} from agent-device daemon.json: command did not match daemon`)
    return false
  }
  log(`Stopping leftover agent-device daemon ${pid}`)
  const termWaitMs = deps.termWaitMs ?? DAEMON_REAP_WAIT_MS
  const killWaitMs = deps.killWaitMs ?? DAEMON_REAP_KILL_WAIT_MS
  if (signal(pid, 'SIGTERM')) {
    const exited = await waitProcessExit(pid, termWaitMs, signal, sleep)
    if (!exited && signal(pid, 'SIGKILL')) {
      await waitProcessExit(pid, killWaitMs, signal, sleep)
    }
  }
  await rm(infoPath, { force: true }).catch(() => undefined)
  return true
}

function setEnv(env: Env, name: string, value: string, platform: Platform): void {
  deleteEnv(env, name, platform)
  env[name] = value
}

function readPathEnv(env: Env, platform: Platform): string | undefined {
  const primary = getEnv(env, 'PATH', platform)
  if (platform !== 'win32') return primary
  const values: string[] = []
  if (primary) values.push(primary)
  for (const [key, value] of Object.entries(env)) {
    if (key.toUpperCase() === 'PATH' && value && !values.includes(value)) {
      values.push(value)
    }
  }
  return values.length > 0 ? values.join(path.win32.delimiter) : undefined
}

function uniqueToolDirs(dirs: string[], platform: Platform): string[] {
  const seen = new Set<string>()
  const unique: string[] = []
  for (const dir of dirs) {
    const key = platform === 'win32' ? dir.toLowerCase() : dir
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(dir)
  }
  return unique
}

/**
 * Builds the environment for spawning `agent-device`, preserving case-insensitive variables such
 * as `Path` on Windows and isolating daemon state inside Kettu's data directory.
 */
export function buildAgentDeviceEnv(input: AgentDeviceEnvInput): Env {
  const { base, dataDir, tools, platform, iosTeamId } = input
  const pathApi = platform === 'win32' ? path.win32 : path.posix
  const stateDir = agentDeviceStateDir(dataDir, platform)
  const env: Env = { ...base }

  setEnv(env, 'AGENT_DEVICE_HOME', stateDir, platform)
  setEnv(env, 'AGENT_DEVICE_STATE_DIR', stateDir, platform)
  setEnv(env, 'AGENT_DEVICE_NO_UPDATE_NOTIFIER', '1', platform)
  // AGENT_DEVICE_HOME holds only agent-device's config and plugins; its daemon, the daemon's log
  // and the sessions' request logs go where AGENT_DEVICE_STATE_DIR says. Two things stay in the
  // user's home: the CLI's own failure logs, hard-coded to os.homedir()/.agent-device/logs, which
  // only HOME or USERPROFILE would move, and adb, the emulator and Xcode read those too; and the
  // device claims, shared on purpose so that other agent-device users see Kite's.

  // agent-device looks for adb on PATH; an SDK Kettu found elsewhere, as Homebrew's, joins it.
  const dirs = uniqueToolDirs(
    [tools.adb, tools.emulator]
      .filter((file): file is string => !!file)
      .map((file) => pathApi.dirname(file)),
    platform,
  )
  if (dirs.length > 0) {
    const existingPath = readPathEnv(base, platform)
    setEnv(env, 'PATH', [...dirs, existingPath].filter(Boolean).join(pathApi.delimiter), platform)
    const sdk = tools.adb ? pathApi.dirname(pathApi.dirname(tools.adb)) : null
    if (
      sdk &&
      !getEnv(env, 'ANDROID_HOME', platform) &&
      !getEnv(env, 'ANDROID_SDK_ROOT', platform)
    ) {
      setEnv(env, 'ANDROID_HOME', sdk, platform)
    }
  }

  if (iosTeamId) {
    setEnv(env, 'AGENT_DEVICE_IOS_TEAM_ID', iosTeamId, platform)
  }

  return env
}

/** Decodes a tail slice starting mid-file without producing leading replacement characters. */
function decodeUtf8Tail(buffer: Buffer, fromMidFile: boolean): string {
  let start = 0
  if (fromMidFile) {
    // Skip any UTF-8 continuation bytes (10xxxxxx) left over from a split multi-byte character.
    while (start < buffer.length && (buffer[start]! & 0xc0) === 0x80) start += 1
  }
  return buffer.subarray(start).toString('utf8')
}

function countNewlines(text: string): number {
  let count = 0
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) count += 1
  return count
}

function formatBoundedTail(
  rawText: string,
  targetLines: number,
  fromMidFile: boolean,
  readBytes: number,
  totalBytes: number,
): { text: string; truncated: boolean; totalBytes: number } {
  if (rawText.length === 0) return { text: '', truncated: false, totalBytes }
  let body = rawText
  let truncated = false
  if (fromMidFile) {
    const firstNewline = body.indexOf('\n')
    if (firstNewline === -1) {
      truncated = true
    } else {
      body = body.slice(firstNewline + 1)
      if (countNewlines(body) + 1 < targetLines) truncated = true
    }
  }
  const lines = body.split('\n')
  const tail = lines.slice(-targetLines).join('\n')
  if (!truncated) return { text: tail, truncated: false, totalBytes }
  const notice = `[truncated: showing tail (${readBytes} of ${totalBytes} bytes)]`
  return { text: tail.length > 0 ? `${notice}\n${tail}` : notice, truncated: true, totalBytes }
}

/**
 * Reads at most `maxBytes` from the end of `filePath` to return the last `lines` lines without
 * loading multi-hundred-MB log files into memory.
 */
export async function readBoundedLogTail(
  filePath: string,
  lines: number,
  maxBytes = LOG_TAIL_MAX_BYTES,
): Promise<{ text: string; truncated: boolean; totalBytes: number }> {
  const targetLines = Math.max(1, Math.floor(lines))
  const byteCap = Math.max(1, Math.floor(maxBytes))
  const handle = await open(filePath, 'r')
  try {
    const stats = await handle.stat()
    if (stats.isDirectory()) {
      throw Object.assign(
        new Error(`EISDIR: illegal operation on a directory, read '${filePath}'`),
        {
          code: 'EISDIR',
        },
      )
    }
    const totalBytes = stats.size
    if (totalBytes <= 0) return { text: '', truncated: false, totalBytes: 0 }

    const maxReadable = Math.min(totalBytes, byteCap)
    let windowBytes = Math.min(maxReadable, Math.max(LOG_TAIL_INITIAL_BYTES, targetLines * 256))
    let decoded = ''
    let offset = 0
    let bytesRead = 0

    for (;;) {
      offset = totalBytes - windowBytes
      const buffer = Buffer.allocUnsafe(windowBytes)
      let filled = 0
      while (filled < windowBytes) {
        const res = await handle.read(buffer, filled, windowBytes - filled, offset + filled)
        if (res.bytesRead === 0) break
        filled += res.bytesRead
      }
      bytesRead = filled
      decoded = decodeUtf8Tail(buffer.subarray(0, filled), offset > 0)
      const neededNewlines = offset > 0 ? targetLines : targetLines - 1
      if (offset === 0 || windowBytes >= maxReadable || countNewlines(decoded) >= neededNewlines) {
        break
      }
      windowBytes = Math.min(maxReadable, windowBytes * 2)
    }

    return formatBoundedTail(decoded, targetLines, offset > 0, bytesRead, totalBytes)
  } finally {
    await handle.close()
  }
}

export class AgentActions {
  /** The sessions agent-device has open, so the first action on a device opens one. */
  private readonly opened = new Map<string, { sessionId: string; device: FoundDevice }>()
  /** Sessions where `logs start` has already been invoked so missing files do not loop forever. */
  private readonly logsStarted = new Set<string>()
  private readonly idleDaemonMs: number
  private readonly readDaemonPid: (stateDir: string) => Promise<number | null>
  private readonly reapDaemon: (stateDir: string) => Promise<boolean>
  private readonly compressScreenshot: (
    filePath: string,
    rawPng: Buffer,
    signal: AbortSignal,
  ) => Promise<CompressedDeviceScreenshot>
  /** Huli: the log's last lines, read from its end so a long log is never read whole. */
  private readonly tailLog: typeof tailLines
  private inFlight = 0
  private daemonUsed = false
  private disposed = false
  private idleTimer: ReturnType<typeof setTimeout> | null = null
  private staleCleanup: Promise<void> | null = null
  private stopping: Promise<void> | null = null
  /** The app each agent-device session launched last, and when, for its logs and samples. */
  private readonly apps = new Map<string, { app: string; launchedAt: number }>()
  private readonly recordings = new Map<string, Recording>()

  constructor(
    private readonly dataDir: string,
    private readonly env: () => Promise<Env>,
    private readonly tools: () => Promise<Tools>,
    private readonly log: (message: string) => void,
    private readonly platform: Platform = process.platform,
    private readonly options: AgentActionsOptions = {},
  ) {
    this.idleDaemonMs = options.idleDaemonMs ?? IDLE_DAEMON_MS
    this.readDaemonPid = options.readDaemonPid ?? readAgentDeviceDaemonPid
    this.reapDaemon =
      options.reapDaemon ??
      (async (stateDir: string) => {
        const base = await this.env().catch(() => process.env)
        return reapAgentDeviceDaemonByStateFile(stateDir, this.log, {
          platform: this.platform,
          env: base,
        })
      })
    this.compressScreenshot =
      options.compressScreenshot ??
      ((filePath, rawPng, signal) =>
        compressDeviceScreenshotFile(filePath, rawPng, { platform: this.platform, signal }))
    const { readLogFile } = options
    this.tailLog = readLogFile
      ? async (filePath, count) => {
          const lines = (await readLogFile(filePath)).split('\n')
          return { lines: lines.slice(-count), truncated: lines.length > count }
        }
      : tailLines
  }

  /**
   * Carries out one action of a session's agent. `folder` is the folder the session works in,
   * the only place an action writes a file.
   */
  async run(
    sessionId: string,
    device: FoundDevice,
    action: DeviceAction,
    signal: AbortSignal,
    folder: string | null = null,
  ): Promise<DeviceActionResult> {
    this.clearIdleTimer()
    this.inFlight += 1
    this.daemonUsed = true
    try {
      await this.waitForDaemonTransitions()
      return await this.act(sessionId, device, action, signal, folder)
    } finally {
      this.inFlight -= 1
      this.maybeScheduleIdleStop()
    }
  }

  private async act(
    sessionId: string,
    device: FoundDevice,
    action: DeviceAction,
    signal: AbortSignal,
    folder: string | null,
  ): Promise<DeviceActionResult> {
    const session = this.sessionName(sessionId, device)
    const selector = this.selector(device)
    if (action.type === 'launch') {
      const launchedAt = Date.now()
      const out = await this.cli(
        ['open', action.app, ...selector, '--session', session, '--relaunch'],
        signal,
        device,
      )
      this.opened.set(session, { sessionId, device })
      this.apps.set(session, { app: action.app, launchedAt })
      return { text: this.text(out) }
    }
    if (action.type === 'record_stop') return this.stopRecording(session)
    if (action.type === 'open_url') {
      const out = await this.cli(
        ['open', action.url, ...selector, '--session', session],
        signal,
        device,
      )
      this.opened.set(session, { sessionId, device })
      return { text: this.text(out) }
    }
    if (action.type === 'install') {
      const out = await this.cli(
        ['install', action.path, ...selector, '--session', session],
        signal,
        device,
      )
      return { text: this.text(out) }
    }
    await this.ensureSession(session, sessionId, device, selector, signal)
    const digest = 'level' in action && action.level === 'digest' ? ['--level', 'digest'] : []
    switch (action.type) {
      case 'snapshot': {
        const read = ['snapshot', '-i', ...digest, '--session', session]
        let out = await this.cli(read, signal, device, true)
        // An iOS session follows one app; reading the screen with none open reads the home screen.
        if (
          out.code !== 0 &&
          /requires an active app session|No foreground app/.test(out.stdout + out.stderr)
        ) {
          await this.cli(['open', SPRINGBOARD, '--session', session], signal, device)
          out = await this.cli(read, signal, device)
        } else if (out.code !== 0) {
          throw await this.failure(out, device)
        }
        return { text: this.text(out) }
      }
      case 'tap': {
        const target = 'ref' in action ? [action.ref] : [String(action.x), String(action.y)]
        const verb = action.long ? 'longpress' : 'press'
        return this.runInputAction(
          [verb, '--settle', ...digest, '--session', session, '--', ...target],
          action,
          signal,
          device,
        )
      }
      case 'fill':
        return this.runInputAction(
          ['fill', '--settle', ...digest, '--session', session, '--', action.ref, action.text],
          action,
          signal,
          device,
        )
      case 'type':
        return this.runInputAction(
          ['type', '--session', session, '--', action.text],
          action,
          signal,
          device,
        )
      case 'wait': {
        const timeout = action.timeoutMs === undefined ? [] : [String(action.timeoutMs)]
        const what =
          action.until === 'text'
            ? ['text', action.value!]
            : action.until === 'absent'
              ? ['absent', action.value!]
              : action.until === 'selector'
                ? [action.value!]
                : // A timeout comes after the quiet window, which then must be given.
                  [
                    'stable',
                    ...(action.quietMs !== undefined || action.timeoutMs !== undefined
                      ? [String(action.quietMs ?? STABLE_QUIET_MS)]
                      : []),
                  ]
        return {
          text: this.text(
            await this.cli(
              ['wait', '--session', session, '--', ...what, ...timeout],
              signal,
              device,
            ),
          ),
        }
      }
      case 'find': {
        const words = [
          ...(action.locator === 'any' ? [] : [action.locator]),
          action.query,
          ...(action.action === 'getText'
            ? ['get', 'text']
            : action.action === 'getAttrs'
              ? ['get', 'attrs']
              : [action.action]),
          ...(action.action === 'wait' && action.timeoutMs !== undefined
            ? [String(action.timeoutMs)]
            : []),
          ...(action.value === undefined ? [] : [action.value]),
        ]
        const pick = action.pick === undefined ? [] : [`--${action.pick}`]
        return {
          text: this.text(
            await this.cli(
              ['find', ...pick, ...digest, '--session', session, '--', ...words],
              signal,
              device,
            ),
          ),
        }
      }
      case 'is': {
        const out = await this.cli(
          [
            'is',
            '--session',
            session,
            '--',
            action.predicate,
            action.selector,
            ...(action.value === undefined ? [] : [action.value]),
          ],
          signal,
          device,
          true,
        )
        if (out.code === 0) return { text: `Yes. ${this.text(out)}` }
        // A check that does not hold is an answer, not a failure.
        const failed = await this.failure(out, device)
        if (/\bis \w+ failed\b/.test(failed.message)) return { text: `No. ${failed.message}` }
        throw failed
      }
      case 'get':
        return {
          text: this.text(
            await this.cli(
              ['get', ...digest, '--session', session, '--', action.format, action.target],
              signal,
              device,
            ),
          ),
        }
      case 'alert':
        return {
          text: this.text(
            await this.cli(
              [
                'alert',
                '--session',
                session,
                '--',
                action.action,
                ...(action.timeoutMs === undefined ? [] : [String(action.timeoutMs)]),
              ],
              signal,
              device,
            ),
          ),
        }
      case 'keyboard':
        return {
          text: this.text(
            await this.cli(['keyboard', '--session', session, '--', action.action], signal, device),
          ),
        }
      case 'batch':
        return {
          text: this.text(
            await this.cli(
              [
                'batch',
                '--steps',
                JSON.stringify(action.steps),
                ...(action.stopOnError ? ['--on-error', 'stop'] : []),
                '--max-steps',
                String(action.steps.length),
                ...digest,
                '--session',
                session,
              ],
              signal,
              device,
            ),
          ),
        }
      case 'scroll':
        return this.runInputAction(
          ['scroll', action.direction, '--settle', '--session', session],
          action,
          signal,
          device,
        )
      case 'swipe':
        return this.runInputAction(
          [
            'gesture',
            'pan',
            String(action.from.x),
            String(action.from.y),
            String(action.to.x - action.from.x),
            String(action.to.y - action.from.y),
            '--session',
            session,
          ],
          action,
          signal,
          device,
        )
      case 'button': {
        const args =
          action.button === 'home'
            ? ['home']
            : action.button === 'back'
              ? ['back']
              : action.button === 'recents'
                ? ['app-switcher']
                : [
                    'hardware-button',
                    action.button === 'lock'
                      ? 'power'
                      : action.button === 'volumeUp'
                        ? 'volume-up'
                        : 'volume-down',
                  ]
        return this.runInputAction([...args, '--session', session], action, signal, device)
      }
      case 'rotate':
        return {
          text: this.text(
            await this.cli(
              ['orientation', action.orientation.replace(/_/g, '-'), '--session', session],
              signal,
              device,
            ),
          ),
        }
      case 'terminate':
        return {
          text: this.text(
            await this.cli(['close', action.app, '--session', session], signal, device),
          ),
        }
      case 'logs':
        return this.logs(session, device, action, signal)
      case 'record_start':
        return this.startRecording(sessionId, session, device, action, folder, signal)
      case 'screenshot_compare':
        return this.compare(session, device, action, folder, signal)
      case 'network':
        return this.network(session, device, action, signal)
      case 'push': {
        if (device.platform === 'ios' && device.kind !== 'simulator') {
          throw new ActionError('unsupported', 'Test notifications go to iOS simulators only.')
        }
        const app = action.app ?? this.apps.get(session)?.app
        if (!app) {
          throw new ActionError(
            'no_app',
            'Name the app, or launch it with device_launch_app first.',
          )
        }
        const out = await this.cli(
          ['push', '--session', session, '--json', '--', app, JSON.stringify(action.payload)],
          signal,
          device,
        )
        const data = parsed(out) ?? {}
        return {
          text:
            typeof data.message === 'string' ? data.message : `Pushed a notification to ${app}.`,
          structured: { app, ...data },
        }
      }
      case 'perf':
        return this.perf(session, device, signal)
      case 'reset_app': {
        await this.cli(
          ['settings', '--session', session, '--', 'clear-app-state', action.app],
          signal,
          device,
        )
        let text = `Cleared the data of ${action.app}. Launch it again to see it as freshly installed.`
        if (action.keychain) {
          await this.cli(
            ['settings', '--session', session, '--', 'reset-keychain', 'clear'],
            signal,
            device,
          )
          text += ' The simulator’s whole keychain was reset too, for every app on it.'
        }
        return { text, structured: { app: action.app, cleared: true, keychain: action.keychain } }
      }
      case 'screenshot': {
        const out = await this.cli(['screenshot', '--session', session, '--json'], signal, device)
        const file = (JSON.parse(out.stdout) as { data?: { path?: string } }).data?.path
        if (!file) throw new ActionError('screenshot', 'No screenshot was saved')
        try {
          const compressed = await this.compressScreenshot(file, await readFile(file), signal)
          if (signal.aborted) throw new ActionError('stopped', 'The user stopped the agent')
          return {
            text: 'Screenshot of the device.',
            image: compressed.bytes.toString('base64'),
            imageMimeType: compressed.mimeType,
          }
        } finally {
          await rm(file, { force: true }).catch(() => undefined)
        }
      }
      case 'appearance':
        return {
          text: this.text(
            await this.cli(
              ['settings', 'appearance', action.mode, '--session', session],
              signal,
              device,
            ),
          ),
        }
      case 'location':
        return {
          text: this.text(
            await this.cli(
              [
                'settings',
                'location',
                'set',
                String(action.latitude),
                String(action.longitude),
                '--session',
                session,
              ],
              signal,
              device,
            ),
          ),
        }
      case 'permission':
        return {
          text: this.text(
            await this.cli(
              [
                'settings',
                '--app',
                action.app,
                '--session',
                session,
                '--',
                'permission',
                action.state,
                action.permission,
              ],
              signal,
              device,
            ),
          ),
        }
    }
  }

  /** Huli: no recording runs, which would keep the host from resting. */
  idle(): boolean {
    return this.recordings.size === 0
  }

  /**
   * Stops the recordings `match` picks, as record stop would, for a session that ended, a device
   * that was closed or moved, or the host that quits; each video stays in its session's folder.
   */
  async stopRecordings(match: (sessionId: string, deviceId: string) => boolean): Promise<void> {
    await Promise.all(
      [...this.recordings].map(async ([session, recording]) => {
        if (!match(recording.sessionId, recording.deviceId)) return
        await this.finishRecording(session)?.catch(() => undefined)
        this.recordings.delete(session)
      }),
    )
  }

  private async logs(
    session: string,
    device: FoundDevice,
    action: Extract<DeviceAction, { type: 'logs' }>,
    signal: AbortSignal,
  ): Promise<DeviceActionResult> {
    const launched = this.apps.get(session) ?? null
    const out = await this.cli(
      ['logs', 'path', '--json', '--session', session],
      signal,
      device,
      true,
    )
    const info = parseLogsPathOutput(out.stdout)
    const file = out.code === 0 ? info.file : null
    const alreadyStarted = info.active === true || this.logsStarted.has(session)
    let tail = { lines: [] as string[], truncated: false }
    const notes: string[] = []
    let capture = 'active'
    // Huli: what went wrong with the log is the call's error, but a note beside lines or crash
    // reports that can still be answered.
    const failed = (error: ActionError): void => {
      capture = 'failed'
      if (tail.lines.length === 0 && !action.crashes) throw error
      notes.push(error.message)
    }
    const unreadable = (reason: string): void => {
      this.log(`Could not read device logs: ${reason}`)
      failed(new ActionError('logs', `Could not read device logs: ${reason}.`))
    }
    const reported = info.failureMessage
      ? redactLogPaths(info.failureMessage, this.dataDir, file ? [file] : [])
      : null
    let start = false
    if (out.code !== 0) {
      const detail =
        redactLogPaths((out.stderr || out.stdout).trim(), this.dataDir) || 'command failed'
      failed(new ActionError('logs', `Could not get device log path: ${detail}`))
    } else if (file) {
      try {
        tail = await this.tailLog(file, action.lines)
        // Huli: lines of a capture that ended are answered, and a new capture starts.
        start = info.active === false || (tail.lines.length === 0 && !alreadyStarted)
        if (tail.lines.length === 0 && alreadyStarted && reported) {
          start = false
          unreadable(reported)
        }
      } catch (error) {
        if (error instanceof ActionError) throw error
        if ((error as NodeJS.ErrnoException | null)?.code !== 'ENOENT') {
          unreadable(formatLogReadReason(error, this.dataDir, file))
        } else if (alreadyStarted) {
          unreadable(reported ?? 'log file was not created even though log capture was started')
        } else {
          start = true
        }
      }
    } else if (alreadyStarted || (!info.structured && out.stdout.trim().length > 0)) {
      unreadable(reported ?? 'could not determine the device log file path')
    } else {
      start = true
    }
    if (start) {
      const started = await this.cli(['logs', 'start', '--session', session], signal, device, true)
      if (started.code === 0) {
        this.logsStarted.add(session)
        capture = 'started'
        notes.push(
          'Log capture started for the app open in this session. Read the logs again after the app has run.',
        )
      } else {
        const failure = await this.failure(started, device)
        const detail = redactLogPaths(failure.message, this.dataDir, file ? [file] : [])
        failed(
          new ActionError(
            failure.code,
            `Could not start device log capture: ${detail || 'command failed'}`,
            failure.problem,
          ),
        )
      }
    }
    let crashes: CrashReport[] = []
    let since: number | null = null
    if (action.crashes) {
      if (launched) {
        since = launched.launchedAt
        crashes = await this.crashes(device, launched.app, since).catch((error: unknown) => {
          notes.push(
            `Crash reports could not be read: ${error instanceof Error ? error.message : String(error)}`,
          )
          return []
        })
      } else {
        notes.push('Launch the app with device_launch_app to read its crash reports too.')
      }
    }
    // Keep the newest lines when the whole answer would be too long.
    let lines = tail.lines
    let truncated = tail.truncated
    const crashText = JSON.stringify(crashes).length
    while (lines.length > 0 && lines.join('\n').length + crashText > MAX_ANSWER) {
      lines = lines.slice(Math.ceil(lines.length / 4))
      truncated = true
    }
    const parts = [lines.length > 0 ? lines.join('\n') : 'No log lines yet.']
    if (action.crashes && launched) {
      parts.push(
        crashes.length === 0
          ? `No crash reports for ${launched.app} since it started.`
          : [
              `Crash reports for ${launched.app} since it started:`,
              ...crashes.map((crash) => `${crash.time} ${crash.summary}\n${crash.excerpt}`),
            ].join('\n\n'),
      )
    }
    parts.push(...notes)
    return {
      text: parts.join('\n\n'),
      structured: {
        app: launched?.app ?? null,
        capture,
        lines,
        truncated,
        ...(action.crashes
          ? { crashes, crashesSince: since && new Date(since).toISOString() }
          : {}),
        ...(notes.length ? { notes } : {}),
      },
    }
  }

  /** The app's crash reports since `since`, by the device's own means. */
  private async crashes(device: FoundDevice, app: string, since: number): Promise<CrashReport[]> {
    if (device.platform === 'android') {
      const { adb } = await this.tools()
      if (!adb) return []
      return readAndroidCrashes(adb, device.target, app, since, await this.env())
    }
    if (device.kind === 'simulator' && process.platform === 'darwin') {
      return readIosSimulatorCrashes(device.target, app, since)
    }
    throw new Error('A physical iPhone’s crash reports are in Xcode’s Devices window.')
  }

  private async startRecording(
    sessionId: string,
    session: string,
    device: FoundDevice,
    action: Extract<DeviceAction, { type: 'record_start' }>,
    folder: string | null,
    signal: AbortSignal,
  ): Promise<DeviceActionResult> {
    const running = this.recordings.get(session)
    if (running && !running.stopped) {
      throw new ActionError(
        'busy',
        'A recording already runs; stop it with device_record_stop first.',
      )
    }
    const files = await this.files(folder)
    const dir = await files.captures('recordings')
    const file = path.join(dir, `${action.name ?? stamp(new Date())}.mp4`)
    if (await exists(file)) {
      throw new ActionError(
        'exists',
        `${files.relative(file)} exists; give the recording another name.`,
      )
    }
    // The app's scope draws the touches; with no app launched, the whole screen is recorded.
    const scope = this.apps.has(session) ? [] : ['--scope', 'device']
    await this.cli(
      ['record', 'start', ...scope, '--session', session, '--json', '--', file],
      signal,
      device,
    )
    const timer = setTimeout(() => {
      const recording = this.recordings.get(session)
      if (recording) recording.atLimit = true
      void this.finishRecording(session)?.catch(() => undefined)
    }, MAX_DEVICE_RECORDING_MS)
    timer.unref?.()
    this.recordings.set(session, {
      sessionId,
      deviceId: device.id,
      device,
      files,
      path: file,
      startedAt: Date.now(),
      timer,
    })
    const minutes = MAX_DEVICE_RECORDING_MS / 60_000
    return {
      text: `Recording the screen into ${files.relative(file)}. It stops by itself after ${minutes} minutes; device_record_stop stops it sooner and shows it.`,
      structured: { recording: 'started', path: files.relative(file), limitSeconds: minutes * 60 },
    }
  }

  /** Stops the session's recording, once, and settles with the video it saved. */
  private finishRecording(session: string): Promise<DeviceActionResult> | null {
    const recording = this.recordings.get(session)
    if (!recording) return null
    recording.stopped ??= (async () => {
      clearTimeout(recording.timer)
      // Stopping is not the turn's to cancel: the video would be lost.
      const out = await this.cli(
        ['record', 'stop', '--session', session, '--json'],
        new AbortController().signal,
        recording.device,
      )
      const data = parsed(out) ?? {}
      const given = typeof data.outPath === 'string' ? data.outPath : recording.path
      const file = path.resolve(given)
      const size = (await stat(file).catch(() => null))?.size ?? null
      const duration =
        typeof data.durationMs === 'number' ? data.durationMs : Date.now() - recording.startedAt
      const chunks = Array.isArray(data.chunks)
        ? data.chunks
            .map((chunk) => (chunk as { path?: unknown }).path)
            .filter((chunk): chunk is string => typeof chunk === 'string')
            .map((chunk) => recording.files.relative(path.resolve(chunk)))
        : []
      const shown = recording.files.relative(file)
      const lines = [
        `${recording.atLimit ? 'The recording stopped at its limit and was saved' : 'Saved the recording'} to ${shown} (${clock(duration)}${size !== null ? `, ${megabytes(size)}` : ''}).`,
      ]
      if (chunks.length > 1) lines.push(`It came in ${chunks.length} parts: ${chunks.join(', ')}.`)
      if (typeof data.warning === 'string') lines.push(data.warning)
      return {
        text: lines.join('\n'),
        structured: {
          recording: 'stopped',
          path: shown,
          durationMs: duration,
          ...(size !== null ? { sizeBytes: size } : {}),
          ...(chunks.length > 1 ? { chunks } : {}),
          stoppedAtLimit: recording.atLimit === true,
        },
        ...(recording.files.holds(file) ? { file: { path: file, mimeType: 'video/mp4' } } : {}),
      }
    })()
    return recording.stopped
  }

  private async stopRecording(session: string): Promise<DeviceActionResult> {
    const stopping = this.finishRecording(session)
    if (!stopping) {
      throw new ActionError('not_recording', 'No recording runs on this device in this session.')
    }
    try {
      const result = await stopping
      this.recordings.delete(session)
      return result
    } catch (error) {
      // agent-device keeps what a second record stop reads back.
      const recording = this.recordings.get(session)
      if (recording) delete recording.stopped
      throw error
    }
  }

  private async compare(
    session: string,
    device: FoundDevice,
    action: Extract<DeviceAction, { type: 'screenshot_compare' }>,
    folder: string | null,
    signal: AbortSignal,
  ): Promise<DeviceActionResult> {
    const files = await this.files(folder)
    const shots = await files.captures('shots')
    const latest = path.join(shots, `${session}-latest.png`)
    const previous = path.join(shots, `${session}-previous.png`)
    const taken = path.join(shots, `${session}-new.png`)
    // A status bar that shows the time would differ in every shot.
    const steady =
      device.platform === 'android' || device.kind === 'simulator' ? ['--normalize-status-bar'] : []
    await this.cli(
      ['screenshot', ...steady, '--session', session, '--json', '--', taken],
      signal,
      device,
    )
    if (!(await exists(taken))) throw new ActionError('screenshot', 'No screenshot was saved')
    if (await exists(latest)) await rename(latest, previous)
    await rename(taken, latest)
    let baseline: string
    if (action.baseline !== undefined) {
      baseline = await files.file(action.baseline, true)
      if (!(await exists(baseline))) {
        await copyFile(latest, baseline)
        return {
          text: `Saved this shot as the baseline ${files.relative(baseline)}; nothing was compared yet.`,
          structured: { compared: false, baseline: files.relative(baseline), saved: true },
        }
      }
    } else if (await exists(previous)) {
      baseline = previous
    } else {
      return {
        text: 'Took the first shot; the next comparison compares with it.',
        structured: { compared: false, current: files.relative(latest) },
      }
    }
    const diff = path.join(await files.captures('diffs'), `${session}.png`)
    await rm(diff, { force: true })
    const out = await this.cli(
      [
        'diff',
        'screenshot',
        '--baseline',
        baseline,
        '--out',
        diff,
        ...(action.threshold === undefined ? [] : ['--threshold', String(action.threshold)]),
        '--session',
        session,
        '--json',
        '--',
        latest,
      ],
      signal,
      device,
    )
    const data = parsed(out) ?? {}
    if (action.update) await copyFile(latest, baseline)
    const regions = Array.isArray(data.regions)
      ? data.regions.slice(0, 8).map((region) => {
          const r = region as Record<string, unknown>
          return {
            rect: r.rect,
            differentPixels: r.differentPixels,
            location: r.location,
            change: r.dominantChange,
          }
        })
      : []
    const percent = typeof data.mismatchPercentage === 'number' ? data.mismatchPercentage : null
    const structured = {
      compared: true,
      match: data.match === true,
      mismatchPercent: percent,
      differentPixels: data.differentPixels,
      totalPixels: data.totalPixels,
      regions,
      baseline: files.relative(baseline),
      current: files.relative(latest),
      ...((await exists(diff)) ? { diff: files.relative(diff) } : {}),
      ...(action.update ? { baselineUpdated: true } : {}),
    }
    const diffSize = (await stat(diff).catch(() => null))?.size
    const image =
      diffSize !== undefined && diffSize <= MAX_INLINE_IMAGE
        ? (await readFile(diff)).toString('base64')
        : undefined
    const said =
      data.match === true
        ? 'The screen matches the baseline.'
        : `${percent ?? '?'}% of the pixels differ from the baseline.`
    return { text: `${said}\n${jsonText(structured)}`, structured, ...(image ? { image } : {}) }
  }

  private async network(
    session: string,
    device: FoundDevice,
    action: Extract<DeviceAction, { type: 'network' }>,
    signal: AbortSignal,
  ): Promise<DeviceActionResult> {
    const out = await this.cli(
      [
        'network',
        '--session',
        session,
        '--json',
        '--',
        'dump',
        String(action.limit),
        action.include,
      ],
      signal,
      device,
    )
    const data = parsed(out) ?? {}
    if (data.active === false) {
      const started = await this.cli(['logs', 'start', '--session', session], signal, device, true)
      if (started.code !== 0) throw await this.failure(started, device)
      return {
        text: 'Started the app’s log capture, which the network activity comes from. Make the requests, then call again.',
        structured: { active: false, captureStarted: true, entries: [] },
      }
    }
    let entries = Array.isArray(data.entries) ? data.entries : []
    let truncated = false
    while (entries.length > 1 && JSON.stringify(entries).length > MAX_ANSWER) {
      entries = entries.slice(1)
      truncated = true
    }
    const structured = {
      entries,
      ...(truncated ? { truncated } : {}),
      ...(Array.isArray(data.notes) && data.notes.length ? { notes: data.notes } : {}),
    }
    return {
      text: entries.length
        ? jsonText(structured)
        : `No requests in the app’s log yet.${structured.notes ? `\n${jsonText(structured.notes)}` : ''}`,
      structured,
    }
  }

  private async perf(
    session: string,
    device: FoundDevice,
    signal: AbortSignal,
  ): Promise<DeviceActionResult> {
    const launched = this.apps.get(session)
    if (!launched) {
      throw new ActionError('no_app', 'Launch the app with device_launch_app first.')
    }
    const notes: string[] = []
    const memoryOut = await this.cli(
      ['perf', '--session', session, '--json', '--', 'memory', 'sample'],
      signal,
      device,
      true,
    )
    const data = parsed(memoryOut)
    const memory =
      memoryOut.code === 0
        ? ((data?.metrics as { memory?: unknown } | undefined)?.memory ?? data)
        : null
    if (memoryOut.code !== 0)
      notes.push(`Memory: ${(await this.failure(memoryOut, device)).message}`)
    let cpu: CpuSample | null = null
    try {
      cpu = await this.cpu(device, launched.app, signal)
      if (!cpu) notes.push(`CPU: ${launched.app} is not running.`)
    } catch (error) {
      notes.push(`CPU: ${error instanceof Error ? error.message : String(error)}`)
    }
    if (signal.aborted) throw new ActionError('stopped', 'The user stopped the agent')
    const structured = {
      app: launched.app,
      cpu,
      memory,
      ...(notes.length ? { notes } : {}),
    }
    return { text: jsonText(structured), structured }
  }

  private async cpu(
    device: FoundDevice,
    app: string,
    signal: AbortSignal,
  ): Promise<CpuSample | null> {
    const tools = await this.tools()
    const env = await this.env()
    if (device.platform === 'android') {
      if (!tools.adb) throw new Error('adb was not found')
      return androidCpu(tools.adb, device.target, app, env)
    }
    if (device.kind === 'simulator' && tools.xcrun && process.platform === 'darwin') {
      return simulatorCpu(tools.xcrun, device.target, app, env, signal)
    }
    throw new Error('A physical iPhone’s CPU is sampled with Instruments.')
  }

  private async files(folder: string | null): Promise<SessionFiles> {
    try {
      return await SessionFiles.open(folder)
    } catch (error) {
      if (error instanceof CaptureError) throw new ActionError('no_folder', error.message)
      throw error
    }
  }

  /** Closes the agent-device session for one device when a session closes or hands it off. */
  async closeDevice(sessionId: string, deviceId: string): Promise<void> {
    const matches: [string, FoundDevice][] = []
    for (const [session, entry] of this.opened) {
      if (entry.sessionId === sessionId && entry.device.id === deviceId) {
        matches.push([session, entry.device])
      }
    }
    if (matches.length === 0) return
    await this.closeEntries(matches)
    this.maybeScheduleIdleStop()
  }

  /** Ends the agent-device sessions of a Kettu session, leaving the devices as they are. */
  async endSession(sessionId: string, devices: FoundDevice[] = []): Promise<void> {
    const matches = new Map<string, FoundDevice>()
    for (const device of devices) {
      const session = this.sessionName(sessionId, device)
      if (this.opened.has(session)) matches.set(session, device)
    }
    for (const [session, entry] of this.opened) {
      if (entry.sessionId === sessionId) matches.set(session, entry.device)
    }
    if (matches.size === 0) return
    await this.closeEntries([...matches.entries()])
    this.maybeScheduleIdleStop()
  }

  /** Ends agent-device sessions for every ended Kettu session. */
  async endSessions(sessionIds: readonly string[]): Promise<void> {
    if (sessionIds.length === 0 || this.opened.size === 0) return
    const ended = new Set(sessionIds)
    const matches: [string, FoundDevice][] = []
    for (const [session, entry] of this.opened) {
      if (ended.has(entry.sessionId)) matches.push([session, entry.device])
    }
    if (matches.length === 0) return
    await this.closeEntries(matches)
    this.maybeScheduleIdleStop()
  }

  /**
   * Stops an orphaned `agent-device` daemon left behind by an earlier dead Kettu run in this data
   * folder. No-op when no `daemon.json` exists or the current instance already started using it.
   */
  cleanupStaleDaemon(): Promise<void> {
    if (this.disposed || this.daemonUsed || this.inFlight > 0 || this.opened.size > 0) {
      return Promise.resolve()
    }
    if (this.staleCleanup) return this.staleCleanup
    const run = (async () => {
      const stateDir = agentDeviceStateDir(this.dataDir, this.platform)
      const pid = await this.readDaemonPid(stateDir)
      if (pid === null) return
      this.log(`Cleaning up stale agent-device daemon (pid ${pid}) from previous run`)
      await this.stopDaemonProcess(stateDir)
    })().finally(() => {
      if (this.staleCleanup === run) this.staleCleanup = null
    })
    this.staleCleanup = run
    return run
  }

  /** Cleanly shuts down the background `agent-device` daemon in Kettu's state directory. */
  stopDaemon(): Promise<void> {
    this.clearIdleTimer()
    if (this.stopping) return this.stopping
    const run = (async () => {
      const stateDir = agentDeviceStateDir(this.dataDir, this.platform)
      const hasStateFile = (await this.readDaemonPid(stateDir)) !== null
      if (!this.daemonUsed && !hasStateFile) return
      await this.stopDaemonProcess(stateDir)
      if (this.inFlight === 0 && this.opened.size === 0) this.daemonUsed = false
    })().finally(() => {
      if (this.stopping === run) this.stopping = null
    })
    this.stopping = run
    return run
  }

  /** Closes any remaining agent-device sessions and stops the background daemon. */
  async dispose(): Promise<void> {
    this.disposed = true
    this.clearIdleTimer()
    if (this.staleCleanup) await this.staleCleanup.catch(() => undefined)
    if (this.opened.size > 0) {
      const remaining: [string, FoundDevice][] = [...this.opened.entries()].map(
        ([session, entry]) => [session, entry.device],
      )
      await this.closeEntries(remaining)
    }
    await this.stopDaemon()
  }

  /**
   * Prepares and health-checks the XCTest runner on a physical iOS device to verify signing,
   * developer trust and Enable UI Automation.
   */
  async probeIosRunner(
    device: FoundDevice,
    signal: AbortSignal,
  ): Promise<PhysicalIosRunnerProbeResult> {
    if (device.platform !== 'ios' || device.kind !== 'physical') return { ok: true }
    this.clearIdleTimer()
    this.inFlight += 1
    this.daemonUsed = true
    try {
      await this.waitForDaemonTransitions()
      const out = await this.cli(
        ['prepare', 'ios-runner', '--platform', 'ios', '--udid', device.target, '--json'],
        signal,
        device,
        true,
        PROBE_TIMEOUT_MS,
      )
      if (out.code === 0) return { ok: true }
      const diagnostic = parseAgentDeviceFailureJson(out.stdout, out.stderr)
      if (diagnostic.logPath) {
        diagnostic.logTail = await readRunnerLogTail(diagnostic.logPath, this.dataDir)
      }
      const problem = classifyPhysicalIosRunnerFailure(diagnostic)
      const message =
        diagnostic.message || out.stderr.trim() || out.stdout.trim() || 'Runner check failed'
      return { ok: false, problem, message }
    } catch (error) {
      if (error instanceof ActionError && error.code === 'stopped') {
        return { ok: false, problem: null, message: error.message }
      }
      const message = error instanceof Error ? error.message : String(error)
      return {
        ok: false,
        problem: classifyPhysicalIosRunnerFailure({ message }),
        message,
      }
    } finally {
      this.inFlight -= 1
      this.maybeScheduleIdleStop()
    }
  }

  private async ensureSession(
    session: string,
    sessionId: string,
    device: FoundDevice,
    selector: string[],
    signal: AbortSignal,
  ): Promise<void> {
    if (this.opened.has(session)) return
    const out = await this.cli(['open', ...selector, '--session', session], signal, device, true)
    if (out.code !== 0 && !/already/i.test(out.stdout + out.stderr)) {
      throw await this.failure(out, device)
    }
    this.opened.set(session, { sessionId, device })
  }

  private async closeEntries(entries: [string, FoundDevice][]): Promise<void> {
    for (const [session] of entries) {
      this.opened.delete(session)
      this.logsStarted.delete(session)
    }
    this.inFlight += 1
    try {
      await Promise.allSettled(
        entries.map(([session, device]) =>
          this.cli(
            ['close', '--session', session],
            new AbortController().signal,
            device,
            true,
            SESSION_CLOSE_TIMEOUT_MS,
          ).catch(() => undefined),
        ),
      )
    } finally {
      this.inFlight -= 1
    }
  }

  private async waitForDaemonTransitions(): Promise<void> {
    if (this.staleCleanup) await this.staleCleanup.catch(() => undefined)
    if (this.stopping) await this.stopping.catch(() => undefined)
  }

  private clearIdleTimer(): void {
    if (!this.idleTimer) return
    clearTimeout(this.idleTimer)
    this.idleTimer = null
  }

  private maybeScheduleIdleStop(): void {
    if (this.disposed || this.idleTimer) return
    // Huli: a recording runs in the daemon.
    if (!this.daemonUsed || this.inFlight > 0 || this.opened.size > 0 || this.recordings.size > 0) {
      return
    }
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null
      if (this.disposed || this.inFlight > 0 || this.opened.size > 0 || this.recordings.size > 0) {
        return
      }
      void this.stopDaemon().catch((error: unknown) => {
        this.log(`Cannot stop idle agent-device daemon: ${String(error)}`)
      })
    }, this.idleDaemonMs)
    this.idleTimer.unref?.()
  }

  private async stopDaemonProcess(stateDir: string): Promise<void> {
    const base = await this.env().catch(() => process.env)
    const env = buildAgentDeviceEnv({
      base,
      dataDir: this.dataDir,
      tools: EMPTY_TOOLS,
      platform: this.platform,
    })
    await this.execCli(
      ['daemon', 'stop', '--clean', '--state-dir', stateDir, '--json'],
      new AbortController().signal,
      env,
      DAEMON_STOP_TIMEOUT_MS,
    ).catch((error: unknown) => {
      this.log(`agent-device daemon stop failed: ${String(error)}`)
    })
    await this.reapDaemon(stateDir).catch((error: unknown) => {
      this.log(`agent-device fallback daemon reap failed: ${String(error)}`)
    })
  }

  private selector(device: FoundDevice): string[] {
    return device.platform === 'ios'
      ? ['--platform', 'ios', '--udid', device.target]
      : ['--platform', 'android', '--serial', device.target]
  }

  private sessionName(sessionId: string, device: FoundDevice): string {
    const hash = createHash('sha256')
      .update(`${sessionId}\0${device.id}`)
      .digest('hex')
      .slice(0, 12)
    return `kettu-${hash}`
  }

  private async runInputAction(
    args: string[],
    action: DeviceAction,
    signal: AbortSignal,
    device: FoundDevice,
  ): Promise<DeviceActionResult> {
    const out = await this.cli(args, signal, device)
    if (device.platform === 'android') {
      const silent = detectSilentAndroidActionFailure(action, out.stdout, out.stderr)
      if (silent) throw new ActionError(silent.code, silent.message)
    }
    return { text: this.text(out) }
  }

  private text(out: Output): string {
    const text = out.stdout.trim()
    return text.length > 0 ? text : 'Done.'
  }

  private async failure(out: Output, device: FoundDevice): Promise<ActionError> {
    const text = `${out.stdout}\n${out.stderr}`.trim()
    const code = /Error \(([A-Z_]+)\)/.exec(text)?.[1] ?? 'command_failed'
    let problem: PhysicalIosRunnerProblem | null = null
    if (device.platform === 'ios' && device.kind === 'physical') {
      const logPath = extractDiagnosticLogPath(text)
      const logTail = logPath ? await readRunnerLogTail(logPath, this.dataDir) : null
      problem = classifyPhysicalIosRunnerFailure({
        code,
        stdout: out.stdout,
        stderr: out.stderr,
        logTail,
      })
    } else if (device.platform === 'android') {
      let androidFailure = classifyAndroidFailure({ stdout: out.stdout, stderr: out.stderr })
      if (!androidFailure) {
        const logPath = extractAndroidDiagnosticLogPath(text)
        const logTail = logPath ? await readRunnerLogTail(logPath, this.dataDir) : null
        if (logTail) {
          androidFailure = classifyAndroidFailure({
            stdout: out.stdout,
            stderr: out.stderr,
            logTail,
          })
        }
      }
      if (androidFailure) {
        return new ActionError(androidFailure.code, androidFailure.message, null)
      }
    }
    // The diagnostics lines point at agent-device's own files; the agent needs only the error.
    const message = text
      .split('\n')
      .filter((line) => !/^Diagnostic|^Diagnostics Log/.test(line))
      .join('\n')
      .slice(0, 4_000)
    return new ActionError(code, message || 'The device command failed', problem)
  }

  private async cli(
    args: string[],
    signal: AbortSignal,
    device: FoundDevice,
    allowFailure = false,
    timeoutMs = COMMAND_TIMEOUT_MS,
  ): Promise<Output> {
    if (signal.aborted) throw new ActionError('stopped', 'The user stopped the agent')
    const base = await this.env()
    const tools = await this.tools()
    const iosTeamId =
      device.platform === 'ios' && device.kind === 'physical'
        ? await findDevelopmentTeam(base)
        : null
    if (signal.aborted) throw new ActionError('stopped', 'The user stopped the agent')
    const env = buildAgentDeviceEnv({
      base,
      dataDir: this.dataDir,
      tools,
      platform: this.platform,
      iosTeamId,
    })
    const out = await this.execCli(args, signal, env, timeoutMs)
    if (signal.aborted) throw new ActionError('stopped', 'The user stopped the agent')
    if (out.code !== 0) {
      const snippet = (out.stderr || out.stdout).slice(0, 500)
      const safeSnippet = args[0] === 'logs' ? redactLogPaths(snippet, this.dataDir) : snippet
      this.log(`agent-device ${args[0]} failed: ${safeSnippet}`)
      if (!allowFailure) throw await this.failure(out, device)
    }
    return out
  }

  private execCli(
    args: string[],
    signal: AbortSignal,
    env: Env,
    timeoutMs: number,
  ): Promise<Output> {
    if (signal.aborted) return Promise.resolve({ code: null, stdout: '', stderr: '' })
    if (this.options.execCli) return this.options.execCli(args, signal, env, timeoutMs)
    const node = nodeCommand(env as NodeJS.ProcessEnv, { platform: this.platform })
    const spawnProcess = this.options.spawnCli ?? spawn
    const killGraceMs = this.options.abortKillGraceMs ?? ABORT_KILL_GRACE_MS
    return new Promise<Output>((resolve, reject) => {
      const child = spawnProcess(node.file, [cli(), ...args], {
        env: node.env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
      let stdout = ''
      let stderr = ''
      let killTimer: ReturnType<typeof setTimeout> | null = null
      child.stdout!.on('data', (chunk: Buffer) => {
        if (stdout.length < MAX_OUTPUT) stdout += chunk.toString()
      })
      child.stderr!.on('data', (chunk: Buffer) => {
        if (stderr.length < MAX_OUTPUT) stderr += chunk.toString()
      })
      const terminate = (): void => {
        if (typeof child.exitCode === 'number' || typeof child.signalCode === 'string') return
        try {
          child.kill('SIGTERM')
        } catch {
          return
        }
        if (killTimer) return
        killTimer = setTimeout(() => {
          if (typeof child.exitCode === 'number' || typeof child.signalCode === 'string') return
          try {
            child.kill('SIGKILL')
          } catch {
            // Child already exited.
          }
        }, killGraceMs)
        killTimer.unref?.()
      }
      const cleanup = (): void => {
        clearTimeout(timer)
        if (killTimer) {
          clearTimeout(killTimer)
          killTimer = null
        }
        signal.removeEventListener('abort', terminate)
      }
      const timer = setTimeout(terminate, timeoutMs)
      signal.addEventListener('abort', terminate, { once: true })
      child.once('error', (error) => {
        cleanup()
        reject(error)
      })
      child.once('exit', (code) => {
        cleanup()
        resolve({ code, stdout, stderr })
      })
    })
  }
}
