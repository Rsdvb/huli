import { createServer, request } from 'node:http'
import type { EdgeConfig } from './config'
import type { EdgeSnapshot, RegistryEvent } from './edge-api'
import { EdgeMirror } from './edge-mirror'
import { readBody, sendJson } from './http'
import { Relay } from './relay'
import { regionIdOf } from './server'

// Direct HTTP over the Tailnet, with no proxy, redirect, or credentials in the URL.
function syncRequest(
  config: EdgeConfig,
  stop: AbortSignal,
  event?: RegistryEvent,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const path = event ? '/_edge/registry' : '/_edge/snapshot'
    const req = request(
      config.primary + path,
      {
        agent: false,
        method: event ? 'POST' : 'GET',
        headers: { authorization: `Bearer ${config.secret}`, 'content-type': 'application/json' },
        signal: AbortSignal.any([stop, AbortSignal.timeout(5000)]),
      },
      (response) => {
        if (response.statusCode !== 200) {
          response.destroy()
          reject(new Error('Edge request refused'))
          return
        }
        readBody(response, event ? 1024 : 16 * 1024 * 1024)
          .then((body) => JSON.parse(body.toString('utf8')))
          .then(resolve, (error) => {
            response.destroy()
            reject(error)
          })
      },
    )
    req.on('error', reject)
    req.end(event ? JSON.stringify(event) : undefined)
  })
}

export function makeEdgeServer(config: EdgeConfig, log: (line: string) => void = console.warn) {
  const secure = config.origin.startsWith('https:')
  const stop = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let syncedAt: number | null = null
  let region: string | null = null
  let regions: string | null = null
  let mirror: EdgeMirror | undefined
  let relay: Relay | undefined
  let metadata: Relay | undefined

  async function post(event: RegistryEvent): Promise<boolean> {
    const result = await syncRequest(config, stop.signal, event)
    return (result as { ok: boolean }).ok === true
  }

  function createRelay(registry: EdgeMirror, regionId: string, list: string | null): Relay {
    return new Relay({
      origin: config.origin,
      webOrigins: config.webOrigin ? [config.webOrigin] : [],
      trustProxy: config.trustProxy,
      regions: list,
      regionId,
      registry,
      get tokens() {
        return registry.tokens
      },
      demo: (account) => registry.demo(account),
      log,
    })
  }

  async function poll(): Promise<void> {
    try {
      const revision = mirror?.revision ?? 0
      const snapshot = (await syncRequest(config, stop.signal)) as EdgeSnapshot
      if (stop.signal.aborted) return
      if (mirror) mirror.refresh(snapshot, revision)
      else mirror = new EdgeMirror(snapshot, post, log)
      if (!relay || regions !== snapshot.regions) {
        regions = snapshot.regions
        region = regionIdOf(regions, config.origin)
        // Relay caches the signed list's ETag at construction. A new list only replaces the
        // metadata handler, never the relay holding live sockets, host lists and rate limits.
        if (metadata !== relay) metadata?.close()
        metadata = createRelay(mirror, region, regions)
        relay ??= metadata
      }
      relay.checkGrants()
      syncedAt = Date.now()
    } catch {
      if (!stop.signal.aborted) {
        log(
          syncedAt === null
            ? 'huli-cloud: edge waiting for first valid snapshot'
            : 'huli-cloud: edge sync failed, keeping last snapshot',
        )
      }
    } finally {
      if (!stop.signal.aborted) timer = setTimeout(poll, config.pollMs)
    }
  }

  const server = createServer((req, res) => {
    const path = URL.parse(req.url ?? '/', config.origin)?.pathname
    const ok = syncedAt !== null
    if (req.method === 'GET' && path === '/healthz') {
      return sendJson(res, secure, ok ? 200 : 503, { ok, mode: 'edge', region, syncedAt })
    }
    if (path === '/v1' || path?.startsWith('/v1/')) {
      const handler = path === '/v1' || path === '/v1/regions' ? metadata : relay
      if (!handler) return sendJson(res, secure, 503, { ok: false })
      if (handler.http(req, res, path)) return
    }
    sendJson(res, secure, 404, { error: 'not_found' })
  })
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => {})
    if (req.headers.upgrade?.toLowerCase() !== 'websocket' || !relay?.upgrade(req, socket, head)) {
      socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n')
    }
  })
  server.headersTimeout = 15_000
  server.requestTimeout = 30_000
  function close(): void {
    if (stop.signal.aborted) return
    stop.abort()
    clearTimeout(timer)
    relay?.close()
    if (metadata !== relay) metadata?.close()
  }
  server.once('close', close)
  void poll()
  return { server, close }
}
