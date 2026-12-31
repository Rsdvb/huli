// What the isolation page is doing, kept outside the page. An engine download or a VM's export goes
// on when the settings close, and the page shows it, or how it ended, when it opens again.

import { create } from 'zustand'
import { openInKite } from '@renderer/features/isolation/dock-state'
import { refreshPreparedForAgent } from '@renderer/features/session/new-session/prepared'
import { refreshAgentOptions } from '@renderer/stores/agent-options'
import type { IsolationAction, IsolationResult } from '@shared/isolation'
import { ISOLATION_AGENT_ID } from '@shared/isolation'

type Outcome = Pick<IsolationResult, 'error' | 'vmTransfer' | 'update'>

interface IsolationRun {
  /** The last reading; a refresh replaces it. */
  data: IsolationResult | null
  /** How the user's last action ended, until their next one or until the page closes. */
  outcome: Outcome
  /** The user's action in progress. */
  operation: IsolationAction['action'] | null
}

export const useIsolationRun = create<IsolationRun>(() => ({
  data: null,
  outcome: {},
  operation: null,
}))

/** These leave the settings for the workbench, which shows how they went. */
const inWorkbench: readonly IsolationAction['action'][] = [
  'create',
  'open',
  'browser',
  'terminal',
  'project',
  'settings',
  'network',
  'recovery',
  'storage',
  'reset',
]

let pending: 'refresh' | 'user' | null = null
let sequence = 0
let pageOpen = false

export async function refreshAccounts() {
  if ((await refreshAgentOptions(null, ISOLATION_AGENT_ID)) === 'read')
    refreshPreparedForAgent(null, ISOLATION_AGENT_ID)
}

function outcomeOf({ error, vmTransfer, update }: IsolationResult): Outcome {
  return {
    ...(error ? { error } : {}),
    ...(vmTransfer ? { vmTransfer } : {}),
    ...(update ? { update } : {}),
  }
}

/** The page opened. What it returns runs when the page closes: what it showed has been seen. */
export function isolationPageOpened(): () => void {
  pageOpen = true
  return () => {
    pageOpen = false
    if (pending !== 'user') useIsolationRun.setState({ outcome: {} })
  }
}

/** Runs an action, or quietly a refresh; the result, or null when it was not run or not used. */
export async function runIsolation(
  request: IsolationAction,
  quiet = false,
): Promise<IsolationResult | null> {
  const call = window.kettu.app.isolation
  if (!call || pending === 'user' || (quiet && pending)) return null
  // A refresh may take several seconds. It must never eat the next click.
  const ticket = ++sequence
  pending = quiet ? 'refresh' : 'user'
  if (!quiet) useIsolationRun.setState({ operation: request.action, outcome: {} })
  const { action } = request
  const poll =
    action === 'activation' || action === 'checkEngine'
      ? window.setInterval(() => {
          void call({ action: 'list' })
            .then((view) => {
              if (ticket === sequence && pending === 'user' && (view.installing || view.engine))
                useIsolationRun.setState({ data: view })
            })
            .catch(() => {})
        }, 1000)
      : undefined
  try {
    const result = inWorkbench.includes(action) ? await openInKite(request) : await call(request)
    if (sequence !== ticket) return null
    if (quiet) {
      useIsolationRun.setState({ data: result })
      return result
    }
    const seen = pageOpen || !inWorkbench.includes(action)
    useIsolationRun.setState({
      data: { ...result, error: undefined, vmTransfer: undefined, update: undefined },
      outcome: seen ? outcomeOf(result) : {},
    })
    if (
      (action === 'chatAccess' || action === 'remove' || result.vmTransfer === 'imported') &&
      !result.error
    )
      void refreshAccounts().catch(() => {})
    return result
  } catch {
    if (sequence === ticket)
      useIsolationRun.setState(({ data }) =>
        quiet
          ? { data: { ...(data ?? { spaces: [] }), error: 'failed' } }
          : { data: data ?? { spaces: [] }, outcome: { error: 'failed' } },
      )
    return null
  } finally {
    window.clearInterval(poll)
    if (sequence === ticket) {
      pending = null
      if (!quiet) useIsolationRun.setState({ operation: null })
    }
  }
}
