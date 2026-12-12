// Huli: Kite publishes no signed native plugin manifest, so the protocol converter is not
// downloaded. Each build ships the bridge it compiled from native/bridge in its resources
// (huli-build.yml, tools/huli/build-bridge.mjs), and the component host installs that copy the
// way it installs the notch island's helper: from the bundled file, nothing fetched.

import { join } from 'node:path'
import type { Platform } from '@shared/platform'
import { protocolBridgeFile } from '@shared/protocol-bridge'

/** The resources folder a packaged app holds the bridge in, as electron-builder.yml copies it. */
export const BUNDLED_BRIDGE_DIR = 'protocol-bridge'

export interface BundledBridgeLocation {
  packaged: boolean
  /** `process.resourcesPath` of a packaged app. */
  resourcesPath: string
  /** `app.getAppPath()`: a development run takes the build of `pnpm build:bridge` in `out/`. */
  appPath: string
  platform: NodeJS.Platform
}

/** The bridge this build installs from; the file may be missing, which the install reports. */
export function bundledProtocolBridgeFile(location: BundledBridgeLocation): string {
  const file = protocolBridgeFile(location.platform as Platform)
  return location.packaged
    ? join(location.resourcesPath, BUNDLED_BRIDGE_DIR, file)
    : join(location.appPath, 'out', 'native-plugins', file)
}
