// Pure pairing storage logic kept free of Expo/RN imports so root typecheck and unit tests run
// without mobile/node_modules installed.

import type { SavedComputers, SavedHost } from './savedHost'

export const KEY_ITEM = 'huli.device.key'
/** Before several computers: the one computer, as a bare SavedHost. Read once to migrate. */
export const LEGACY_HOST_ITEM = 'huli.host'
export const HOSTS_ITEM = 'huli.hosts'

export interface PairingKeyValueStore {
  getItem(key: string): Promise<string | null>
  setItem(key: string, value: string): Promise<void>
  deleteItem(key: string): Promise<void>
}

export class InvalidPairing extends Error {}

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

function withId(host: Omit<SavedHost, 'id'> & { id?: string }): SavedHost {
  if (typeof host?.hostKey !== 'string' || !host.hostKey || !Array.isArray(host.addresses)) {
    throw new InvalidPairing()
  }
  return { ...host, id: host.id || computerIdOf(host.hostKey) }
}

function parse<T>(text: string): T {
  try {
    return JSON.parse(text) as T
  } catch {
    throw new InvalidPairing()
  }
}

export async function loadDeviceKeyFrom(store: PairingKeyValueStore): Promise<Uint8Array | null> {
  const text = await store.getItem(KEY_ITEM)
  if (text === null) return null
  const key = fromBase64(text)
  if (key.length !== 32) throw new InvalidPairing()
  return key
}

export async function saveDeviceKeyTo(
  store: PairingKeyValueStore,
  privateKey: Uint8Array,
): Promise<void> {
  await store.setItem(KEY_ITEM, toBase64(privateKey))
}

export async function saveComputersTo(
  store: PairingKeyValueStore,
  computers: SavedComputers,
): Promise<void> {
  if (computers.hosts.length === 0) {
    await store.deleteItem(HOSTS_ITEM)
    return
  }
  await store.setItem(HOSTS_ITEM, JSON.stringify({ v: 1, ...computers }))
}

/** Only an absent item means no pairing. Keep unreadable data in place for a retry. */
export async function loadComputersFrom(store: PairingKeyValueStore): Promise<SavedComputers> {
  const text = await store.getItem(HOSTS_ITEM)
  if (text !== null) {
    const saved = parse<SavedComputers & { v: number }>(text)
    if (saved?.v !== 1 || !Array.isArray(saved.hosts)) throw new InvalidPairing()
    const hosts = saved.hosts.map(withId)
    const active = hosts.some((h) => h.id === saved.active) ? saved.active : (hosts[0]?.id ?? null)
    return { active, hosts }
  }
  const legacy = await store.getItem(LEGACY_HOST_ITEM)
  if (legacy === null) return { active: null, hosts: [] }
  const host = withId(parse<Omit<SavedHost, 'id'>>(legacy))
  const migrated = { active: host.id, hosts: [host] }
  await saveComputersTo(store, migrated)
  await store.deleteItem(LEGACY_HOST_ITEM).catch(() => {})
  return migrated
}

/** Read the computers first. A missing identity for an existing pairing must never be replaced. */
export async function loadPairingFrom<T>(
  store: PairingKeyValueStore,
  deviceKey: (allowCreate: boolean) => Promise<T>,
) {
  const saved = await loadComputersFrom(store)
  return { saved, key: await deviceKey(saved.hosts.length === 0) }
}
