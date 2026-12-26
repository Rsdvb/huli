// One bounded foreground check shares its result with the network listener.
interface NetworkState {
  type?: string
  isConnected?: boolean
  isInternetReachable?: boolean
}
interface Subscription {
  remove(): void
}
interface WakeSources {
  inFront(): boolean
  address(): Promise<string | null>
  network(): Promise<NetworkState>
  onApp(listener: (status: string) => void): Subscription
  onNetwork(listener: (state: NetworkState) => void): Subscription
  onPush(listener: () => void): Subscription
}
export type WakeReason = 'foreground' | 'network' | 'push' | 'retry'

export function listenForWakeups(wake: (reason: WakeReason) => void, sources: WakeSources) {
  const { inFront, address } = sources
  // A listener may hear the state it started in; only a change of network counts.
  let network: string | null = null
  let ip: string | null = null
  // Each look at the address, so one that answers late gives way to a newer one.
  let looks = 0
  let disposed = false
  let networkChangedWhileBackground = false
  let foreground: ReturnType<typeof setTimeout> | undefined
  const cancelForeground = () => {
    clearTimeout(foreground)
    foreground = undefined
  }
  const notify = (changed: boolean) => {
    if (disposed) return
    if (!inFront()) {
      if (changed) networkChangedWhileBackground = true
      return
    }
    if (!changed && foreground === undefined) return
    cancelForeground()
    wake(changed ? 'network' : 'foreground')
  }
  const seen = (state: NetworkState) =>
    `${state.type}:${String(state.isConnected)}:${String(state.isInternetReachable)}`
  void Promise.all([sources.network(), address()]).then(
    ([state, first]) => {
      network ??= seen(state)
      ip ??= first
    },
    () => {},
  )
  /** Whether the address moved since the last look; the first look only notes it. */
  const moved = async (checkNetwork = false): Promise<boolean | null> => {
    const look = ++looks
    const [now, state] = await Promise.all([
      address(),
      checkNetwork ? sources.network().catch(() => null) : null,
    ])
    if (look !== looks) return null
    // A delayed native notification for this same transition must see the
    // new network as its baseline, even if the IP lookup finished first.
    const kind = state && network !== null && seen(state) !== network
    if (state) network = seen(state)
    const before = ip
    if (now !== null) ip = now
    return (
      Boolean(kind && state?.isConnected !== false) ||
      (now !== null && before !== null && now !== before)
    )
  }
  const app = sources.onApp((status) => {
    cancelForeground()
    if (status !== 'active') {
      looks++
      return
    }
    if (networkChangedWhileBackground) {
      networkChangedWhileBackground = false
      notify(true)
      // Refresh both baselines without waking twice for the same transition.
      void moved(true)
      return
    }
    // Bound ordinary recovery, but still upgrade it if the latest read finds a change.
    foreground = setTimeout(() => notify(false), 100)
    void moved(true).then((changed) => {
      if (changed !== null) notify(changed)
    })
  })
  const net = sources.onNetwork((state) => {
    const now = seen(state)
    const kind = network !== null && now !== network
    network = now
    if (state.isConnected === false) {
      if (kind && !inFront()) networkChangedWhileBackground = true
      looks++
      return
    }
    if (kind) {
      notify(true)
      // Noted for the next look, which then sees no change.
      return void moved()
    }
    void moved().then((changed) => {
      if (changed !== null) notify(changed)
    })
  })
  const push = sources.onPush(() => {
    if (inFront()) wake('push')
  })
  return () => {
    disposed = true
    looks++
    cancelForeground()
    app.remove()
    net.remove()
    push.remove()
  }
}

/** The active computer and the overview share one set of native listeners and IP lookups. */
export function shareWakeups(start: (wake: (reason: WakeReason) => void) => () => void) {
  const listeners = new Set<(reason: WakeReason) => void>()
  let stop: (() => void) | undefined
  return (listener: (reason: WakeReason) => void) => {
    listeners.add(listener)
    stop ??= start((reason) => {
      for (const current of listeners) current(reason)
    })
    return () => {
      if (!listeners.delete(listener) || listeners.size) return
      stop?.()
      stop = undefined
    }
  }
}
