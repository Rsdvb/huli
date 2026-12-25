import { createContext } from 'react'
import { create } from 'zustand'
import type { IsolationAction } from '@shared/isolation'
import { randomId } from '@shared/random-id'
import { closeSettings, useViewStore } from '@renderer/stores/view'

export type Target = {
  key: string
  id: string
  name: string
  panel: string | null
  canControl: boolean
}
export const BrowserPanelContext = createContext<string | null>(null)
export const useDock = create<{ target: Target | null }>(() => ({ target: null }))

export function forget(key: string) {
  if (useDock.getState().target?.key === key) useDock.setState({ target: null })
}

export async function openInKite(request: IsolationAction, panel: string | null = null) {
  const call = window.kettu.app.isolation
  if (!call) throw Error('unavailable')
  const key = randomId().replaceAll('-', '')
  const result = await call({ ...request, key })
  const space = result.spaces.find((item) => item.id === result.current)
  if (!result.error && space) {
    useDock.setState({
      target: {
        key,
        id: space.id,
        name: space.name,
        panel,
        canControl: !space.shared && !space.id.startsWith('legacy'),
      },
    })
    if (useViewStore.getState().settings.open) closeSettings()
  }
  return result
}
