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

export type WakeReason = 'foreground' | 'network' | 'push' | 'retry'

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
  const inFront = () => AppState.currentState === 'active'
  // A listener may hear the state it started in; only a change of network counts.
  let network: string | null = null
  let ip: string | null = null
  // Each look at the address, so one that answers late gives way to a newer one.
  let looks = 0
  const seen = (state: Network.NetworkState) =>
    `${state.type}:${String(state.isConnected)}:${String(state.isInternetReachable)}`
  void Promise.all([Network.getNetworkStateAsync(), address()]).then(
    ([state, first]) => {
      network ??= seen(state)
      ip ??= first
    },
    () => {},
  )
  /** Whether the address moved since the last look; the first look only notes it. */
  const moved = async (): Promise<boolean | null> => {
    const look = ++looks
    const now = await address()
    if (look !== looks) return null
    const before = ip
    if (now !== null) ip = now
    return now !== null && before !== null && now !== before
  }
  const app = AppState.addEventListener('change', (status) => {
    if (status !== 'active') return
    wake('foreground')
    void moved().then((changed) => {
      if (changed && inFront()) wake('network')
    })
  })
  const net = Network.addNetworkStateListener((state) => {
    const now = seen(state)
    const kind = now !== network
    network = now
    if (state.isConnected === false) return
    if (kind) {
      if (inFront()) wake('network')
      // Noted for the next look, which then sees no change.
      return void moved()
    }
    void moved().then((changed) => {
      if (changed && inFront()) wake('network')
    })
  })
  const push = Notifications.addNotificationReceivedListener(() => {
    if (inFront()) wake('push')
  })
  return () => {
    app.remove()
    net.remove()
    push.remove()
  }
}
