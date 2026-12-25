import type { IsolationBounds } from '@shared/isolation'
import { isProfileId } from './profile'

export function viewKey(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-f0-9]{32}$/.test(value)) throw Error('invalid')
  return value
}
export function dockRequest(value: unknown) {
  if (!value || typeof value !== 'object') return
  const { action, id, key, rect } = value as Record<string, unknown>
  if (action !== 'layout' && action !== 'closeView') return
  if (!isProfileId(id)) throw Error('invalid')
  const token = viewKey(key)
  if (action === 'closeView' || rect === null) return { action, id, key: token, rect: null }
  if (!rect || typeof rect !== 'object' || Array.isArray(rect)) throw Error('invalid')
  const { x, y, width, height } = rect as IsolationBounds
  if (![x, y, width, height].every((n) => Number.isFinite(n) && n >= 0 && n <= 32768))
    throw Error('invalid')
  return { action, id, key: token, rect: { x, y, width, height } }
}

export function fitDock(rect: IsolationBounds | null, w: number, h: number, zoom: number) {
  if (!rect || !Number.isFinite(zoom) || zoom <= 0) return null
  const x = Math.ceil(rect.x * zoom)
  const y = Math.ceil(rect.y * zoom)
  const width = Math.min(w - x, Math.floor((rect.x + rect.width) * zoom) - x)
  const height = Math.min(h - y, Math.floor((rect.y + rect.height) * zoom) - y)
  if (y < 28 || x < 0 || width < 120 || height < 96) return null
  return { x, y, width, height }
}
