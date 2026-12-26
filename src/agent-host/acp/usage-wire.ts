// ACP 2.16 moved individual calls to token_usage. Older agents still attach usage
// to a prompt result or idle state. Carry only checked counts through the SDK's _meta.
import type { Usage } from '@agentclientprotocol/sdk/unstable'

const key = 'sh.kettu/legacyUsage'
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function reading(raw: unknown): Usage | null {
  if (!record(raw) || !Number.isSafeInteger(raw.totalTokens) || Number(raw.totalTokens) < 0)
    return null
  const usage: Usage = { totalTokens: Number(raw.totalTokens) }
  for (const field of [
    'inputTokens',
    'outputTokens',
    'cachedReadTokens',
    'cachedWriteTokens',
    'thoughtTokens',
  ] as const) {
    const n = raw[field]
    if (typeof n === 'number' && Number.isSafeInteger(n) && n >= 0) usage[field] = n
  }
  return usage
}

export function completionUsage(value: unknown): Usage | null {
  if (!record(value)) return null
  return reading(value.usage) ?? (record(value._meta) ? reading(value._meta[key]) : null)
}

function keepUsage(value: Record<string, unknown>) {
  const usage = reading(value.usage)
  if (!usage) return value
  const rest = { ...value }
  delete rest.usage
  return { ...rest, _meta: { ...(record(value._meta) ? value._meta : {}), [key]: usage } }
}

export function retainUsage<T>(message: T): T {
  if (!record(message)) return message
  const { result, params } = message
  if (record(result) && typeof result.stopReason === 'string' && result.usage)
    return { ...message, result: keepUsage(result) }
  if (message.method !== 'session/update' || !record(params) || !record(params.update))
    return message
  const update = params.update
  if (update.sessionUpdate === 'state_update' && update.state === 'idle' && update.usage)
    return { ...message, params: { ...params, update: keepUsage(update) } }
  return message
}
