// What the phone keeps, in the iOS Keychain: its own X25519 key, which every computer knows it by,
// and the computers it is paired with, one of them active.

import * as SecureStore from 'expo-secure-store'
import type { SavedComputers, SavedHost } from './savedHost'

export type { RoutePick, SavedComputers, SavedHost } from './savedHost'

const OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
}
const KEY_ITEM = 'huli.device.key'
/** Before several computers: the one computer, as a bare SavedHost. Read once to migrate. */
const LEGACY_HOST_ITEM = 'huli.host'
const HOSTS_ITEM = 'huli.hosts'

export function toBase64(bytes: Uint8Array): string {
  let text = ''
  for (const byte of bytes) text += String.fromCharCode(byte)
  return btoa(text)
}

export function fromBase64(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (char) => char.charCodeAt(0))
}

/** A key as Huli Cloud lists it, in base64url. */
export function fromBase64Url(text: string): Uint8Array {
  const plain = text.replace(/-/g, '+').replace(/_/g, '/')
  return fromBase64(plain + '='.repeat((4 - (plain.length % 4)) % 4))
}

/** A computer's id: the first 6 bytes of its public key in hex, the same on every pairing. */
export function computerIdOf(hostKey: string): string {
  let hex = ''
  for (const byte of fromBase64(hostKey).slice(0, 6)) hex += byte.toString(16).padStart(2, '0')
  return hex
}

/** The name the app shows for a computer: the user's own, or the computer's. */
export function computerName(host: Pick<SavedHost, 'name' | 'label'> | null | undefined): string {
  return host?.label?.trim() || host?.name || '电脑'
}

export async function loadDeviceKey(): Promise<Uint8Array | null> {
  const text = await SecureStore.getItemAsync(KEY_ITEM, OPTIONS)
  if (text === null) return null
  const key = fromBase64(text)
  if (key.length !== 32) throw new InvalidPairing()
  return key
}

export async function saveDeviceKey(privateKey: Uint8Array): Promise<void> {
  await SecureStore.setItemAsync(KEY_ITEM, toBase64(privateKey), OPTIONS)
}

function withId(host: Omit<SavedHost, 'id'> & { id?: string }): SavedHost {
  if (typeof host?.hostKey !== 'string' || !host.hostKey || !Array.isArray(host.addresses)) {
    throw new InvalidPairing()
  }
  return { ...host, id: host.id || computerIdOf(host.hostKey) }
}

export class InvalidPairing extends Error {}

/** Read the computers first. A missing identity for an existing pairing must never be replaced. */
export async function loadPairing<T>(deviceKey: (allowCreate: boolean) => Promise<T>) {
  const saved = await loadComputers()
  return { saved, key: await deviceKey(saved.hosts.length === 0) }
}

function parse<T>(text: string): T {
  try {
    return JSON.parse(text) as T
  } catch {
    throw new InvalidPairing()
  }
}

/** Only an absent item means no pairing. Keep unreadable data in place for a retry. */
export async function loadComputers(): Promise<SavedComputers> {
  const text = await SecureStore.getItemAsync(HOSTS_ITEM, OPTIONS)
  if (text !== null) {
    const saved = parse<SavedComputers & { v: number }>(text)
    if (saved?.v !== 1 || !Array.isArray(saved.hosts)) throw new InvalidPairing()
    const hosts = saved.hosts.map(withId)
    const active = hosts.some((h) => h.id === saved.active) ? saved.active : (hosts[0]?.id ?? null)
    return { active, hosts }
  }
  const legacy = await SecureStore.getItemAsync(LEGACY_HOST_ITEM, OPTIONS)
  if (legacy === null) return { active: null, hosts: [] }
  const host = withId(parse<Omit<SavedHost, 'id'>>(legacy))
  const migrated = { active: host.id, hosts: [host] }
  await saveComputers(migrated)
  await SecureStore.deleteItemAsync(LEGACY_HOST_ITEM, OPTIONS).catch(() => {})
  return migrated
}

export async function saveComputers(computers: SavedComputers): Promise<void> {
  if (computers.hosts.length === 0) {
    await SecureStore.deleteItemAsync(HOSTS_ITEM, OPTIONS)
    return
  }
  await SecureStore.setItemAsync(HOSTS_ITEM, JSON.stringify({ v: 1, ...computers }), OPTIONS)
}
