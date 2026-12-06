// This phone's notifications on the paired computer, over the link (notifications.get and .set in
// src/shared/remote/push.ts): once connected to a host that sends them, it asks the user, gives the
// host this phone's push target and whether it wants plan limit alerts, and gives the extension
// what opens them.

import { useSyncExternalStore } from 'react'
import type { HostLink } from '@shared/remote/link'
import {
  NOTIFICATIONS_GET,
  NOTIFICATIONS_SET,
  PUSH_FEATURE,
  PUSH_VERSION,
  type NotificationsState,
} from '@shared/remote/push'
import { decodeRelayBytes, relayHostId } from '@shared/remote/relay'
import { activityTokensFor, liveActivityTokens, liveTurnsWanted } from '../live/activities'
import { getPrefs } from '../prefs'
import { loadDeviceKey } from '../store'
import { platform } from './platform'

export type PushStatus =
  /** Not known yet. */
  | 'pending'
  /** This phone or the computer has no notifications. */
  | 'unsupported'
  /** The user turned them off. */
  | 'off'
  /** The computer is not signed in to Huli Cloud, which it sends them through. */
  | 'signed-out'
  /** Huli: Apple refused this phone's push token, so the computer keeps none. */
  | 'refused'
  | 'on'

let status: PushStatus = 'pending'
const listeners = new Set<() => void>()

function setStatus(next: PushStatus): void {
  if (next === status) return
  status = next
  for (const listener of listeners) listener()
}

/** The status in a line for the user; null while it is not known. */
export function pushStatusText(value: PushStatus): string | null {
  switch (value) {
    case 'pending':
      return null
    case 'unsupported':
      return '通知：暂不可用'
    case 'off':
      return '通知：已关闭，可在系统设置中为纸鸢开启'
    case 'signed-out':
      return '通知：电脑未登录 Kite Cloud，暂时收不到'
    case 'refused':
      return '通知：Apple 不接受这台手机的推送地址，更新或重装纸鸢后再试'
    case 'on':
      return '通知：已开启'
  }
}

export function usePushStatus(): PushStatus {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => status,
  )
}

/** The target each link was last given, so a reconnect sends it again only when it changed. */
const sent = new WeakMap<HostLink, string>()
/** The sync running on each link, and the one queued after it. */
const running = new WeakMap<HostLink, Promise<string | null>>()
const queued = new WeakMap<HostLink, Promise<string | null>>()

/**
 * Registers this phone with the computer on `link`. Each paired computer is synced while it is the
 * active one, and keeps the registration after; resolves with the id its notifications carry.
 * Asked while a sync runs, as when a switch flips during one, it runs once more after it with the
 * choices as they are then, so the latest always reaches the computer; callers meanwhile share it.
 */
export function syncPush(link: HostLink, options: SyncOptions = {}): Promise<string | null> {
  const next = queued.get(link)
  if (next) return next
  const current = running.get(link)
  if (current) {
    const after = current
      .catch(() => null)
      .then(() => {
        queued.delete(link)
        return syncPush(link, options)
      })
    queued.set(link, after)
    return after
  }
  const run = syncOnce(link, options).finally(() => running.delete(link))
  running.set(link, run)
  return run
}

export interface SyncOptions {
  /**
   * Huli: a new connection: the target goes to the computer whatever it was last given, so one
   * that lost it (Apple refused a token, its file was restored) has the phone's current one.
   */
  fresh?: boolean
  /**
   * A paired computer other than the one shown, as a new push target reaches them all: it asks the
   * user nothing, says nothing of the status, and takes no part in the shown computer's Live
   * Activity state.
   */
  background?: boolean
}

/** The APNs token the last sync of each link found, to tell which computers have the latest. */
const tokens = new WeakMap<HostLink, string>()

/** The push token the last sync of `link` gave or found the computer had; null when none. */
export function pushTokenOf(link: HostLink): string | null {
  return tokens.get(link) ?? null
}

/**
 * After a notification switch changed (通知中隐藏内容, 额度提醒): the extension keeps quiet at
 * once, connected or not, and a connected computer hears the choices now; one that is away hears
 * them when it next syncs. Rejects with what failed, for the switch to say.
 */
