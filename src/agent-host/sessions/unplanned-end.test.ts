import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { noteSystemEnded } from '../../main/system-ended'
import { parseRunningSessionsFile, type RunningSessionsFile } from './running-file'
import { takeSystemEnd, unplannedEnds } from './unplanned-end'

const HOUR = 60 * 60_000
const now = 100 * HOUR

function left(over: Partial<RunningSessionsFile> = {}): RunningSessionsFile {
  const sessions = [
    { sessionId: 'long', startedAt: now - 3 * HOUR, waitingForUser: false, resumed: true as const },
    { sessionId: 'again', startedAt: now - HOUR, waitingForUser: false, resumed: true as const },
    { sessionId: 'new', startedAt: now - HOUR, waitingForUser: false },
  ]
  return { version: 1, updatedAt: now - HOUR + 1000, gracefulShutdown: false, sessions, ...over }
}

test('a crash goes on, except where going on was cut off at once', () => {
  expect(unplannedEnds(left(), null, now)).toEqual(['long', 'new'])
  expect(unplannedEnds(left(), null, now + 24 * HOUR)).toEqual([])
  expect(unplannedEnds(null, now, now)).toEqual([])
  const kept = parseRunningSessionsFile(JSON.parse(JSON.stringify(left())))
  expect(unplannedEnds(kept as RunningSessionsFile, null, now)).toEqual(['long', 'new'])
})

test('a quit waits for the user, and a shutdown of the computer does not', () => {
  const quit = left({ gracefulShutdown: true })
  expect(unplannedEnds(quit, null, now)).toEqual([])
  expect(unplannedEnds(quit, quit.updatedAt - 2000, now)).toEqual(['long', 'new'])
  // The note of an earlier shutdown says nothing about this quit.
  expect(unplannedEnds(quit, quit.updatedAt - HOUR, now)).toEqual([])
})

test('the note of a shutdown counts for one start', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'kite-system-end-'))
  onTestFinished(() => rm(dir, { recursive: true, force: true }))
  expect(await takeSystemEnd(dir)).toBeNull()
  noteSystemEnded(dir, now)
  expect(await takeSystemEnd(dir)).toBe(now)
  expect(await takeSystemEnd(dir)).toBeNull()
  await mkdir(path.join(dir, 'state'), { recursive: true })
  await writeFile(path.join(dir, 'state', 'system-ended.json'), '{"at":"x"}')
  expect(await takeSystemEnd(dir)).toBeNull()
})
