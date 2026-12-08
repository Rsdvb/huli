// Native Messaging host helper constants shared between main process and packaging scripts.

import type { Platform } from './platform'

export const BROWSER_HOST_NAME = 'kettu-browser-host'
/**
 * Huli: Kite's own host, which only Kite's extension (Rsdvb/kite-browser-extension) talks to, so
 * Kite never writes or overwrites an installed Kettu's `KETTU_NATIVE_MESSAGING_HOST_NAME`.
 */
export const NATIVE_MESSAGING_HOST_NAME = 'io.github.rsdvb.kite'
export const KETTU_NATIVE_MESSAGING_HOST_NAME = 'sh.kettu.browser'

// Huli: the ID Kite's extension's public key gives every build of it (its kite/brand.mjs).
export const DEV_BROWSER_EXTENSION_ID = 'mbbblhjfgcijakchiflmbiehekacgogl'

// Official published store extension IDs (Chrome Web Store + Microsoft Edge Add-ons).
export const OFFICIAL_BROWSER_EXTENSION_IDS: readonly string[] = [DEV_BROWSER_EXTENSION_ID]

export function browserHostFile(platform: Platform): string {
  return platform === 'win32' ? `${BROWSER_HOST_NAME}.exe` : BROWSER_HOST_NAME
}
