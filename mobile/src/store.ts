// What the phone keeps, in the iOS Keychain: its own X25519 key, which every computer knows it by,
// and the computers it is paired with, one of them active.

import * as SecureStore from 'expo-secure-store'
import type { SavedComputers } from './savedHost'
import {
  loadComputersFrom,
  loadDeviceKeyFrom,
  loadPairingFrom,
  saveComputersTo,
  saveDeviceKeyTo,
  type PairingKeyValueStore,
} from './pairingStore'

export type { RoutePick, SavedComputers, SavedHost } from './savedHost'
export {
  InvalidPairing,
  computerIdOf,
  computerName,
  fromBase64,
  fromBase64Url,
  toBase64,
} from './pairingStore'

const OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
}

const secureStore: PairingKeyValueStore = {
  getItem: (key) => SecureStore.getItemAsync(key, OPTIONS),
  setItem: (key, value) => SecureStore.setItemAsync(key, value, OPTIONS),
  deleteItem: (key) => SecureStore.deleteItemAsync(key, OPTIONS),
}

export function loadDeviceKey(): Promise<Uint8Array | null> {
  return loadDeviceKeyFrom(secureStore)
}

export function saveDeviceKey(privateKey: Uint8Array): Promise<void> {
  return saveDeviceKeyTo(secureStore, privateKey)
}

/** Read the computers first. A missing identity for an existing pairing must never be replaced. */
export function loadPairing<T>(deviceKey: (allowCreate: boolean) => Promise<T>) {
  return loadPairingFrom(secureStore, deviceKey)
}

/** Only an absent item means no pairing. Keep unreadable data in place for a retry. */
export function loadComputers(): Promise<SavedComputers> {
  return loadComputersFrom(secureStore)
}

export function saveComputers(computers: SavedComputers): Promise<void> {
  return saveComputersTo(secureStore, computers)
}
