// Huli: what the review demo computer's agent host refuses a paired device beyond what every host
// does (src/shared/remote/demo.ts holds the list), whatever its remote host passed on.

import { demoAllows } from '@shared/remote/demo'

/** The remote host's own requests on a device's port, whose answers the device never sees. */
const REMOTE_HOST_ONLY: ReadonlySet<string> = new Set([
  'media.authorize',
  'artifacts.content',
  'artifacts.runtime',
])

export function demoRefuses(project: string) {
  return (method: string, params: unknown, id: number): boolean => {
    if (id < 0 && REMOTE_HOST_ONLY.has(method)) return false
    return !demoAllows(method, params, project)
  }
}
