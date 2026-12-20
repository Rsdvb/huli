// What each agent's new sessions start with, from `agents.options`: the options its last new session
// reported (the host lists them only in answer to a session's start), for New session's controls
// and for the default model the Switch agent page names. Kept current by `agent.options`, which the
// host sends whenever an agent's options change, and by `agent.removed`.

import { useCallback, useEffect, useState } from 'react'
import type { AgentOptions, HostEvent } from '@shared/agent-host'
import type { HostLink } from '@shared/remote/link'
import { call, errorText } from './git'

export interface AgentOptionsView {
  options: AgentOptions[] | null
  error: string | null
  reload(): void
}

interface OptionsCache {
  value: AgentOptions[] | null
  error: string | null
  inFlight: Promise<AgentOptions[]> | null
  changes: Map<string, AgentOptions | null>
  session: number | null
  listeners: Set<() => void>
}

const caches = new WeakMap<HostLink, OptionsCache>()

function publish(cache: OptionsCache): void {
  for (const listener of cache.listeners) listener()
}

function cacheOf(link: HostLink): OptionsCache {
  let cache = caches.get(link)
  if (cache) return cache
  cache = {
    value: null,
    error: null,
    inFlight: null,
    changes: new Map(),
    session: link.state.kind === 'connected' ? link.state.session : null,
    listeners: new Set(),
  }
  const entry = cache
  link.onState((state) => {
    if (state.kind !== 'connected') return
    if (entry.session !== null && entry.session !== state.session) {
      entry.session = state.session
      if (entry.listeners.size > 0 || entry.value !== null) {
        void fetchOptions(link, entry, true).catch(() => {})
      }
      return
    }
    entry.session = state.session
  })
  link.onHostEvent((raw) => {
    const event = raw as HostEvent
    if (event.type === 'agent.options') {
      if (entry.inFlight) entry.changes.set(event.options.agentId, event.options)
      if (entry.value === null) return
      entry.value = [
        ...entry.value.filter((o) => o.agentId !== event.options.agentId),
        event.options,
      ]
      publish(entry)
    } else if (event.type === 'agent.removed') {
      if (entry.inFlight) entry.changes.set(event.agentId, null)
      if (!entry.value?.some((o) => o.agentId === event.agentId)) return
      entry.value = entry.value.filter((o) => o.agentId !== event.agentId)
      publish(entry)
    }
  })
  caches.set(link, entry)
  return entry
}

function fetchOptions(
  link: HostLink,
  cache: OptionsCache,
  force: boolean,
): Promise<AgentOptions[]> {
  if (!force && cache.value !== null) return Promise.resolve(cache.value)
  if (!force && cache.inFlight) return cache.inFlight
  cache.error = null
  // A warmup or reconnect can race agent.options. Only the newest request owns the
  // snapshot, and events received during it take precedence over its older model list.
  const changes = new Map<string, AgentOptions | null>()
  cache.changes = changes
  const request = call(link, 'agents.options', undefined).then(
    (next) => {
      if (cache.inFlight !== request) return next
      cache.inFlight = null
      const agents = new Map<string, AgentOptions>(next.map((o) => [o.agentId, o]))
      for (const [id, options] of changes) {
        if (options) agents.set(id, options)
        else agents.delete(id)
      }
      changes.clear()
      cache.value = [...agents.values()]
      cache.error = null
      publish(cache)
      return next
    },
    (failed: unknown) => {
      if (cache.inFlight !== request) throw failed
      cache.inFlight = null
      changes.clear()
      cache.error = errorText(failed, '没能读取 Agent 的选项。')
      publish(cache)
      throw failed
    },
  )
  cache.inFlight = request
  return request
}

/** Prewarms `agents.options` in the shared per-link cache without blocking UI interaction. */
export function preloadAgentOptions(link: HostLink): void {
  const cache = cacheOf(link)
  if (cache.value !== null || cache.inFlight !== null) return
  void fetchOptions(link, cache, false).catch(() => {})
}

export function useAgentOptions(link: HostLink, enabled: boolean): AgentOptionsView {
  const [state, setState] = useState<{ options: AgentOptions[] | null; error: string | null }>(
    () => {
      const cache = cacheOf(link)
      return { options: cache.value, error: cache.error }
    },
  )

  useEffect(() => {
    const cache = cacheOf(link)
    const sync = () => setState({ options: cache.value, error: cache.error })
    sync()
    cache.listeners.add(sync)
    if (enabled && cache.value === null) {
      void fetchOptions(link, cache, false).catch(() => {})
    }
    return () => {
      cache.listeners.delete(sync)
    }
  }, [link, enabled])

  const reload = useCallback(() => {
    const cache = cacheOf(link)
    void fetchOptions(link, cache, true).catch(() => {})
  }, [link])

  return { options: state.options, error: state.error, reload }
}
