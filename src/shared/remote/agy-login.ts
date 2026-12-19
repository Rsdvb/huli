import type { HostParams, HostResult } from '../agent-host'

export type AgyLoginRequest = HostParams<'agents.startAgyLogin'> & { loginId: string }
export type AgyLoginStarted = HostResult<'agents.startAgyLogin'> & { loginId: string }
export type AgyLoginFinish = HostParams<'agents.finishAgyLogin'> & AgyLoginRequest

export function loginIdOf(params: object): string | null {
  return 'loginId' in params &&
    typeof params.loginId === 'string' &&
    /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(params.loginId)
    ? params.loginId
    : null
}