export async function pushChoicesChanged(link: HostLink | null): Promise<void> {
  await platform.setQuiet(getPrefs().hidePreviews)
  if (link?.state.kind === 'connected') await syncPush(link)
}

async function syncOnce(link: HostLink, options: SyncOptions): Promise<string | null> {
  const background = options.background === true
  if (options.fresh) sent.delete(link)
  const status = (next: PushStatus): void => {
    if (!background) setStatus(next)
  }
  const state = link.state
  if (state.kind !== 'connected') return null
  const { welcome } = state
  if (
    !platform.supported ||
    welcome.protocol < PUSH_VERSION ||
    !welcome.features.includes(PUSH_FEATURE)
  ) {
    status('unsupported')
    return null
  }
  const current = (await link.request(NOTIFICATIONS_GET, undefined)) as NotificationsState
  const hostKey = decodeRelayBytes(current.host.key)
  if (!hostKey || (await relayHostId(hostKey)) !== current.host.id) {
    throw new Error('The host key does not match its id')
  }
  const device = await loadDeviceKey()
  // Without the keys the extension still shows each notification, with a generic text.
  if (device) {
    const quiet = getPrefs().hidePreviews
    await platform.share({ device, host: current.host, quiet }).catch(() => {})
  }

  if ((await platform.permission(!background)) !== 'granted') {
    if (current.target.apns) await link.request(NOTIFICATIONS_SET, { target: null })
    sent.delete(link)
    status('off')
    return current.host.id
  }
  const target = await platform.target()
  if (!target) {
    status('unsupported')
    return current.host.id
  }
  // A computer that says whether it has a turn's activity follows turns; an older one does not.
  const follows = typeof current.target.progress === 'boolean'
  const activity = await (background ? activityTokensFor : liveActivityTokens)(
    current.host,
    follows,
  ).catch(() => undefined)
  if (activity) target.activity = activity
  const text = JSON.stringify(target)
  // The computer drops a Live Activity token Apple no longer takes, or one whose activity it ended.
  const activityChanged =
    Boolean(current.target.activityStart) !== Boolean(activity?.start) ||
    Boolean(current.target.activityUpdate) !== Boolean(activity?.update) ||
    (follows && current.target.progress !== Boolean(activity?.progress))
  // Each choice goes only to a computer that answers with it; an older one would ignore it anyway.
  const choices: { limits?: boolean; liveProgress?: boolean } = {}
  // 额度提醒 is the phone's own switch.
  const limits = getPrefs().limitAlerts
  if ('limits' in current.choices && current.choices.limits !== limits) choices.limits = limits
  // It starts an activity for a turn begun while the phone is away only when asked to.
  const liveProgress = follows && liveTurnsWanted()
  if (follows && current.choices.liveProgress !== liveProgress) choices.liveProgress = liveProgress
  const changed = Object.keys(choices).length > 0
  let refused = current.refused === true
  if (!current.target.apns || activityChanged || changed || sent.get(link) !== text) {
    const answer = (await link.request(NOTIFICATIONS_SET, {
      target,
      ...(changed ? { choices } : {}),
    })) as NotificationsState | null
    sent.set(link, text)
    refused = answer?.refused === true
  }
  tokens.set(link, target.apns.token)
  status(refused ? 'refused' : current.signedIn ? 'on' : 'signed-out')
  return current.host.id
}

/** Another computer becomes the one shown: its status is not known until it is synced. */
export function resetPushStatus(): void {
  setStatus('pending')
}

/**
 * Before unpairing a computer: it stops sending (when its link is up), and the extension forgets
 * its key (`hostId`, the id its notifications carry). Other computers' notifications go on.
 */
export async function stopPush(link: HostLink | null, hostId: string | null): Promise<void> {
  if (hostId) await platform.unshare(hostId).catch(() => {})
  if (!link || link.state.kind !== 'connected') return
  sent.delete(link)
  const timeout = new Promise<void>((resolve) => setTimeout(resolve, 3000))
  await Promise.race([link.request(NOTIFICATIONS_SET, { target: null }), timeout]).catch(() => {})
}
