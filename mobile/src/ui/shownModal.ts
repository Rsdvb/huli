// Keeps a Modal's presentation tried until iOS shows it. iOS presents no view controller while
// another presentation is still leaving, such as a system menu's, whose spring took a second in
// the simulator; React Native's Modal then never tries again, though its state says it is up
// (run 47451129289's 89-recycle-bin: the delete dialog never came, 400 ms after the menu).

import { useEffect, useRef, useState } from 'react'
import { Platform } from 'react-native'

/** Longer than a fade's presentation takes to report itself shown. */
const RETRY_MS = 800
const TRIES = 6

/**
 * Spread `key` and `onShow` onto the Modal: on iOS, a modal that has not said it is shown a
 * while after it should be is mounted afresh under a new key, which presents it again.
 */
export function useShownModal(visible: boolean): { key: number; onShow: () => void } {
  const [attempt, setAttempt] = useState(0)
  const shown = useRef(false)

  useEffect(() => {
    if (!visible) {
      shown.current = false
      setAttempt(0)
      return
    }
    if (Platform.OS !== 'ios' || attempt >= TRIES) return
    const timer = setTimeout(() => {
      if (!shown.current) setAttempt((n) => n + 1)
    }, RETRY_MS)
    return () => clearTimeout(timer)
  }, [visible, attempt])

  return {
    key: attempt,
    onShow: () => {
      shown.current = true
    },
  }
}
