// What brings the link to the computer back at once rather than when its backoff says: the app
// coming to the front, the network changing under it, and a notification arriving, which says the
// computer is up and has news.
//
// Huli: the network is told apart by its kind, whether it is up and reachable, and the phone's own
// address, so another Wi-Fi of the same kind, or cellular that took a new address, counts as a
// change too (the link then gives up tries on the network that went); the address is read again
// when the app comes to the front, since iOS says nothing of a change while the app is suspended.

import { AppState } from 'react-native'
import * as Network from 'expo-network'
import * as Notifications from 'expo-notifications'

import { listenForWakeups, type WakeReason } from './wakeups'
export type { WakeReason } from './wakeups'

/** The phone's address now, or null when it has none or cannot tell. */
async function address(): Promise<string | null> {
  try {
    const ip = await Network.getIpAddressAsync()
    return ip && ip !== '0.0.0.0' ? ip : null
  } catch {
    return null
  }
}

/** Calls `wake` on each of them while the app is in front; returns what stops listening. */
export function watchWakeups(wake: (reason: WakeReason) => void): () => void {
  return listenForWakeups(wake, {
    inFront: () => AppState.currentState === 'active',
    address,
    network: () => Network.getNetworkStateAsync(),
    onApp: (listener) => AppState.addEventListener('change', listener),
    onNetwork: (listener) => Network.addNetworkStateListener(listener),
    onPush: (listener) => Notifications.addNotificationReceivedListener(listener),
  })
}
