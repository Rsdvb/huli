// Huli: the prompted hidden sessions Kite opened in an agent that keeps them on disk past their
// close, agy's side questions, kept in `state/hidden-leftovers.json` until a pass at a later start
// finds nothing of them: a removal a crash or a quit cut short is done then, and a summary another
// agy process wrote back since is removed too. Huli's own; see tools/huli/README.md.

import path from 'node:path'
import { isAgentId, type AgentId } from '@shared/thread'
import { JsonFile, type LogFn } from './storage'

export interface HiddenLeftover {
  agentId: AgentId
  acpSessionId: string
  /** When it was opened, epoch ms. */
  at: number
}

export interface HiddenLeftoversFile {
  version: 1
  sessions: HiddenLeftover[]
}

export const HIDDEN_LEFTOVERS_VERSION = 1

/** The most kept; the oldest go first. */
export const MAX_HIDDEN_LEFTOVERS = 1_000
/** How long one is looked for again at each start while passes still find something of it. */
export const HIDDEN_LEFTOVER_DAYS = 7
const ID_CHARS = 512

function entryOf(item: unknown): HiddenLeftover | null {
  if (typeof item !== 'object' || item === null) return null
  const o = item as Record<string, unknown>
  if (typeof o.agentId !== 'string' || !isAgentId(o.agentId)) return null
  if (typeof o.acpSessionId !== 'string' || o.acpSessionId === '') return null
  if (o.acpSessionId.length > ID_CHARS) return null
  const at = typeof o.at === 'number' && Number.isFinite(o.at) ? o.at : 0
  return { agentId: o.agentId, acpSessionId: o.acpSessionId, at }
}

/** Reads the file's sessions, leaving out a malformed entry and a repeated one. */
export function parseHiddenLeftoversFile(
  data: Record<string, unknown>,
): HiddenLeftoversFile | string {
  if (!Array.isArray(data.sessions)) return 'sessions is not a list'
  const seen = new Set<string>()
  const sessions: HiddenLeftover[] = []
  for (const item of data.sessions) {
    const entry = entryOf(item)
    if (!entry) continue
    const key = keyOf(entry.agentId, entry.acpSessionId)
    if (seen.has(key)) continue
    seen.add(key)
    sessions.push(entry)
  }
  return { version: 1, sessions: sessions.slice(-MAX_HIDDEN_LEFTOVERS) }
}

export function hiddenLeftoversFile(
  userDataPath: string,
  log: LogFn,
): JsonFile<HiddenLeftoversFile> {
  return new JsonFile<HiddenLeftoversFile>({
    file: path.join(userDataPath, 'state', 'hidden-leftovers.json'),
    version: HIDDEN_LEFTOVERS_VERSION,
    migrations: {},
    parse: parseHiddenLeftoversFile,
    empty: () => ({ version: 1, sessions: [] }),
    log,
    // Written at once: a crash right after a side question still finds it.
    debounceMs: 0,
  })
}

function keyOf(agentId: AgentId, acpSessionId: string): string {
  return `${agentId}\n${acpSessionId.toLowerCase()}`
}

export class HiddenLeftovers {
  /** Oldest first, as the file keeps them. */
  private readonly byKey = new Map<string, HiddenLeftover>()
  /** The keys the file held when it was read: what earlier runs left. */
  private readonly before = new Set<string>()
  private loading: Promise<void> | null = null

  constructor(
    private readonly file: JsonFile<HiddenLeftoversFile>,
    private readonly now: () => number = Date.now,
  ) {}

  /** Read on first use, so that nothing of it runs at startup. */
  private ready(): Promise<void> {
    this.loading ??= this.file.load().then(
      (data) => {
        for (const entry of data.sessions) {
          const key = keyOf(entry.agentId, entry.acpSessionId)
          this.before.add(key)
          if (!this.byKey.has(key)) this.byKey.set(key, entry)
        }
      },
      // A file that cannot be read starts empty and is written anew.
      () => {},
    )
    return this.loading
  }

  /**
   * The sessions earlier runs left to remove, oldest first; not those of this run, whose own
   * removal is under way and whose agent may still have them open.
   */
  async leftBefore(): Promise<HiddenLeftover[]> {
    await this.ready()
    return [...this.byKey.entries()]
      .filter(([key]) => this.before.has(key))
      .map(([, entry]) => entry)
  }

  /** Keeps a session until a later start finds nothing of it. */
  async add(agentId: AgentId, acpSessionId: string): Promise<void> {
    if (acpSessionId === '') return
    await this.ready()
    const key = keyOf(agentId, acpSessionId)
    this.byKey.delete(key)
    this.before.delete(key)
    this.byKey.set(key, { agentId, acpSessionId, at: this.now() })
    while (this.byKey.size > MAX_HIDDEN_LEFTOVERS) {
      this.byKey.delete(this.byKey.keys().next().value!)
    }
    this.save()
  }

  /** Nothing of it is left, or looking for it was given up. */
  async forget(agentId: AgentId, acpSessionId: string): Promise<void> {
    await this.ready()
    if (this.byKey.delete(keyOf(agentId, acpSessionId))) this.save()
  }

  /** Whether one kept since `at` is past the days its removal is tried again. */
  expired(entry: HiddenLeftover): boolean {
    return this.now() - entry.at > HIDDEN_LEFTOVER_DAYS * 24 * 60 * 60 * 1000
  }

  async flush(): Promise<void> {
    if (this.loading) await this.loading
    return this.file.flush()
  }

  private save(): void {
    this.file.save({ version: 1, sessions: [...this.byKey.values()] })
  }
}
