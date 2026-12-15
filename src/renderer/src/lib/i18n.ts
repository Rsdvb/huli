import i18next, { type Resource, type TOptions } from 'i18next'
import { initReactI18next } from 'react-i18next'
import {
  addLocaleFormats,
  i18nOptions,
  resolveLocale,
  type LanguageSetting,
  type Locale,
} from '@shared/locale'

// Both languages are bundled: together they are small, and loading one on demand would hold the
// first paint. Main, the hosts, the artifact type viewers and the menu bar panel translate their
// own namespaces.
const files = import.meta.glob<Record<string, unknown>>(
  ['@shared/locales/*/*.json', '!@shared/locales/*/{main,host,hosts,island,viewers,tray}.json'],
  { eager: true, import: 'default' },
)

function resources(): Resource {
  const out: Resource = {}
  for (const [path, messages] of Object.entries(files)) {
    const [, locale, ns] = /\/([^/]+)\/([^/]+)\.json$/.exec(path)!
    ;(out[locale!] ??= {})[ns!] = messages
  }
  return out
}

// Tests run without the preload.
export const systemLocale: Locale = globalThis.window?.kettu?.systemLocale ?? 'en'

void i18next.use(initReactI18next).init(i18nOptions(systemLocale, resources(), 'common'))
addLocaleFormats(i18next)

/**
 * `t` outside components, over any namespace (`ns:key`). i18next types it against the union of
 * every key of every catalog, which tsc rebuilds whenever two such functions are compared and
 * which alone pushed `typecheck:web` past its heap; the keys here are checked at run time only, as
 * the components' `useTranslation` keys stay typed.
 */
type AnyNamespaceT = (key: string | readonly string[], options?: TOptions) => string

export const i18n = i18next as Omit<typeof i18next, 't'> & { t: AnyNamespaceT }

/** The language the interface shows now. */
export function currentLocale(): Locale {
  return i18next.language as Locale
}

/** Switches every `useTranslation` component, the Intl formats and `<html lang>`. */
export function applyLanguage(language: LanguageSetting): void {
  const locale = resolveLocale(language, systemLocale)
  // lang also picks the Han glyphs from the font stack.
  if (typeof document !== 'undefined') document.documentElement.lang = locale
  if (i18next.language !== locale) void i18next.changeLanguage(locale)
}
