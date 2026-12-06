// Keeps notifications going while the app runs: syncs them each time the link connects, the
// system changes the push target or the app comes back to the front, where they may have been
// turned on or off in Settings; and publishes the active computer's link for answers sent from a
// notification. Presses on notifications are taken by responses.ts, which it loads: a tap opens
// through src/links.ts, on the computer that sent it.

import { useEffect } from 'react'
import { AppState } from 'react-native'
import {
  useActiveHost,
  useHostActions,
  useHostSelector,
  useLinkSession,
  useMaybeLink,
  type HostData,
} from '../host'
import { publishLink } from './live-link'
import { platform } from './platform'
import './responses'
import { pushTokenOf, resetPushStatus, syncPush } from './sync'

const pickComputers = (d: HostData) => d.computers.hosts

export function PushBridge() {
  const link = useMaybeLink()
  const host = useActiveHost()
  const computers = useHostSelector(pickComputers)
  const { notePushId } = useHostActions()
  // A connection the host resumed, after a drop or on a move to another route, is the same
  // registration.
  const session = useLinkSession()

  useEffect(() => {
    resetPushStatus()
  }, [link])

  useEffect(() => {
    publishLink(link ? { link, active: host, computers } : null)
  }, [link, host, computers])

  useEffect(() => () => publishLink(null), [])

  useEffect(() => {
    if (!link || session === null) return
    // Each new connection hands the computer the phone's current target, even an unchanged one.
    const run = (fresh = false): void =>
      void syncPush(link, { fresh })
        .then((id) => {
          if (id) notePushId(id, pushTokenOf(link))
        })
        .catch(() => {})
    run(true)
    const offTarget = platform.onTargetChange(() => run())
    // Notifications are switched in the system's Settings, which takes the app to the background;
    // a glance at Control Center or Face ID only makes it inactive.
    let away = false
    const offApp = AppState.addEventListener('change', (next) => {
      if (next === 'background') away = true
      else if (next === 'active' && away) {
        away = false
        run()
      }
    })
    return () => {
      offTarget()
      offApp.remove()
    }
    // notePushId reads the active computer when it runs; a new one each render is no change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [link, session])

  return null
}
