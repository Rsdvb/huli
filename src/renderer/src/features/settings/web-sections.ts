import { FEATURE_IDS } from '@shared/features'
import { isHosted } from '@renderer/lib/platform'
import type { SectionDef } from './model'

/**
 * What the web client's Settings leave out, by section and row: only what a browser cannot do.
 * The built-in browser runs in the desktop app, so only how links from agents open is left of
 * it; a page neither holds the app open nor starts at login, has no badge on a Dock or taskbar,
 * and the browser zooms it itself. Of the web clients, only the hosted one signs in to a Kettu
 * account; the others keep the account row, which says to sign in on the host.
 */
const LEFT_OUT: Partial<Record<SectionDef['id'], readonly string[] | 'all'>> = {
  browser: ['proxy', 'open-links-in', 'clear-data', 'allowed-sites'],
  // The agents' network is the desktop app's computer's own, which no device sees.
  'agent-network': 'all',
  isolation: 'all',
  // Huli: so is the backup of its data folder.
  backup: 'all',
  // Huli: and so are the feature switches, which the desktop app's window and computer follow;
  // More options keeps the General rows it holds.
  features: [...FEATURE_IDS, 'prompt-suggestions', 'computer-use', 'computer-elevated'],
  // Kettu's cloud is switched on the computer itself; Huli: only the hosted client signs in.
  account: isHosted ? ['cloud', 'marketplace-catalog', 'other-connections'] : 'all',
  general: ['always-on-top', 'confirm-quit', 'background', 'close-window', 'open-at-login'],
  appearance: ['app-icon', 'tray-icon', 'tray-icon-style', 'tray-icon-color', 'zoom'],
  layout: ['toolbar-pin'],
  notifications: ['badge'],
  permissions: ['allowed-sites'],
  advanced: ['browser-proxy'],
}

/**
 * The list's groups without what the web client leaves out; a section left without rows goes,
 * and so does a group left empty.
 */
export function webClusters(clusters: SectionDef[][]): SectionDef[][] {
  return clusters
    .map((cluster) =>
      cluster.flatMap((section) => {
        const rows = LEFT_OUT[section.id]
        if (!rows) return [section]
        if (rows === 'all') return []
        const kept = section.rows.filter((row) => !rows.includes(row.id))
        return kept.length > 0 ? [{ ...section, rows: kept }] : []
      }),
    )
    .filter((cluster) => cluster.length > 0)
}
