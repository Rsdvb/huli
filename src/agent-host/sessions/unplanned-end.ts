// Huli: the sessions that go on by themselves although no update ended the app: those a crash or
// the computer's shutdown cut off. Whoever quits the app may have meant to stop them, so after that
// they wait to be continued.

import { readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { SYSTEM_ENDED_FILE, systemEndedAt } from '@shared/system-ended'
import type { RunningSessionsFile } from './running-file'

const MAX_AGE_MS = 24 * 60 * 60_000
/** The last snapshot is written as the app ends, or at a heartbeat shortly before. */
const SAME_END_MS = 5 * 60_000
/** A turn that went on after such an end and was cut off again this soon may be the reason. */
const TOO_SOON_MS = 10 * 60_000

/** Takes the note the app left, so it counts for one start only. */
export async function takeSystemEnd(userDataPath: string): Promise<number | null> {
  const file = path.join(userDataPath, 'state', SYSTEM_ENDED_FILE)
  try {
    return systemEndedAt(await readFile(file, 'utf8'))
  } catch {
    return null
  } finally {
    await rm(file, { force: true }).catch(() => {})
  }
}

export function unplannedEnds(
  previous: RunningSessionsFile | null,
  systemEnd: number | null,
  now: number,
): string[] {
  if (!previous || previous.updatedAt <= 0) return []
  const at = previous.updatedAt
  const bySystem = systemEnd !== null && Math.abs(systemEnd - at) <= SAME_END_MS
  if ((previous.gracefulShutdown && !bySystem) || now - at > MAX_AGE_MS) return []
  return previous.sessions
    .filter((item) => !(item.resumed && at - item.startedAt < TOO_SOON_MS))
    .map((item) => item.sessionId)
}
