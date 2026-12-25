// An agent's extension tools reach the host's ThemeStore through whoever keeps the themes folder,
// the desktop app's main process or the daemon. Huli: the agent theme tools (read or set the agent
// theme and the chosen theme) come the same way; every call comes from the agent host, so each is
// checked in full before anything is written.

import type { HostThemeSummary, ThemeCallAnswer } from '@shared/host-control'
import { LISTING_ID } from '@shared/market-publish'
import {
  AGENT_THEME_ID,
  agentColorsOf,
  agentThemeFile,
  MAX_AGENT_THEME_NAME,
  type AgentThemeInstalled,
  type ThemeCallAnswer as AgentThemeCallAnswer,
  type ThemeSnapshot,
} from '@shared/theme-palette'
import {
  BUILTIN_THEME_ID,
  THEME_ID,
  THEME_PACKAGE_MAX_BYTES,
  THEME_PACKAGE_MAX_FILES,
  type ThemeGithubSource,
} from '@shared/themes'
import { isFullPath, type ThemeStore } from './themes'
import type { SettingsStore } from './settings'

export interface ThemeOwner {
  themes: Pick<
    ThemeStore,
    | 'refresh'
    | 'state'
    | 'installMarketplace'
    | 'installGithub'
    | 'installLocalPath'
    | 'fileOf'
    | 'remove'
    | 'chosenId'
    | 'putOwn'
    | 'ownText'
    | 'nameOf'
  >
  /** Huli: the settings that choose a theme, for the agent theme tools. */
  settings?: Pick<SettingsStore, 'get' | 'update'>
  /** Currently active color theme id from settings (reflects daemon settings as well as desktop). */
  chosenId?(): string
  /** Optional callback invoked when a Marketplace or GitHub theme is installed with `use: true` on headless hosts. */
  selectTheme?(id: string): void
}

type AgentThemeOwner = ThemeOwner & Required<Pick<ThemeOwner, 'settings'>>

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The agent theme a call names, checked; undefined when the call's is not one. */
function agentOf(raw: unknown): AgentThemeInstalled | null | undefined {
  if (raw === null) return null
  if (!isRecord(raw) || typeof raw.name !== 'string') return undefined
  const name = raw.name.trim()
  if (name.length === 0 || name.length > MAX_AGENT_THEME_NAME) return undefined
  const colors = agentColorsOf(raw.colors)
  return colors ? { name, colors } : undefined
}

async function snapshot(owner: AgentThemeOwner): Promise<ThemeSnapshot> {
  const appearance = owner.settings.get().appearance
  let agent: AgentThemeInstalled | null = null
  const text = await owner.themes.ownText(AGENT_THEME_ID)
  if (text !== null) {
    try {
      const raw = JSON.parse(text) as Record<string, unknown>
      const colors = agentColorsOf(raw.agentColors)
      if (colors && typeof raw.name === 'string') agent = { name: raw.name, colors }
    } catch {
      // A file changed by hand reads as no agent theme.
    }
  }
  const chosen = appearance.colorTheme
  return {
    chosen,
    chosenName: chosen === BUILTIN_THEME_ID ? 'Kettu' : (owner.themes.nameOf(chosen) ?? chosen),
    agent,
    colorMode: appearance.theme,
  }
}

/** Huli: the agent theme tools' read or set (`read_theme`, `set_theme_colors`). */
async function answerAgentThemeCall(
  call: Record<string, unknown>,
  owner: AgentThemeOwner,
): Promise<AgentThemeCallAnswer> {
  try {
    if (call.kind === 'set') {
      const agent = agentOf(call.agent)
      const chosen = call.chosen
      if (agent === undefined) return { error: 'The agent theme is not valid.' }
      if (typeof chosen !== 'string' || (chosen !== BUILTIN_THEME_ID && !THEME_ID.test(chosen))) {
        return { error: 'The chosen theme is not a theme id.' }
      }
      await owner.themes.putOwn(
        AGENT_THEME_ID,
        agent ? agentThemeFile(agent.name, agent.colors) : null,
      )
      // A theme that is gone since leaves the built-in one showing.
      const shown =
        chosen === BUILTIN_THEME_ID || owner.themes.nameOf(chosen) !== null
          ? chosen
          : BUILTIN_THEME_ID
      if (owner.settings.get().appearance.colorTheme !== shown) {
        owner.settings.update({ appearance: { colorTheme: shown } })
      }
    }
    return { result: await snapshot(owner) }
  } catch (error) {
    return { error: (error as Error).message }
  }
}

function swatchOf(theme: {
  light?: { colors: Record<string, string | undefined> }
  dark?: { colors: Record<string, string | undefined> }
}): { bg?: string; fg?: string } | undefined {
  const variant = theme.dark ?? theme.light
  if (!variant) return undefined
  const bg = variant.colors['bg-app'] ?? variant.colors['bg-surface']
  const fg = variant.colors['text-primary'] ?? variant.colors['primary-from']
  return bg || fg ? { ...(bg ? { bg } : {}), ...(fg ? { fg } : {}) } : undefined
}

