import type { IsolationSpace, Installation } from '@shared/isolation'
import { setTimeout as delay } from 'node:timers/promises'

// Direct.3 gives the gateway ten seconds to release its lock. A controller
// draining a long request can take longer. Never repeat the stop request.
export async function confirmExit(
  previous: string,
  identity: () => Promise<string>,
  idle: () => Promise<boolean>,
  wait: () => Promise<void> = () => delay(500),
) {
  if (!previous) return false
  let remaining = previous.split('/')
  for (let i = 0; i < 70; i++) {
    await wait()
    const observed = await identity()
    if (!observed) return (await idle()) && !(await identity())
    const current = observed.split('/')
    if (current.some((key) => !remaining.includes(key))) return false
    remaining = current
  }
  return false
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function bytes(n: unknown) {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER
    ? Math.floor(n)
    : undefined
}

// Keep URLs, raw job logs, proxy errors, device IDs and account details out of IPC.
export function summarize(
  result: Record<string, unknown>,
  now = Date.now(),
): Pick<IsolationSpace, 'state' | 'installation'> {
  if (result.account === 'setup' || result.account === 'locked') return { state: result.account }
  const data = record(result.data)
  const job = record(data.job)
  const progress = record(job.setup_progress)
  const phase = progress.phase
  let installation: Installation | undefined
  if (phase === 'image' || phase === 'packages' || phase === 'tools' || phase === 'services') {
    const total = bytes(progress.total)
    const received = bytes(progress.received)
    const verifying = progress.operation === 'verify'
    if (job.running === true || job.canceled === true || job.error) {
      installation = {
        phase,
        verifying,
        mode: job.running === true ? 'active' : job.canceled ? 'paused' : 'failed',
        received: received !== undefined && total ? Math.min(received, total) : received,
        total: total || undefined,
        speed: !verifying && job.running === true ? bytes(progress.bytes_per_second) : undefined,
      }
    }
  }
  if (!result.data || data.account_locked) return { state: 'locked', installation }
  if (job.running) return { state: 'running', installation }
  if (!data.vm_running) return { state: 'stopped', installation }
  const gate = record(record(data.safety).gate)
  const ready =
    data.vm_running === true &&
    data.ready === true &&
    data.network_open === true &&
    !data.network_paused &&
    !data.network_error &&
    gate.mode === 'open' &&
    gate.policy_verified === true &&
    !gate.fault &&
    typeof gate.until === 'string' &&
    Date.parse(gate.until) > now
  return { state: ready ? 'ready' : 'blocked', installation }
}
