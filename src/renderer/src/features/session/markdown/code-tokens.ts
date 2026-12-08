// Shiki's tokens for both code themes from one pass, shared by the page and the highlighting
// worker (code-worker.ts).

import type {
  CodeToTokensOptions,
  GrammarState,
  ThemedToken,
  ThemeRegistrationResolved,
  TokensResult,
} from 'shiki'
import type { HighlightResult } from '@streamdown/code'

/** What tokenizing asks of a highlighter: the page's full one or the worker's core one. */
export interface Tokenizer {
  codeToTokens(code: string, options: CodeToTokensOptions<string, string>): TokensResult
  getTheme(name: string): ThemeRegistrationResolved
}

// 与 @shikijs/vscode-textmate FontStyle 位掩码保持一致。
const FONT_ITALIC = 1
const FONT_BOLD = 2
const FONT_UNDERLINE = 4
const FONT_STRIKETHROUGH = 8

// 按 (highlighter, light, dark) 缓存同构主题判定：等价时存 darkThemeName，不等价时存 null。
let equivalentThemesCache = new WeakMap<Tokenizer, Map<string, string | null>>()

function sameStringRecord(
  a: Record<string, string> | undefined,
  b: Record<string, string> | undefined,
): boolean {
  if (a === b) return true
  const keysA = a ? Object.keys(a) : []
  const keysB = b ? Object.keys(b) : []
  if (keysA.length !== keysB.length) return false
  for (const key of keysA) {
    if (!b || !Object.prototype.hasOwnProperty.call(b, key) || a![key] !== b[key]) return false
  }
  return true
}

function sameScope(a: string | string[] | undefined, b: string | string[] | undefined): boolean {
  if (a === b) return true
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}

function sameThemeSettings(
  a: ThemeRegistrationResolved['settings'],
  b: ThemeRegistrationResolved['settings'],
): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const ruleA = a[i]!
    const ruleB = b[i]!
    if (!sameScope(ruleA.scope, ruleB.scope)) return false
    const styleA = ruleA.settings
    const styleB = ruleB.settings
    if (styleA === styleB) continue
    if (!styleA || !styleB) return false
    if (
      styleA.foreground !== styleB.foreground ||
      styleA.background !== styleB.background ||
      styleA.fontStyle !== styleB.fontStyle
    ) {
      return false
    }
  }
  return true
}

function sameAnsiColors(
  a: Record<string, string> | undefined,
  b: Record<string, string> | undefined,
): boolean {
  if (a === b) return true
  if (a) {
    for (const key of Object.keys(a)) {
      if (key.startsWith('terminal.ansi') && b?.[key] !== a[key]) return false
    }
  }
  if (b) {
    for (const key of Object.keys(b)) {
      if (key.startsWith('terminal.ansi') && a?.[key] !== b[key]) return false
    }
  }
  return true
}

function getEquivalentDarkThemeName(
  highlighter: Tokenizer,
  light: string,
  dark: string,
): string | null {
  if (!light || !dark) return null
  if (light === dark) return light
  if (light === 'none' || dark === 'none') return null

  let cache = equivalentThemesCache.get(highlighter)
  if (!cache) {
    cache = new Map()
    equivalentThemesCache.set(highlighter, cache)
  }
  const key = `${light}\0${dark}`
  const cached = cache.get(key)
  if (cached !== undefined) return cached

  const lightTheme = highlighter.getTheme(light)
  const darkTheme = highlighter.getTheme(dark)
  const equivalent =
    lightTheme === darkTheme ||
    (lightTheme.fg === darkTheme.fg &&
      lightTheme.bg === darkTheme.bg &&
      sameStringRecord(lightTheme.colorReplacements, darkTheme.colorReplacements) &&
      sameThemeSettings(lightTheme.settings, darkTheme.settings) &&
      sameAnsiColors(lightTheme.colors, darkTheme.colors))
  const result = equivalent ? darkTheme.name : null
  cache.set(key, result)
  return result
}

function toDualToken(token: ThemedToken): ThemedToken {
  const htmlStyle: Record<string, string> = {}
  const { color, bgColor, fontStyle } = token
  const italic = fontStyle ? (fontStyle & FONT_ITALIC) !== 0 : false
  const bold = fontStyle ? (fontStyle & FONT_BOLD) !== 0 : false
  const underline = fontStyle ? (fontStyle & FONT_UNDERLINE) !== 0 : false
  const strike = fontStyle ? (fontStyle & FONT_STRIKETHROUGH) !== 0 : false
  const decoration =
    underline && strike
      ? 'underline line-through'
      : underline
        ? 'underline'
        : strike
          ? 'line-through'
          : undefined

  // 对齐 Shiki 4.5 flatTokenVariants 默认输出（defaultColor='light'，cssVariablePrefix='--shiki-'）。
  if (color) htmlStyle.color = color
  if (bgColor) htmlStyle['background-color'] = bgColor
  if (italic) htmlStyle['--shiki-light-font-style'] = 'italic'
  if (bold) htmlStyle['--shiki-light-font-weight'] = 'bold'
  if (decoration) htmlStyle['--shiki-light-text-decoration'] = decoration

  if (color) htmlStyle['--shiki-dark'] = color
  if (bgColor) htmlStyle['--shiki-dark-bg'] = bgColor
  if (italic) htmlStyle['--shiki-dark-font-style'] = 'italic'
  if (bold) htmlStyle['--shiki-dark-font-weight'] = 'bold'
  if (decoration) htmlStyle['--shiki-dark-text-decoration'] = decoration

  return {
    content: token.content,
    explanation: token.explanation,
    offset: token.offset,
    htmlStyle,
  }
}

function mirrorGrammarState(
  grammarState: GrammarState | undefined,
  lightName: string,
  darkName: string,
): GrammarState | undefined {
  if (!grammarState || lightName === darkName) return grammarState
  const internal = grammarState as GrammarState & { _stacks?: Record<string, unknown> }
  if (internal._stacks && !(darkName in internal._stacks)) {
    internal._stacks[darkName] = grammarState.getInternalStack(lightName)
  }
  return grammarState
}

export function tokenize(
  highlighter: Tokenizer,
  code: string,
  lang: string,
  light: string,
  dark: string,
  grammarState?: GrammarState,
): HighlightResult {
  const equivalentDarkName = getEquivalentDarkThemeName(highlighter, light, dark)
  if (equivalentDarkName === null) {
    return highlighter.codeToTokens(code, { lang, themes: { light, dark }, grammarState })
  }
  // 同构双主题仅对 light 执行单遍分词，再映射为与原生双主题逐字段等价的结果。
  const single = highlighter.codeToTokens(code, { lang, theme: light, grammarState })
  const fgVal = single.fg || 'inherit'
  const bgVal = single.bg || 'inherit'
  const lightThemeName = single.themeName ?? light
  const darkThemeName = light === dark ? lightThemeName : equivalentDarkName
  return {
    tokens: single.tokens.map((line) => line.map(toDualToken)),
    fg: `${fgVal};--shiki-dark:${fgVal}`,
    bg: `${bgVal};--shiki-dark-bg:${bgVal}`,
    themeName: `shiki-themes ${lightThemeName} ${darkThemeName}`,
    rootStyle: undefined,
    grammarState: mirrorGrammarState(single.grammarState, lightThemeName, darkThemeName),
  }
}

/** Forgets which theme pairs tokenize the same, for tests. */
export function resetEquivalentThemes(): void {
  equivalentThemesCache = new WeakMap()
}
