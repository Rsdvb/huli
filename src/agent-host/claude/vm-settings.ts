// Huli: the owner's Claude Code settings a chat in a VM follows, as one of the computer's own does:
// its sub-agents, from Kite's settings, and the auto-compact window and prompt cache duration of
// the user's settings.json. Read with every prompt, which goes out at once, so the file is read in
// step and only when it changed.

import { readFileSync, statSync } from 'node:fs'
import {
  AUTO_COMPACT_MAX,
  AUTO_COMPACT_MIN,
  canonicalClaudeModel,
  PROMPT_CACHE_TTLS,
} from '@shared/agents'
import {
  SUBAGENT_KEYS,
  type SubagentSettings,
  type VmClaudeSettings,
} from '@shared/claude-subagents'
import { isObject } from '../settings-file'

type FileSettings = Omit<VmClaudeSettings, keyof SubagentSettings>

const TTLS: readonly unknown[] = PROMPT_CACHE_TTLS

function windowOf(entry: unknown): number | null {
  const value = isObject(entry) ? entry.autoCompactWindow : undefined
  return typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= AUTO_COMPACT_MIN &&
    value <= AUTO_COMPACT_MAX
    ? value
    : null
}

function parse(text: string): FileSettings {
  const settings: unknown = JSON.parse(text.replace(/^\uFEFF/, ''))
  if (!isObject(settings)) return {}
  const all = windowOf(settings)
  const models: Record<string, number> = {}
  if (isObject(settings.modelSettings)) {
    for (const [name, entry] of Object.entries(settings.modelSettings)) {
      const size = windowOf(entry)
      if (size !== null) models[canonicalClaudeModel(name)] = size
    }
  }
  const ttl = settings.promptCacheTtl
  return {
    ...(all !== null ? { autoCompactWindow: all } : {}),
    ...(Object.keys(models).length > 0 ? { modelWindows: models } : {}),
    ...(TTLS.includes(ttl) ? { promptCacheTtl: ttl as '5m' | '1h' } : {}),
  }
}

export class VmClaude {
  private last: { file: string; stamp: string; settings: FileSettings } | null = null

  /** What the VM's Claude Code is told; a file that is missing or cannot be read says nothing. */
  read(run: SubagentSettings | null, file: string | null): VmClaudeSettings {
    const chosen: SubagentSettings = {}
    for (const key of SUBAGENT_KEYS) {
      if (run?.[key] !== undefined) Object.assign(chosen, { [key]: run[key] })
    }
    return { ...(file === null ? {} : this.ofFile(file)), ...chosen }
  }

  private ofFile(file: string): FileSettings {
    let stamp = ''
    let settings: FileSettings = {}
    try {
      const { mtimeMs, size } = statSync(file)
      stamp = `${mtimeMs}:${size}`
      if (this.last?.file === file && this.last.stamp === stamp) return this.last.settings
      settings = parse(readFileSync(file, 'utf8'))
    } catch {
      // No file, or one being written: its next reading tells.
    }
    this.last = { file, stamp, settings }
    return settings
  }
}
