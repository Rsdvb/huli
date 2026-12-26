// 全部电脑: while home shows every paired computer, the computers other than the active one each get
// a light link of their own, which reads only their session lists, projects and folders and keeps
// them current by their events. Nothing else goes over it: no threads, no push, no watches. The
// active computer keeps its full link (host.tsx). What each one listed last is kept in its cache
// (cache.ts), so a computer that cannot be reached still shows what it had, marked offline.

import { useCallback, useEffect } from 'react'
import { watchWakeups } from './reconnect'
import { readLists, writeLists } from './cache'
import { deviceKey, followAppPace, linkTo } from './connection'
import { getHost, readFolders, UNREACHABLE_AFTER } from './host'
import { createStore, useSelector } from './select'
import type { SavedHost } from './store'

import { createFleet, type FleetComputer } from './fleetCore'
export type { FleetState, FleetComputer } from './fleetCore'
const store = createStore<ReadonlyMap<string, FleetComputer>>(new Map())
export const { syncFleet, wakeFleet, rerouteFleet, fleetLink } = createFleet({
  store,
  readLists,
  writeLists,
  deviceKey,
  readFolders,
  followAppPace,
  linkTo,
  watchWakeups,
  saved: (id) => getHost().computers.hosts.find((h) => h.id === id),
  offlineAfter: UNREACHABLE_AFTER,
})
const all = (value: ReadonlyMap<string, FleetComputer>) => value

/** The computers other than the active one, while home shows every computer. */
export function useFleet(): ReadonlyMap<string, FleetComputer> {
  return useSelector(store, all)
}

/** Keeps the fleet's links while `on` and the screen that asks is mounted. */
export function useFleetLinks(hosts: readonly SavedHost[], activeId: string | null, on: boolean) {
  const ids = hosts.map((h) => h.id).join(',')
  const sync = useCallback(
    () => syncFleet(getHost().computers.hosts, activeId, on),
    // The ids stand for the computers; a change of a computer's other fields is no reason to relink.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ids, activeId, on],
  )
  useEffect(() => {
    sync()
  }, [sync])
  useEffect(() => () => syncFleet([], null, false), [])
}
