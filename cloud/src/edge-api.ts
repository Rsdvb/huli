// The primary's private listener. It shares no routing or proxy handling with the public server.
import { createServer, type Server } from 'node:http'
import { HOST_CLIENTS } from '@shared/huli-cloud'
import {
  decodeRelayBytes,
  isRelayHostId,
  parseHostToRelay,
  relayHostId,
} from '@shared/remote/relay'
import { bearer, readBody, sendJson, TooBig } from './http'
import { sameText, sha256Hex } from './secrets'
import type { ComputerProfile, Store } from './store'

export type EdgeSnapshot = ReturnType<Store['relaySnapshot']> & {
  relayTokenKey: string
  demoAccounts: string[]
  regions: string | null
}

export type RegistryEvent = { id: string; family: string } & (
  | { action: 'register'; signKey: string }
  | { action: 'profile'; profile: ComputerProfile | null }
  | { action: 'seen'; left: boolean }
)

async function applyEvent(store: Store, event: RegistryEvent): Promise<boolean> {
  if (!event || !isRelayHostId(event.id) || typeof event.family !== 'string') return false
  const { id, family } = event
  if (event.action === 'register') {
    const key = typeof event.signKey === 'string' && decodeRelayBytes(event.signKey)
    if (!key || key.length !== 32 || (await relayHostId(key)) !== id) return false
    const owner = store.family(family)
    if (!owner || !HOST_CLIENTS.includes(owner.clientId)) return false
    return store.registerComputer(id, family, event.signKey) !== null
  }
  // An old edge's delayed profile or disconnect must not update a new registration.
  if (store.computer(id)?.family !== family) return false
  if (event.action === 'seen' && typeof event.left === 'boolean') {
    store.computerSeen(id, event.left)
    return true
  }
  if (event.action === 'profile') {
    const message = parseHostToRelay(JSON.stringify({ type: 'profile', profile: event.profile }))
    if (message?.type !== 'profile') return false
    const p = message.profile
    store.setComputerProfile(id, p && { ...p, pairable: p.pairable !== false })
    return true
  }
  return false
}

export function makeEdgeApi(
  store: Store,
  secret: string,
  relayTokenKey: Buffer,
  demoAccounts: string[],
  regions: string | null,
): Server {
  const expected = sha256Hex(secret)
  const server = createServer(async (request, response) => {
    const token = bearer(request)
    if (!token || !sameText(sha256Hex(token), expected)) {
      return sendJson(response, false, 401, { ok: false })
    }
    try {
      if (request.method === 'GET' && request.url === '/_edge/snapshot') {
        const snapshot: EdgeSnapshot = {
          relayTokenKey: relayTokenKey.toString('base64url'),
          ...store.relaySnapshot(),
          demoAccounts,
          regions,
        }
        return sendJson(response, false, 200, snapshot)
      }
      if (request.method === 'POST' && request.url === '/_edge/registry') {
        const body = await readBody(request, 4096)
        const ok = await applyEvent(store, JSON.parse(body.toString('utf8')))
        return sendJson(response, false, 200, { ok })
      }
      sendJson(response, false, 404, { ok: false })
    } catch (error) {
      const status = error instanceof TooBig ? 413 : error instanceof SyntaxError ? 400 : 500
      sendJson(response, false, status, { ok: false })
    }
  })
  server.headersTimeout = 10_000
  server.requestTimeout = 15_000
  return server
}
