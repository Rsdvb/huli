// Work an event asks for that only a screen in view needs, as reading a list again: done at once
// while the screen shows, else once, when it shows again, however many events came meanwhile.

import { useCallback, useEffect, useRef, useState } from 'react'
import { useIsFocused, useNavigation } from 'expo-router'

/** A function that runs `run` now while the screen shows, or once it shows again. */
export function useWhenShown(run: () => void): () => void {
  const focused = useIsFocused()
  const shown = useRef(focused)
  shown.current = focused
  const latest = useRef(run)
  latest.current = run
  const pending = useRef(false)
  useEffect(() => {
    if (!focused || !pending.current) return
    pending.current = false
    latest.current()
  }, [focused])
  return useCallback(() => {
    if (shown.current) latest.current()
    else pending.current = true
  }, [])
}

/**
 * Runs `run` each time the screen comes into view: when its navigator focuses it, and for a tab
 * also when its tab is pressed, which the native tab bar reports itself.
 */
export function useOnShown(run: () => void): void {
  const navigation = useNavigation()
  const latest = useRef(run)
  latest.current = run
  useEffect(() => {
    const call = () => latest.current()
    const listen = navigation.addListener.bind(navigation) as unknown as (
      event: 'focus' | 'tabPress',
      callback: () => void,
    ) => () => void
    const offFocus = listen('focus', call)
    const offPress = listen('tabPress', call)
    return () => {
      offFocus()
      offPress()
    }
  }, [navigation])
}

/**
 * Stays false while a pushed screen's native stack transition animates, then flips true on
 * `transitionEnd` (ignoring closing transitions) or after a bounded fallback. Heavy secondary
 * chrome (SwiftUI menu trees, git status watches) waits for this so first open stays fluid.
 */
export function useTransitionSettled(instant = false): boolean {
  const navigation = useNavigation()
  const [settled, setSettled] = useState(instant)
  useEffect(() => {
    if (instant) {
      setSettled(true)
      return
    }
    let done = false
    let raf: number | null = null
    const finish = () => {
      if (done) return
      done = true
      raf = requestAnimationFrame(() => {
        raf = null
        setSettled(true)
      })
    }
    const listen = navigation.addListener.bind(navigation) as unknown as (
      event: 'transitionEnd',
      callback: (e: { data?: { closing?: boolean } }) => void,
    ) => () => void
    const off = listen('transitionEnd', (e) => {
      if (!e?.data?.closing) finish()
    })
    const timer = setTimeout(finish, 320)
    return () => {
      done = true
      off()
      clearTimeout(timer)
      if (raf !== null) cancelAnimationFrame(raf)
    }
  }, [navigation, instant])
  return settled
}
