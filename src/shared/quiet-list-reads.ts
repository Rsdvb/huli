// Huli: reading the file lists of a session's folders again when nothing is known to have changed:
// the window has the focus again, or a connection opened. A project may bring a dozen folders and
// one list can take the host many seconds, so these reads go a few at a time and leave the host
// free for what the user opens. A change that is known, on disk or by the user, never waits here.

const AT_ONCE = 2
/** A list read this lately is not read again for the focus alone. */
const FRESH_MS = 10_000
/** A slow list stays fresh for this many times what it took, up to the limit. */
const FRESH_TIMES = 20
const FRESH_LIMIT_MS = 2 * 60_000
/** A read under way at a reconnect that began this lately waited for that very connection. */
const JUST_BEGUN_MS = 5000

export interface QuietReadsDeps {
  read(project: string): Promise<void>
  /** The read of the project's list under way. */
  running(project: string): Promise<void> | undefined
  failed(project: string): boolean
  /** Whether something still shows the project; the list of another is only marked. */
  shown(project: string): boolean
  mark(project: string): void
  /** The computer the project is on; each has its own line, so one away holds up no other. */
  computer(project: string): string | null
}

export class QuietListReads {
  private readonly began = new Map<string, number>()
  private readonly listed = new Map<string, { at: number; took: number }>()
  private readonly lines = new Map<string | null, { reading: number; waiting: string[] }>()

  constructor(private readonly deps: QuietReadsDeps) {}

  started(project: string): void {
    this.began.set(project, Date.now())
  }

  ended(project: string, ok: boolean): void {
    const now = Date.now()
    const began = this.began.get(project) ?? now
    this.began.delete(project)
    if (ok) this.listed.set(project, { at: now, took: now - began })
    else this.listed.delete(project)
  }

  /** The window has the focus again: read what is not fresh. */
  focused(project: string): void {
    if (this.deps.running(project)) return
    const last = this.listed.get(project)
    if (last) {
      const fresh = Math.min(FRESH_LIMIT_MS, Math.max(FRESH_MS, last.took * FRESH_TIMES))
      if (Date.now() - last.at < fresh) return
    }
    this.wait(project)
  }

  /** A connection opened, and changes may have been missed before it did: read each once. */
  reconnected(project: string): void {
    const running = this.deps.running(project)
    if (running && Date.now() - (this.began.get(project) ?? 0) < JUST_BEGUN_MS) {
      void running.then(() => {
        if (this.deps.failed(project)) this.wait(project)
      })
      return
    }
    this.wait(project)
  }

  private wait(project: string): void {
    const computer = this.deps.computer(project)
    let line = this.lines.get(computer)
    if (!line) this.lines.set(computer, (line = { reading: 0, waiting: [] }))
    if (line.waiting.includes(project)) return
    line.waiting.push(project)
    this.next(line)
  }

  private next(line: { reading: number; waiting: string[] }): void {
    while (line.reading < AT_ONCE) {
      const project = line.waiting.shift()
      if (project === undefined) return
      if (!this.deps.shown(project)) {
        this.deps.mark(project)
        continue
      }
      line.reading++
      void this.deps.read(project).finally(() => {
        line.reading--
        this.next(line)
      })
    }
  }
}
