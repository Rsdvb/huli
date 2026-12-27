import { guestID } from './branches.mjs'

// Only numeric metering and bounded model/window identifiers cross the VM boundary.
// Claude's result.usage is per turn. modelUsage and total_cost_usd are running totals.
const count = (value) => Number.isSafeInteger(value) && value >= 0 && value <= 1e12
const modelName = (name) =>
  typeof name === 'string' &&
  !/^(sk-|eyJ|ghp_|github_pat_)/i.test(name) &&
  /^[a-z0-9][a-z0-9_.:/[\]-]{0,119}$/i.test(name)
const fields = ['inputTokens', 'outputTokens', 'cachedReadTokens', 'cachedWriteTokens']

// Same operation as opening the native Cage account panel. It respects
// manual-only mode and the engine's one-minute cooldown and never sends a prompt.
// A shared VM's panel would probe *other* accounts too: use its snapshots only.
function windows(quota, now) {
  const limits = []
  for (const window of ['five_hour', 'seven_day']) {
    const row = quota?.[window]
    if (!row) continue
    const used = row.used_percentage
    const seen = row.observed_at ?? quota.observed_at
    const reset = row.resets_at
    const period = (window === 'five_hour' ? 5 : 168) * 3600
    if (
      !Number.isFinite(used) ||
      used < 0 ||
      used > 100 ||
      !count(seen) ||
      !seen ||
      seen > now + 60 ||
      !count(reset) ||
      (reset && (reset <= seen || reset > seen + period + 300)) ||
      (reset || seen + period) <= now
    )
      continue
    limits.push({
      window,
      label: window === 'five_hour' ? '5 小时' : '每周',
      state: used >= 100 ? 'reached' : 'ok',
      usedPercent: used,
      resetsAt: reset ? reset * 1000 : null,
      observedAt: seen * 1000,
    })
  }
  return limits
}

export async function readPlans(bridge, choices) {
  const { cli, profile } = bridge
  const roster = choices(profile).slice(0, 64)
  const profiles = [...new Set(roster.map((a) => a.profile))]
  const results = new Map()
  const signal = AbortSignal.timeout(15000)
  async function worker() {
    while (profiles.length && !signal.aborted) {
      const config = profiles.shift()
      const rows = roster.filter((a) => a.profile === config)
      const call = (method, input) => bridge.call(cli, config, method, input, signal)
      try {
        const status = await call('status')
        if (
          !status?.ready ||
          status.vm_running !== true ||
          status.account_locked ||
          status.job?.running
        )
          continue
        const gate = status.safety?.gate
        const online =
          status.network_open === true &&
          !status.network_paused &&
          !status.network_error &&
          gate?.mode === 'open' &&
          gate.policy_verified === true &&
          !gate.fault &&
          Date.parse(gate.until) > Date.now()
        let live = online && !rows[0].shared
        let view
        if (live) {
          try {
            view = await call('claude-accounts.change', { action: 'usage_panel' })
          } catch {
            live = false
          }
        }
        if (!live) view = await call('claude-accounts.get')
        for (const wait of [450, 850, 1500, 2500, 3000]) {
          if (!live || !view?.usage_panel_running || signal.aborted) break
          await new Promise((resolve) => setTimeout(resolve, wait))
          try {
            view = await call('claude-accounts.get')
          } catch {
            // Keep already verified readings, but never present them as live.
            live = false
            break
          }
        }
        if (!Array.isArray(view?.accounts)) continue
        for (const a of rows) {
          const matches = view.accounts.filter((row) => row?.id === a.selector)
          const row = matches[0]
          if (
            matches.length !== 1 ||
            row.status !== 'ready' ||
            row.code_unlinked ||
            row.usage_status === 'identity_changed'
          ) {
            // An authoritative sign-out or rebind invalidates even cached windows.
            results.set(a.value, null)
            continue
          }
          const limits = windows(row.quota, Date.now() / 1000)
          const cached =
            !live ||
            view.scheduling?.manual_usage_only ||
            view.usage_panel_running ||
            limits.some((l) => Date.now() - l.observedAt > 120000)
          results.set(a.value, {
            limits,
            ...(limits.length
              ? cached
                ? { notice: 'cached' }
                : {}
              : {
                  notice: view.scheduling?.manual_usage_only || a.shared ? 'manual' : 'unavailable',
                }),
          })
        }
      } catch {
        /* Offline or locked. Do not expose engine output. */
      }
    }
  }
  await Promise.all([worker(), worker()])
  // A change of authorization while the engine was answering invalidates the read.
  const current = choices(profile)
  return roster.flatMap((a) =>
    results.get(a.value) !== null &&
    current.some((b) => b.value === a.value && b.profile === a.profile && b.selector === a.selector)
      ? [
          {
            key: a.value,
            name: a.name,
            ...(results.get(a.value) ?? { limits: [], notice: 'offline' }),
          },
        ]
      : [],
  )
}

function tokens(inputTokens, outputTokens, cachedReadTokens = 0, cachedWriteTokens = 0) {
  if (![inputTokens, outputTokens, cachedReadTokens, cachedWriteTokens].every(count)) return null
  const totalTokens = inputTokens + outputTokens + cachedReadTokens + cachedWriteTokens
  return { inputTokens, outputTokens, cachedReadTokens, cachedWriteTokens, totalTokens }
}

function own(u) {
  return (
    u &&
    tokens(
      u.input_tokens,
      u.output_tokens,
      u.cache_read_input_tokens,
      u.cache_creation_input_tokens,
    )
  )
}

function snapshot(raw) {
  const out = new Map()
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [name, value] of Object.entries(raw).slice(0, 64)) {
      if (!modelName(name) || !value) continue
      const reading = tokens(
        value.inputTokens,
        value.outputTokens,
        value.cacheReadInputTokens,
        value.cacheCreationInputTokens,
      )
      if (reading) out.set(name, reading)
    }
  }
  return out
}

