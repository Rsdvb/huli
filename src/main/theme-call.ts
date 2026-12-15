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
import { BUILTIN_THEME_ID, THEME_ID } from '@shared/themes'
import type { SettingsStore } from './settings'
import type { ThemeStore } from './themes'

export interface ThemeOwner {
  themes: Pick<
    ThemeStore,
    | 'refresh'
    | 'state'
    | 'installMarketplace'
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
  /** Optional callback invoked when a Marketplace theme is installed with `use: true` on headless hosts. */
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
      const state = await owner.themes.refresh()
      const chosen = currentChosen()
      const list: HostThemeSummary[] = [
        {
          id: BUILTIN_THEME_ID,
          name: 'Kettu',
          active: chosen === BUILTIN_THEME_ID,
          source: 'builtin',
        },
        ...state.installed.map((item): HostThemeSummary => ({
          id: item.id,
          name: item.theme.name,
          active: chosen === item.id,
          source: item.plugin ? 'plugin' : item.marketplace ? 'marketplace' : 'file',
          ...(item.marketplace?.listingId ? { listingId: item.marketplace.listingId } : {}),
          ...(item.plugin?.id ? { pluginId: item.plugin.id } : {}),
          ...(item.marketplace?.handle ? { handle: item.marketplace.handle } : {}),
          ...(item.marketplace?.official ? { official: true } : {}),
        })),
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
