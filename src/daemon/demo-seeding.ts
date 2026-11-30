// Huli: the review demo computer's sessions as it starts from them (tools/huli/README.md, Review
// demo computer): the daemon adds the demo project and plays the seed's prompts on the fake agent
// through the agent host's own socket, as a window would, so a reviewer's first look shows work
// already done. Once they are in, a marker in the demo folder says so until the next reset.

import { access, writeFile } from 'node:fs/promises'
import type { PortChannel } from '@shared/port-channel'
import { DEMO_AGENT_ID } from '@shared/remote/demo'
import { connectPort } from '@shared/socket-port'
import { DEMO_PROJECT_NAME, DEMO_SEED_PROMPTS } from '../../tools/fake-agent/demo-project.ts'

/** How long one seed turn may take. */
const TURN_MS = 60_000

interface Answer {
  type: 'response' | 'error' | 'event'
  id?: number
  result?: unknown
  error?: { code?: string; message?: string }
}

/** Requests over a window's port to the agent host, answered in order of their ids. */
class Client {
  private next = 1
  private readonly waiting = new Map<number, (answer: Answer) => void>()

  constructor(private readonly port: PortChannel) {
    port.onMessage((data) => {
      const answer = data as Answer
      if (answer.type === 'event' || typeof answer.id !== 'number') return
      this.waiting.get(answer.id)?.(answer)
      this.waiting.delete(answer.id)
    })
    port.onClose(() => {
      for (const reply of this.waiting.values()) {
        reply({ type: 'error', error: { code: 'closed', message: 'The agent host went' } })
      }
      this.waiting.clear()
    })
  }

  request<T>(method: string, params?: unknown): Promise<T> {
    const id = this.next++
    return new Promise((resolve, reject) => {
      this.waiting.set(id, (answer) => {
        if (answer.type === 'response') resolve(answer.result as T)
        else reject(new Error(`${method}: ${answer.error?.message ?? answer.error?.code}`))
      })
      this.port.send({ type: 'request', id, method, params })
    })
  }

  close(): void {
    this.port.close()
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Waits for the session's first turn to end. */
async function turnEnded(client: Client, sessionId: string): Promise<void> {
  const until = Date.now() + TURN_MS
  while (Date.now() < until) {
    const snapshot = await client.request<{ entries: { kind: string }[] }>('sessions.snapshot', {
      sessionId,
    })
    if (snapshot.entries.some((entry) => entry.kind === 'turn_end')) return
    await sleep(500)
  }
  throw new Error(`The seed session ${sessionId} did not end its turn in time`)
}

/** Adds the demo project and its seed sessions on the agent host at `socketPath`. */
export async function seedDemoSessions(socketPath: string, project: string): Promise<void> {
  const client = new Client(await connectPort(socketPath))
  try {
    const projects = await client.request<{ path: string }[]>('projects.list')
    let projectPath = projects.find((entry) => entry.path === project)?.path ?? null
    if (!projectPath) {
      const added = await client.request<{ path: string }>('projects.add', { path: project })
      projectPath = added.path
      await client.request('projects.update', { path: projectPath, name: DEMO_PROJECT_NAME })
    }
    // A seed cut short by a stop goes on where it was, without a second copy of a session.
    const titles = new Set(
      (await client.request<{ title: string | null }[]>('sessions.list', { projectPath })).map(
        (session) => session.title,
      ),
    )
    for (const text of DEMO_SEED_PROMPTS) {
      if (titles.has(text) || titles.has(text.slice(0, 50))) continue
      const session = await client.request<{ id: string }>('sessions.create', {
        agentId: DEMO_AGENT_ID,
        projectPath,
        prompt: [{ type: 'text', text }],
      })
      await turnEnded(client, session.id)
    }
  } finally {
    client.close()
  }
}

/** Seeds the demo once after a reset; later starts find the marker and leave it. */
export async function seedDemoOnce(
  socketPath: string,
  project: string,
  seededFile: string,
): Promise<boolean> {
  const seeded = await access(seededFile).then(
    () => true,
    () => false,
  )
  if (seeded) return false
  await seedDemoSessions(socketPath, project)
  await writeFile(seededFile, `${new Date().toISOString()}\n`, { mode: 0o600 })
  return true
}
