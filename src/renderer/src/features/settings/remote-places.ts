// Huli: Settings › 远程与电脑 holds what were two sections, remote access and the computers this
// one connects to. A computer's page is an item of the section under `host:<id>`, since a
// computer can be both a paired device and a host by the same key; a paired device keeps its id.
// Links from elsewhere land on the part they are about, by the group's id.

import { openHostSettingsItem, openHostSettingsRow } from './host-sections'

const HOST_PREFIX = 'host:'

/** The parts of the section, top to bottom, as their groups are named. */
export type RemotePart = 'reach' | 'devices' | 'guests' | 'computers' | 'advanced'

/** The item id of a computer's page. */
export function hostItem(hostId: string): string {
  return `${HOST_PREFIX}${hostId}`
}

/** Kettu's links name a computer's page as its former Hosts section's item, `hosts:<id>`. */
const HOSTS_PART_PREFIX = 'hosts:'

/** The computer an item id names, or null for a paired device's. */
export function hostOfItem(item: string): string | null {
  if (item.startsWith(HOST_PREFIX)) return item.slice(HOST_PREFIX.length)
  if (item.startsWith(HOSTS_PART_PREFIX)) return item.slice(HOSTS_PART_PREFIX.length)
  return null
}

/** Opens a computer's page. */
export function openHostPage(hostId: string): void {
  openHostSettingsItem(null, 'remote', hostItem(hostId))
}

/** Opens this computer's section at one of its parts, or at its top. */
export function openRemote(part: RemotePart = 'reach'): void {
  openHostSettingsRow(null, 'remote', null, part)
}
