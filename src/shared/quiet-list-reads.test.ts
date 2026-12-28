import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { QuietListReads } from './quiet-list-reads'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

function setup() {
  const running = new Map<string, Promise<void>>()
  const ends = new Map<string, (ok?: boolean) => Promise<void>>()
  const failed = new Set<string>()
  const hidden = new Set<string>()
  const marked: string[] = []
  const asked: string[] = []
  const read = (project: string): Promise<void> => {
    asked.push(project)
    quiet.started(project)
    const done = new Promise<void>((resolve) => {
      ends.set(project, async (ok = true) => {
        if (ok) failed.delete(project)
        else failed.add(project)
        quiet.ended(project, ok)
        running.delete(project)
        resolve()
        await vi.advanceTimersByTimeAsync(0)
      })
    })
    running.set(project, done)
    return done
  }
  const quiet = new QuietListReads({
    read,
    running: (project) => running.get(project),
    failed: (project) => failed.has(project),
    shown: (project) => !hidden.has(project),
    mark: (project) => void marked.push(project),
    computer: (project) => (project.startsWith('far:') ? 'far' : null),
  })
  return { quiet, read, asked, hidden, marked, end: (p: string, ok?: boolean) => ends.get(p)!(ok) }
}

it('reads a few lists at a time per computer, each once, and only marks one no longer shown', async () => {
  const f = setup()
  for (const project of ['a', 'b', 'c', 'd', 'far:a', 'c']) f.quiet.reconnected(project)
  expect(f.asked).toEqual(['a', 'b', 'far:a'])
  f.hidden.add('c')
  await f.end('a')
  expect(f.asked).toEqual(['a', 'b', 'far:a', 'd'])
  expect(f.marked).toEqual(['c'])
})

it('keeps a list read lately for the focus, a slow one for longer, and never a failed one', async () => {
  const f = setup()
  const focusAfter = (ms: number) => {
    vi.advanceTimersByTime(ms)
    f.asked.length = 0
    f.quiet.focused('a')
    return f.asked.length
  }
  expect(focusAfter(0)).toBe(1)
  // Under way: one read is enough.
  expect(focusAfter(100)).toBe(0)
  await f.end('a')
  expect(focusAfter(9000)).toBe(0)
  expect(focusAfter(1500)).toBe(1)
  vi.advanceTimersByTime(3000)
  await f.end('a')
  expect(focusAfter(50_000)).toBe(0)
  expect(focusAfter(11_000)).toBe(1)
  vi.advanceTimersByTime(60_000)
  await f.end('a')
  expect(focusAfter(119_000)).toBe(0)
  expect(focusAfter(2000)).toBe(1)
  await f.end('a', false)
  expect(focusAfter(0)).toBe(1)
})

it('reads again on a new connection, save for a read that just began and goes through', async () => {
  const f = setup()
  void f.read('a')
  f.quiet.reconnected('a')
  await f.end('a')
  expect(f.asked).toEqual(['a'])
  // Fresh or not, changes may have been missed.
  f.quiet.reconnected('a')
  expect(f.asked).toEqual(['a', 'a'])
  f.quiet.reconnected('a')
  await f.end('a', false)
  expect(f.asked).toEqual(['a', 'a', 'a'])
  // One from well before the connection may have looked before the changes.
  vi.advanceTimersByTime(6000)
  f.quiet.reconnected('a')
  expect(f.asked).toEqual(['a', 'a', 'a', 'a'])
})
