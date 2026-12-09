// Huli: the words of the routes' lists and 连接诊断, in a namespace of their own (`remote`). It is
// left out of i18next's typed resources: every typed key widens the union of all `ns:key` forms
// that `Trans` and `TFunction` compare, which this repository's catalogs already hold at the edge
// of TypeScript's instantiation depth. The keys are checked here against the English file instead.

import { useTranslation } from 'react-i18next'
import type en from '@shared/locales/en/remote.json'

type Leaves<T, P extends string = ''> = {
  [K in keyof T & string]: T[K] extends string ? `${P}${K}` : Leaves<T[K], `${P}${K}.`>
}[keyof T & string]

/** A key of the `remote` namespace. */
export type RemoteKey = Leaves<typeof en>

/** Translates a key of the `remote` namespace. */
export type RemoteT = (key: RemoteKey, options?: Record<string, unknown>) => string

/** `t` for the `remote` namespace, re-rendering on a language change as `useTranslation` does. */
export function useRemoteT(): RemoteT {
  const { t } = useTranslation() as unknown as {
    t: (key: string, options: Record<string, unknown>) => string
  }
  return (key, options) => t(key, { ...options, ns: 'remote' })
}
