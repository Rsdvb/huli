// Coordinates a single Electron `prevent-app-suspension` power save blocker across all reasons
// that need the computer to stay awake during idle/lock (Huli: sessions at work, running routines,
// Bot work and remote access).
// Holding one shared assertion prevents independent features from releasing each other's lock.
// It never wakes the computer, the display still sleeps, and the system's own lid and battery
// rules still apply.

import { powerSaveBlocker } from 'electron'
import type { RemotePreventSleep } from '@shared/settings'

export interface PowerSaveBackend {
  start(type: 'prevent-app-suspension'): number
  stop(id: number): void
  isStarted?(id: number): boolean
}

export interface IdleSleepBlockerOptions {
  backend?: PowerSaveBackend
  /**
   * Huli: Settings > General, keep the computer awake while agents work. It covers sessions at
   * work and routine runs; on by default, as routines kept the computer awake before it.
   */
  keepAwake?: boolean
  /** Huli: sessions whose turn runs or waits on a permission, as the tray counts them. */
  running?: number
  routinesWorking?: boolean
  botWorkWorking?: boolean
  remoteEnabled?: boolean
  remotePreventSleep?: RemotePreventSleep
  onBattery?: boolean
}

/** Huli: what agents' work alone asks of the blocker. */
export interface AwakeState {
  /** Settings > General: keep the computer awake while agents work. */
  enabled: boolean
  /** Sessions whose turn runs or waits on a permission, as the tray counts them. */
  running: number
  /** Whether any routine run is starting or running. */
  routines: boolean
}

/** Huli: whether agents' work keeps the computer awake. */
export function staysAwake(state: AwakeState): boolean {
  return state.enabled && (state.running > 0 || state.routines)
}

/**
 * Manages a single `prevent-app-suspension` assertion shared by sessions at work, running
 * routines, Bot work and remote access.
 *
 * Sessions at work and routines hold it only while `keepAwake` is on (Huli).
 *
 * Remote access holds the assertion only when `remoteEnabled` is true and either:
 * - `remotePreventSleep === 'always'`, or
 * - `remotePreventSleep === 'ac'` and the computer is not running on battery power.
 *
 * Turning off remote access, switching to battery in `'ac'` mode, or disposing on app quit
 * releases the assertion once no other reason still needs it.
 */
export class IdleSleepBlocker {
  private readonly backend: PowerSaveBackend
  private blocker: number | null = null
  private keepAwake: boolean
  private running: number
  private routinesWorking: boolean
  private botWorkWorking: boolean
  private remoteEnabled: boolean
  private remotePreventSleep: RemotePreventSleep
  private onBattery: boolean
  private disposed = false

  constructor(options: IdleSleepBlockerOptions = {}) {
    this.backend = options.backend ?? powerSaveBlocker
    this.keepAwake = options.keepAwake ?? true
    this.running = options.running ?? 0
    this.routinesWorking = options.routinesWorking ?? false
    this.botWorkWorking = options.botWorkWorking ?? false
    this.remoteEnabled = options.remoteEnabled ?? false
    this.remotePreventSleep = options.remotePreventSleep ?? 'off'
    this.onBattery = options.onBattery ?? false
    this.reconcile()
  }

  /** Whether the shared power save blocker assertion is currently held. */
  isBlocking(): boolean {
    return this.blocker !== null
  }

  /** Huli: Settings > General's keep awake while agents work. */
  setKeepAwake(enabled: boolean): void {
    if (this.keepAwake === enabled) return
    this.keepAwake = enabled
    this.reconcile()
  }

  /** Huli: the number of sessions whose turn runs or waits on a permission. */
  setRunning(running: number): void {
    if (this.running === running) return
    this.running = running
    this.reconcile()
  }

  setRoutinesWorking(working: boolean): void {
    if (this.routinesWorking === working) return
    this.routinesWorking = working
    this.reconcile()
  }

  setBotWorkWorking(working: boolean): void {
    if (this.botWorkWorking === working) return
    this.botWorkWorking = working
    this.reconcile()
  }

  setRemote(enabled: boolean, mode: RemotePreventSleep): void {
    if (this.remoteEnabled === enabled && this.remotePreventSleep === mode) return
    this.remoteEnabled = enabled
    this.remotePreventSleep = mode
    this.reconcile()
  }

  setOnBattery(onBattery: boolean): void {
    if (this.onBattery === onBattery) return
    this.onBattery = onBattery
    this.reconcile()
  }

  /** Releases any held assertion and prevents future updates from reacquiring it during quit. */
  dispose(): void {
    this.disposed = true
    this.release()
  }

  private remoteNeedsAwake(): boolean {
    if (!this.remoteEnabled) return false
    if (this.remotePreventSleep === 'always') return true
    if (this.remotePreventSleep === 'ac') return !this.onBattery
    return false
  }

  private reconcile(): void {
    const agents = staysAwake({
      enabled: this.keepAwake,
      running: this.running,
      routines: this.routinesWorking,
    })
    const shouldBlock = !this.disposed && (agents || this.botWorkWorking || this.remoteNeedsAwake())
    if (shouldBlock) {
      if (this.blocker === null) {
        this.blocker = this.backend.start('prevent-app-suspension')
      }
    } else {
      this.release()
    }
  }

  private release(): void {
    if (this.blocker === null) return
    const id = this.blocker
    this.blocker = null
    if (!this.backend.isStarted || this.backend.isStarted(id)) {
      this.backend.stop(id)
    }
  }
}
