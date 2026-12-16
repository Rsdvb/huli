// 厂商专属智能体（Codebuddy Code、DeepSeek Harness、GLM Agent）的独立 API Key 写入辅助。
// Claude Code、Codex、OpenCode、Pi 统一由静态模型服务商库管理。

import { apiKeyProblem, type ApiKeyInput } from '@shared/api-key'
import { invalidParams } from './errors'
import { t } from './i18n'
import { isObject, readSettings, withSettingsFileLock, writeSettings } from './settings-file'

export type { ApiKeyInput }

// The variables an older Kite's API key wrote into Claude Code's settings.json `env`.
const CLAUDE_KEYS = [
  'ANTHROPIC_BASE_URL',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_MODEL',
] as const

// Codebuddy Code 从 settings.json 的 env 字段读取其密钥。
const CODEBUDDY_KEYS = ['CODEBUDDY_API_KEY'] as const

/**
 * Checks what was typed, so nothing that is not a key is written; a refusal says why in the user's
 * language. Claude Code's and Codex's keys live in the model provider library since Kettu v0.1.59,
 * so no agent takes an address or a model here any more.
 */
export function checkApiKey(input: ApiKeyInput, allowProvider = false): ApiKeyInput {
  const problem = apiKeyProblem(input, allowProvider)
  if (problem) throw invalidParams(t(`agent.apiKey.${problem}`))
  const baseUrl = input.baseUrl?.trim()
  const model = input.model?.trim()
  return { key: input.key.trim(), ...(baseUrl ? { baseUrl } : {}), ...(model ? { model } : {}) }
}

/**
 * Removes the variables an older Kite's API key wrote into Claude Code's settings file (its
 * ANTHROPIC_* keys), and `env` too once nothing else is in it; the agent reset still clears them.
 */
export async function clearClaudeKey(file: string): Promise<void> {
  await clearEnvKeys(file, CLAUDE_KEYS, 'Claude Code')
}

const CODEBUDDY = 'Codebuddy Code'

/** Sets Codebuddy Code's key in the settings file, keeping everything else in it. */
export async function writeCodebuddyKey(file: string, input: ApiKeyInput): Promise<void> {
  await withSettingsFileLock(file, async () => {
    const settings = await readSettings(file, CODEBUDDY)
    const env = isObject(settings.env) ? { ...settings.env } : {}
    env.CODEBUDDY_API_KEY = input.key
    await writeSettings(file, { ...settings, env })
  })
}

/** 清理 writeCodebuddyKey 写入的变量；若 env 变空则一并移除 env 键。 */
export async function clearCodebuddyKey(file: string): Promise<void> {
  await clearEnvKeys(file, CODEBUDDY_KEYS, CODEBUDDY)
}

async function clearEnvKeys(file: string, names: readonly string[], agent: string): Promise<void> {
  await withSettingsFileLock(file, async () => {
    const settings = await readSettings(file, agent)
    if (!isObject(settings.env)) return
    const env = { ...settings.env }
    if (!names.some((name) => name in env)) return
    for (const name of names) delete env[name]
    const next = { ...settings }
    if (Object.keys(env).length > 0) next.env = env
    else delete next.env
    await writeSettings(file, next)
  })
}
