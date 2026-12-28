// The phone's Huli Cloud account (src/shared/huli-signin.ts does the sign-in itself): the system's
// web authentication session, the Keychain for the refresh token, and the relay's tokens, which go
// to relay.ts once signed in. Also the account's devices and computers, which the account page and
// the computer sheet list, and signing devices out.

import { useEffect, useState, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { requireOptionalNativeModule } from 'expo'
import { File, Paths } from 'expo-file-system'
import type { PinnedSockets } from './pinnedSocket'
import { RelayRegions } from './relayRegions'
import * as Device from 'expo-device'
import * as SecureStore from 'expo-secure-store'
import * as WebBrowser from 'expo-web-browser'
import { AccountApi, ACCOUNT_URL, type AccountFetch } from '@shared/account-api'
import {
  ACCOUNT_DELETE_PATH,
  ACCOUNT_PAGE_PATH,
  HuliCloudApi,
  type AccountComputer,
  type AccountDevices,
} from '@shared/huli-cloud'
import { CloudSession, type CloudStatus, type SignInResult } from '@shared/huli-signin'
import { currentPrimitives } from '@shared/remote/primitives'
import { APP_VERSION } from './connection'
import { CLOUD_REVOKED_AT_LAUNCH } from './dev/launchReset'
import { relayTokens, configureRegions } from './relay'
import { createStore, useSelector } from './select'
import { DEVICE, DEVICE_NAME, SYSTEM_VERSION } from './system/device'
import { fromBase64Url, toBase64, type SavedHost } from './store'

const VAULT_ITEM = 'huli.cloud.signin'
// This device only, never in a backup or on another iPhone; readable while locked after the first
// unlock, so a reconnect in the background can still get a relay token.
const VAULT_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
}

/** Form bodies as text, whatever React Native's fetch makes of URLSearchParams. */
const fetchText: AccountFetch = (url, init) =>
  fetch(
    url,
    init.body instanceof URLSearchParams
      ? {
          ...init,
          body: init.body.toString(),
          headers: {
            ...(init.headers as Record<string, string>),
            'content-type': 'application/x-www-form-urlencoded',
          },
        }
      : init,
  )

const accountApi = new AccountApi(ACCOUNT_URL, fetchText)
const cloudApi = new HuliCloudApi(ACCOUNT_URL, fetchText)

export const session = new CloudSession({
  api: accountApi,
  vault: {
    read: () => SecureStore.getItemAsync(VAULT_ITEM, VAULT_OPTIONS),
    write: (text) => SecureStore.setItemAsync(VAULT_ITEM, text, VAULT_OPTIONS),
    clear: () => SecureStore.deleteItemAsync(VAULT_ITEM, VAULT_OPTIONS),
  },
  authenticate: async (url, redirect) => {
    // Its own cookie jar each time: nothing of the sign-in stays in Safari.
    const result = await WebBrowser.openAuthSessionAsync(url, redirect, {
      preferEphemeralSession: true,
    })
    return result.type === 'success' ? result.url : null
  },
  random: (bytes) => crypto.getRandomValues(new Uint8Array(bytes)),
  sha256: (bytes) => currentPrimitives().sha256(bytes),
  info: {
    name: DEVICE_NAME,
    os: SYSTEM_VERSION,
    arch: Device.modelName ?? DEVICE,
    version: APP_VERSION,
  },
})

let status: CloudStatus = { state: 'signed-out', reason: null }
let loaded = false
const listeners = new Set<() => void>()

const regions = new RelayRegions({
  read: async () => {
    const file = new File(Paths.document, 'relay-regions.json')
    return file.exists ? file.text() : ''
  },
  write: async (text) => {
    const file = new File(Paths.document, 'relay-regions.json')
    if (!file.exists) file.create({ intermediates: true })
    await file.write(text)
  },
})

/** Show verified cache hits immediately, then follow refreshes and recheck on resume. */
export function useRelayRegions() {
  const [list, setList] = useState(() => regions.current())
  useEffect(() => {
    const update = () => setList(regions.current())
    const refresh = () => {
      update()
      void regions.refresh()
    }
    const unsubscribe = regions.subscribe(update)
    const app = AppState.addEventListener('change', (next) => {
      if (next === 'active') refresh()
    })
    refresh()
    return () => {
      unsubscribe()
      app.remove()
    }
  }, [])
  return list
}

session.onChanged((next) => {
  if (next.state === 'signed-in') void regions.refresh()
  status = next
  for (const listener of listeners) listener()
})

