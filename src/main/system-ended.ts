// Huli: leaves the note of `@shared/system-ended`.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SYSTEM_ENDED_FILE } from '@shared/system-ended'
import { createLogger } from './log'

const log = createLogger('system-ended')

/** At once, since the system may end the process right after. */
export function noteSystemEnded(userDataPath: string, now = Date.now()): void {
  const folder = join(userDataPath, 'state')
  try {
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, SYSTEM_ENDED_FILE), JSON.stringify({ at: now }))
  } catch (error) {
    log.warn(`Could not note that the system ends: ${String(error)}`)
  }
}
