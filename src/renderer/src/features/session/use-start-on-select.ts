import { useSyncExternalStore } from 'react'
const key = 'kite.isolation.startOnSelect'
const changed = 'kite-isolation-start-changed'
function subscribe(fn: () => void) {
  window.addEventListener('storage', fn)
  window.addEventListener(changed, fn)
  return () => {
    window.removeEventListener('storage', fn)
    window.removeEventListener(changed, fn)
  }
}
function read() {
  return localStorage.getItem(key) === 'true'
}
export function useStartOnSelect() {
  return useSyncExternalStore(subscribe, read)
}

export function setStartOnSelect(checked: boolean) {
  localStorage.setItem(key, String(checked))
  window.dispatchEvent(new Event(changed))
}
