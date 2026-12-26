import type { TokenTotals } from '@shared/thread'
import type { ModelTokens } from '../connection'
import { addTokenTotals } from '../session-updates'
import { gooseCallUsage, mapTokenTotals } from './mapper'
import { completionUsage } from './usage-wire'

interface Calls {
  tokens: TokenTotals | null
  format: 'standard' | 'goose'
  ids: Set<string>
  models: Map<string, TokenTotals>
  unnamed: boolean
}

/** A turn can carry the same amounts on several channels. Use one source only. */
export class CallTotals {
  private readonly turns = new Map<string, Calls>()

  delete(id: string) {
    this.turns.delete(id)
  }

  add(id: string, frame: unknown, format: Calls['format']) {
    const call = format === 'goose' ? gooseCallUsage(frame) : null
    const tokens = mapTokenTotals(format === 'goose' ? call?.usage : completionUsage(frame))
    if (!tokens) return null
    let current = this.turns.get(id)
    if (current?.format === 'standard' && format === 'goose') return null
    if (!current || current.format !== format) {
      current = { tokens: null, ids: new Set(), models: new Map(), unnamed: false, format }
      this.turns.set(id, current)
    }
    if (call?.messageId != null) {
      if (current.ids.has(call.messageId)) return null
      current.ids.add(call.messageId)
    }
    current.tokens = addTokenTotals(current.tokens, tokens)
    const name = (frame as { model?: unknown })?.model
    if (typeof name === 'string' && name.length && name.length <= 200 && current.models.size < 128)
      current.models.set(name, addTokenTotals(current.models.get(name) ?? null, tokens))
    else current.unnamed = true
    return tokens
  }

  take(id: string) {
    const current = this.turns.get(id)
    this.delete(id)
    const models: ModelTokens[] = []
    if (current && !current.unnamed)
      for (const [model, tokens] of current.models) models.push({ model, tokens })
    return { tokens: current?.tokens ?? null, models }
  }
}