function modelsSince(now, last, usage, selected) {
  const fallback = () => (usage && selected ? [[selected, usage]] : [])
  if (!last || !now.size) return fallback()
  for (const [name, reading] of last) {
    const next = now.get(name)
    if (!next || fields.some((key) => next[key] < reading[key])) return fallback()
  }
  const rows = []
  let sum = 0
  for (const [name, reading] of now) {
    const before = last.get(name)
    const delta = tokens(...fields.map((key) => reading[key] - (before?.[key] ?? 0)))
    if (!delta?.totalTokens) continue
    rows.push([name, delta])
    sum += delta.totalTokens
  }
  return sum < (usage?.totalTokens ?? 0) ? fallback() : rows
}

function windowReading(info) {
  if (!info || !['allowed', 'allowed_warning', 'rejected'].includes(info.status)) return null
  const value = { status: info.status }
  if (Number.isFinite(info.utilization) && info.utilization >= 0)
    value.utilization = info.utilization
  if (Number.isFinite(info.resetsAt) && info.resetsAt > 0 && info.resetsAt < 1e14)
    value.resetsAt = info.resetsAt
  return value
}

function quota(info) {
  const event = windowReading(info)
  if (!event) return null
  const valid = (name) =>
    typeof name === 'string' &&
    /^(five_hour|seven_day|one_day|overage|monthly|daily|weekly)(_[a-z0-9]{1,16})?$/i.test(name)
  if (valid(info.rateLimitType)) event.rateLimitType = info.rateLimitType
  const windows = {}
  if (info.unifiedWindows && typeof info.unifiedWindows === 'object') {
    for (const [name, data] of Object.entries(info.unifiedWindows).slice(0, 16)) {
      if (
        !data ||
        typeof data !== 'object' ||
        (data.status == null && !Number.isFinite(data.utilization))
      )
        continue
      const reading = windowReading({ ...data, status: data.status ?? info.status })
      if (valid(name) && reading) windows[name] = reading
    }
  }
  if (Object.keys(windows).length) event.unifiedWindows = windows
  return event.rateLimitType || event.unifiedWindows ? event : null
}

export function turnMeter(session, publish, displayName = '') {
  // A public picker id and label, supplied by the host, never guest authentication data.
  const label = displayName
    .replace(/\p{Cc}/gu, ' ')
    .trim()
    .slice(0, 100)
  const account =
    label && /^cage-[a-f0-9]{24}$/.test(session.choice)
      ? { 'kite/account': { key: session.choice, name: label } }
      : {}
  let previousQuota
  let segments
  function addSegment(result) {
    const part = own(result.usage)
    if (part) segments = segments ? tokens(...fields.map((key) => segments[key] + part[key])) : part
    return segments
  }
  let selected, lastMessage, lastReading
  const update = (data) => publish({ sessionUpdate: 'usage_update', ...data })
  return {
    observe(msg) {
      if (msg.parent_tool_use_id || (msg.session_id && msg.session_id !== guestID(session))) return
      if (msg.type === 'rate_limit_event') {
        const event = quota(msg.rate_limit_info)
        if (!event) return
        const reading = JSON.stringify(event)
        if (reading === previousQuota) return
        previousQuota = reading
        update({ _meta: { 'kite/limits': event, ...account } })
        return
      }
      const m =
        msg.type === 'assistant'
          ? msg.message
          : msg.type === 'stream_event' && msg.event?.type === 'message_start'
            ? msg.event.message
            : null
      if (!m) return
      if (modelName(m.model)) selected = m.model
      const reading = own(m.usage)
      if (!reading || reading.totalTokens === reading.outputTokens) return
      if (
        lastMessage === m.id &&
        lastReading &&
        fields.every((key) => reading[key] === lastReading[key])
      )
        return
      lastMessage = m.id
      lastReading = reading
      update({
        used: reading.totalTokens - reading.outputTokens,
        _meta: { 'kite/request': reading },
      })
    },
    segment: addSegment,
    finish(result) {
      const usage = addSegment(result)
      const now = snapshot(result.modelUsage)
      if (!selected && now.size === 1) selected = now.keys().next().value
      const last = session.metering ? snapshot(session.metering) : session.used ? null : new Map()
      const rows = modelsSince(now, last, usage, selected)
      // Keep the inherited baseline across process recycling and restarts, never the raw result.
      session.metering = !now.size
        ? undefined
        : Object.fromEntries(
            [...now].map(([model, t]) => [
              model,
              {
                inputTokens: t.inputTokens,
                outputTokens: t.outputTokens,
                cacheReadInputTokens: t.cachedReadTokens,
                cacheCreationInputTokens: t.cachedWriteTokens,
              },
            ]),
          )
      const size = selected && now.has(selected) ? result.modelUsage[selected].contextWindow : null
      const amount = result.total_cost_usd
      const data = {}
      if (count(size) && size > 0) data.size = size
      if (Number.isFinite(amount) && amount >= 0) data.cost = { amount, currency: 'USD' }
      if (Object.keys(data).length) update(data)
      const response = { stopReason: 'end_turn' }
      if (usage) response.usage = usage
      if (rows.length)
        response._meta = {
          quota: {
            model_usage: rows.map(([model, t]) => ({
              model,
              token_count: {
                inputTokens: t.inputTokens,
                outputTokens: t.outputTokens,
                cachedInputTokens: t.cachedReadTokens,
                cachedWriteTokens: t.cachedWriteTokens,
                totalTokens: t.totalTokens,
              },
            })),
          },
        }
      return response
    },
  }
}