export async function answerThemeCall(call: unknown, owner: ThemeOwner): Promise<ThemeCallAnswer> {
  if (!isRecord(call)) return { error: 'Not a theme call.' }
  if (call.kind === 'read' || call.kind === 'set') {
    const { settings } = owner
    if (!settings) return { error: 'This computer takes no agent theme; it shows no window.' }
    return answerAgentThemeCall(call, { ...owner, settings })
  }
  const currentChosen = (): string => owner.chosenId?.() ?? owner.themes.chosenId()

  if (call.kind === 'list') {
    try {
      const state = await owner.themes.refresh(call.force === true ? { force: true } : undefined)
      const chosen = currentChosen()
      const list: HostThemeSummary[] = [
        {
          id: BUILTIN_THEME_ID,
          name: 'Kettu',
          active: chosen === BUILTIN_THEME_ID,
          source: 'builtin',
        },
        ...state.installed.map((item): HostThemeSummary => {
          let diskPath: string | undefined
          if (!item.plugin) {
            try {
              diskPath = owner.themes.fileOf(item.id)
            } catch {
              diskPath = undefined
            }
          }
          const swatch = swatchOf(item.theme)
          return {
            id: item.id,
            name: item.theme.name,
            active: chosen === item.id,
            source: item.plugin
              ? 'plugin'
              : item.marketplace
                ? 'marketplace'
                : item.github
                  ? 'github'
                  : 'file',
            ...(item.marketplace?.listingId ? { listingId: item.marketplace.listingId } : {}),
            ...(item.plugin?.id ? { pluginId: item.plugin.id } : {}),
            ...(item.marketplace?.handle ? { handle: item.marketplace.handle } : {}),
            ...(item.marketplace?.official ? { official: true } : {}),
            ...(item.github ? { github: item.github } : {}),
            ...(diskPath ? { path: diskPath } : {}),
            version: item.theme.version ?? null,
            format: item.theme.format === 1 ? 1 : 2,
            optionsCount: item.theme.options?.length ?? 0,
            ...(item.hasCss ? { hasCss: true } : {}),
            ...(swatch ? { swatch } : {}),
          }
        }),
      ]
      return { result: { kind: 'list', chosen, themes: list } }
    } catch (error) {
      return { error: (error as Error).message }
    }
  }

  if (call.kind === 'installMarketplace') {
    const listingId = call.listingId
    const use = call.use !== false
    if (typeof listingId !== 'string' || !LISTING_ID.test(listingId)) {
      return { error: 'Not a theme listing id.' }
    }
    try {
      const result = await owner.themes.installMarketplace(listingId, { use })
      if (result.status === 'installed' && use && owner.selectTheme) {
        owner.selectTheme(result.id)
      }
      return { result: { kind: 'installMarketplace', result, chosen: currentChosen() } }
    } catch (error) {
      return { error: (error as Error).message }
    }
  }

  if (call.kind === 'installGithub') {
    const rawFiles = call.files
    const rawGithub = call.github
    const use = call.use !== false
    if (
      !Array.isArray(rawFiles) ||
      rawFiles.length === 0 ||
      rawFiles.length > THEME_PACKAGE_MAX_FILES
    ) {
      return { error: 'Invalid GitHub theme files.' }
    }
    if (!isRecord(rawGithub)) return { error: 'Invalid GitHub theme metadata.' }
    let totalBytes = 0
    const files: { path: string; data: Buffer }[] = []
    for (const item of rawFiles) {
      if (
        !isRecord(item) ||
        typeof item.path !== 'string' ||
        typeof item.dataBase64 !== 'string' ||
        item.path.length === 0 ||
        item.path.length > 512
      ) {
        return { error: 'Invalid GitHub theme file entry.' }
      }
      const estimated = Math.floor((item.dataBase64.length * 3) / 4)
      if (totalBytes + estimated > THEME_PACKAGE_MAX_BYTES + 4) {
        return { error: 'Theme package exceeds the 25 MB limit.' }
      }
      const data = Buffer.from(item.dataBase64, 'base64')
      totalBytes += data.byteLength
      if (totalBytes > THEME_PACKAGE_MAX_BYTES) {
        return { error: 'Theme package exceeds the 25 MB limit.' }
      }
      files.push({ path: item.path, data })
    }
    try {
      const result = await owner.themes.installGithub(
        files,
        rawGithub as unknown as ThemeGithubSource,
        { use },
      )
      if (result.status === 'installed' && use && owner.selectTheme) {
        owner.selectTheme(result.id)
      }
      return { result: { kind: 'installGithub', result, chosen: currentChosen() } }
    } catch (error) {
      return { error: (error as Error).message }
    }
  }

  if (call.kind === 'installLocal') {
    const filePath = call.path
    const use = call.use !== false
    if (
      typeof filePath !== 'string' ||
      filePath.length === 0 ||
      filePath.length > 4096 ||
      filePath.includes('\0') ||
      !isFullPath(filePath)
    ) {
      return { error: 'Not an absolute theme path.' }
    }
    try {
      const result = await owner.themes.installLocalPath(filePath, { use })
      if (result.status === 'installed' && use && owner.selectTheme) {
        owner.selectTheme(result.id)
      }
      return { result: { kind: 'installLocal', result, chosen: currentChosen() } }
    } catch (error) {
      return { error: (error as Error).message }
    }
  }

  if (call.kind === 'path') {
    const id = call.id
    if (typeof id !== 'string' || !THEME_ID.test(id) || id === BUILTIN_THEME_ID) {
      return { result: { kind: 'path', path: null } }
    }
    try {
      await owner.themes.refresh(call.force === true ? { force: true } : undefined)
      return { result: { kind: 'path', path: owner.themes.fileOf(id) } }
    } catch {
      return { result: { kind: 'path', path: null } }
    }
  }

  if (call.kind === 'remove') {
    const id = call.id
    if (typeof id !== 'string' || !THEME_ID.test(id) || id === BUILTIN_THEME_ID) {
      return { error: 'Not a removable theme id.' }
    }
    try {
      await owner.themes.remove(id)
      return { result: { kind: 'remove', removed: true } }
    } catch (error) {
      const message = (error as Error).message
      if (message === 'Not an installed theme') {
        return { result: { kind: 'remove', removed: false } }
      }
      return { error: message }
    }
  }

  return { error: 'Not a theme call.' }
}