/** Reads the sign-in from the Keychain once; the relay gets its tokens from then on. */
export function startCloud(): void {
  if (loaded) return
  loaded = true
  configureRegions(regions, requireOptionalNativeModule<PinnedSockets>('HuliRelay'))
  relayTokens(
    () => session.relayToken(),
    () => session.status().state === 'signed-in',
  )
  const seeded = CLOUD_REVOKED_AT_LAUNCH
    ? SecureStore.setItemAsync(
        VAULT_ITEM,
        JSON.stringify({
          v: 1,
          revoked: true,
          account: { id: 'sim', email: 'sim@example.test', name: null },
        }),
        VAULT_OPTIONS,
      ).catch(() => {})
    : Promise.resolve()
  // Start the normal vault read synchronously so a simultaneous first dial
  // can await it instead of mistaking a slow Keychain for a signed-out phone.
  if (CLOUD_REVOKED_AT_LAUNCH) void seeded.then(() => session.load())
  else void session.load()
  // A Keychain that could not be read at launch, as before the first unlock, is read again once
  // the app comes to the front.
  AppState.addEventListener('change', (next) => {
    if (next === 'active') {
      void session.retryLoad()
      if (status.state === 'signed-in') void regions.refresh()
    }
  })
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useCloudStatus(): CloudStatus {
  return useSyncExternalStore(subscribe, () => status)
}

/** Huli: `register` signs up with an invite code first, then signs in the same way. */
export function signIn(mode?: 'register'): Promise<SignInResult> {
  return session.signIn(mode)
}

export function signOut(): Promise<void> {
  return session.signOut()
}

/** Closes the notice that Kite Cloud ended this phone's sign-in. */
export function dismissSignedOut(): Promise<void> {
  return session.dismissRevoked()
}

/** The account's web page, where devices are managed and how passwords are changed is said. */
export const ACCOUNT_PAGE_URL = `${ACCOUNT_URL}${ACCOUNT_PAGE_PATH}`

/** The page an account deletes itself on, which Apple asks of an app one can sign up in. */
export const ACCOUNT_DELETE_URL = `${ACCOUNT_URL}${ACCOUNT_DELETE_PATH}`

export const SIGN_IN_FAILURES: Record<Exclude<SignInResult, 'signed-in' | 'cancelled'>, string> = {
  denied: '登录被取消了。',
  failed: '登录没有完成，请再试一次。',
  network: '连不上 Kite Cloud，检查网络后再试。',
}

/** The account's devices and computers now; null while signed out. */
export function listAccount(): Promise<AccountDevices | null> {
  return session.withAccess((token) => cloudApi.devices(token))
}

export type DevicesState =
  | { state: 'loading' }
  | { state: 'ready'; devices: AccountDevices }
  | { state: 'failed' }
  | { state: 'signed-out' }

/** What every screen that lists the account shows, read once for all of them. */
const devicesStore = createStore<{ list: DevicesState; at: number }>({
  list: { state: 'loading' },
  at: 0,
})
/** A list read this recently is shown again as it is when another screen opens. */
const FRESH_MS = 15_000
let reading: Promise<void> | null = null

/** Reads the account's devices and computers again, once at a time. */
export function reloadAccount(): Promise<void> {
  reading ??= (async () => {
    try {
      const devices = session.status().state === 'signed-in' ? await listAccount() : null
      const list: DevicesState =
        session.status().state !== 'signed-in'
          ? { state: 'signed-out' }
          : devices
            ? { state: 'ready', devices }
            : { state: 'failed' }
      devicesStore.set({ list, at: Date.now() })
    } catch {
      devicesStore.set({ list: { state: 'failed' }, at: Date.now() })
    } finally {
      reading = null
    }
  })()
  return reading
}

const selectList = (value: { list: DevicesState }) => value.list

/** The account's devices and computers, read when a screen shows them, and on `reload`. */
export function useAccountDevices(): { list: DevicesState; reload(): Promise<void> } {
  const cloud = useCloudStatus()
  const list = useSelector(devicesStore, selectList)
  useEffect(() => {
    if (cloud.state === 'signing-in') return
    const { list: shown, at } = devicesStore.get()
    const stale = Date.now() - at > FRESH_MS
    const wrong = (cloud.state === 'signed-in') !== (shown.state !== 'signed-out')
    if (stale || wrong || shown.state === 'failed') void reloadAccount()
  }, [cloud])
  return { list, reload: reloadAccount }
}

/** Signs out one of the account's devices, or all but this phone. */
export async function revokeDevices(which: { device: string } | { others: true }): Promise<void> {
  const revoked = await session.withAccess((token) => cloudApi.revoke(token, which))
  if (revoked === null) throw new Error('没有登录 Kite Cloud。')
  await reloadAccount()
}

/** Whether a computer of the account is one this phone is paired with. */
export function pairedWith(computer: AccountComputer, hosts: SavedHost[]): SavedHost | null {
  if (!computer.key) return null
  const key = toBase64(fromBase64Url(computer.key))
  return hosts.find((h) => h.hostKey === key || h.relay?.id === computer.id) ?? null
}
