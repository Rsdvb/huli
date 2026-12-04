// A quit's kill of an agent or command server whose kill by the system did not land, as when
// taskkill outlasted the quit's limit on a loaded machine.

import { expect, it } from 'vitest'
import type { Platform } from '@shared/platform'
import { spawnAgent } from './agent-process'
import type { ProcessControl } from './process-tree'
import { tempFolder } from './testing/temp'

/** Reads its input until it ends, as a stdio server does, and only then exits. */
const SERVER = "process.stdin.resume(); process.stdin.on('end', () => process.exit(0))"

it('ends a process the kill missed once its input closes, so its folder is let go', async () => {
  const platform = process.platform as Platform
  const control: ProcessControl = {
    platform,
    list: async () => [],
    kill: () => {},
    taskkill: async () => {
      throw Object.assign(new Error('taskkill timed out'), { code: 'ETIMEDOUT' })
    },
    delay: async () => {},
  }
  const words = { command: process.execPath, args: ['-e', SERVER], env: {} }
  const agent = spawnAgent(
    { ...words, shell: false, display: words },
    {
      platform,
      env: { PATH: process.env.PATH ?? '' },
      cwd: await tempFolder('kite-agent-kill-'),
      onStderr: () => {},
      control,
    },
  )
  try {
    expect(agent.pid).not.toBeNull()
    await agent.kill()
    const outcome = await Promise.race([
      agent.exited.then(() => 'exited'),
      new Promise((resolve) => setTimeout(resolve, 10_000, 'running')),
    ])
    expect(outcome).toBe('exited')
  } finally {
    if (!agent.hasExited && agent.pid) process.kill(agent.pid)
  }
})
