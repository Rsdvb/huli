import { ed25519 } from '@noble/curves/ed25519.js'
import {
  decodeRelayBytes,
  MAX_REGIONS,
  RELAY_URL,
  regionsPath,
  relayIpAlias,
  trustedRelay,
  type HostRelay,
} from '@shared/remote/relay'
import {
  REGIONS_CHECK_MS,
  REGIONS_RETRY_GAP_MS,
  REGION_KEYS,
  REGION_LIST_CONTEXT,
  parseRegionPayload,
  parseRelayRegions,
  parseSignedRegionList,
  type ListedRegion,
  type RegionList,
} from '@shared/remote/relay-regions'

// The list has no expiry field. Age the last successful check, not issuedAt (the
// publisher may leave the same signed payload in service for months).
const KEEP_MS = 24 * 60 * 60_000
const MAX_BYTES = 128 * 1024
const COLD_WAIT_MS = 650

export interface RegionStorage {
  read(): Promise<string>
  write(text: string): Promise<void>
}

export class RelayRegions {
  private readonly listeners = new Set<() => void>()
  private list: RegionList | null = null
  private checked = 0
  private next = 0
  private loading?: Promise<void>
  private refreshing?: Promise<void>
  private writing: Promise<void> = Promise.resolve()
  private signature?: string

  constructor(private readonly storage: RegionStorage) {}

  private async accept(
    raw: unknown,
    checked: number,
    source: 'disk' | 'web' | 'host',
  ): Promise<void> {
    const signed = parseSignedRegionList(raw)
    if (!signed || (source === 'host' && this.signature === signed.signature)) return
    // Same envelope and domain separator as verifyRegionList. Hermes has no
    // crypto.subtle; use the strict Ed25519 verifier already shipped for Noise.
    if (!Object.hasOwn(REGION_KEYS, signed.key)) return
    const key = decodeRelayBytes(REGION_KEYS[signed.key]!)
    const signature = decodeRelayBytes(signed.signature)
    if (!key || signature?.length !== 64) return
    const message = new TextEncoder().encode(REGION_LIST_CONTEXT + signed.payload)
    if (!ed25519.verify(signature, message, key, { zip215: false })) return
    const bytes = decodeRelayBytes(signed.payload)
    if (!bytes) return
    const list = parseRegionPayload(
      JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),
      RELAY_URL,
    )
    if (!list || (this.list && list.serial < this.list.serial)) return
    // A forwarded snapshot must never refresh a stale serial indefinitely.
    if (source === 'host' && this.list && list.serial <= this.list.serial) return
    this.signature = signed.signature
    this.list = list
    this.checked = checked
    for (const listener of this.listeners) listener()
    if (source !== 'disk') {
      if (source === 'web') this.next = checked + REGIONS_CHECK_MS
      // A slow disk write from the website cannot overwrite a newer host snapshot.
      this.writing = this.writing
        .then(async () => {
          if (this.list === list) await this.storage.write(JSON.stringify({ signed, checked }))
        })
        .catch(() => {})
      await this.writing
    }
  }

  private async restore(): Promise<void> {
    const text = await this.storage.read()
    if (!text || text.length > MAX_BYTES) return
    const { signed, checked } = JSON.parse(text)
    // Keep even an expired list's verified serial as a rollback floor.
    await this.accept(
      signed,
      Number.isSafeInteger(checked) && checked <= Date.now() ? checked : 0,
      'disk',
    )
  }

  /** Only the signed envelope can contribute origins. Disregard host-supplied URLs and pins. */
  async forwarded(value: unknown): Promise<void> {
    const snapshot = parseRelayRegions(value)
    if (!snapshot) return
    this.loading ??= this.restore().catch(() => {})
    await this.loading
    await this.accept(snapshot.list, Date.now(), 'host').catch(() => {})
  }

  private async fetchList(): Promise<void> {
    const alias = relayIpAlias(RELAY_URL)
    try {
      await this.fetchAt(RELAY_URL, alias ? 3000 : 5000)
    } catch {
      if (alias) await this.fetchAt(alias, 2000)
    }
  }

  private async fetchAt(origin: string, timeout: number): Promise<void> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeout)
    try {
      const response = await fetch(origin + regionsPath(), {
        signal: controller.signal,
        credentials: 'omit',
      })
      if (!response.ok) throw new Error('Relay catalog unavailable')
      if (Number(response.headers.get('content-length')) > MAX_BYTES) return
      const text = await response.text()
      if (text.length <= MAX_BYTES) await this.accept(JSON.parse(text), Date.now(), 'web')
    } finally {
      clearTimeout(timer)
    }
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  current(): ListedRegion[] {
    const age = Date.now() - this.checked
    if (!this.checked || age < 0 || age >= KEEP_MS) return []
    return (
      this.list?.regions.filter(
        (r) => r.state === 'active' && (r.url === RELAY_URL || mobileRegion(r)),
      ) ?? []
    )
  }

  async refresh(): Promise<void> {
    this.loading ??= this.restore().catch(() => {})
    await this.loading
    if (this.refreshing) return this.refreshing
    if (Date.now() < this.next) return
    this.next = Date.now() + REGIONS_RETRY_GAP_MS
    this.refreshing = this.fetchList()
      .catch(() => {})
      .finally(() => {
        this.refreshing = undefined
      })
    return this.refreshing
  }

  /** Never make a signed-in phone wait for the main site before using a good cache. */
  async ready(): Promise<ListedRegion[]> {
    const refresh = this.refresh()
    if (!this.current().length) {
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        await Promise.race([
          this.loading?.then(() => (this.current().length ? undefined : refresh)),
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, COLD_WAIT_MS)
          }),
        ])
      } finally {
        clearTimeout(timer)
      }
    }
    return this.current()
  }
}

// A Kite-operated edge follows the host's community switch. Third-party
// community relays never receive a mobile cloud token.
function mobileRegion(region: ListedRegion): boolean {
  return (
    region.group === 'official' ||
    (region.group === 'community' && region.operator === 'kite' && !!region.pin)
  )
}

export function officialRegions(
  regions: readonly ListedRegion[],
  relay?: HostRelay,
): ListedRegion[] {
  return regions.filter(
    (r) =>
      r.state === 'active' &&
      mobileRegion(r) &&
      (!relay?.groups || relay.groups.includes(r.url === RELAY_URL ? 'community' : r.group!)),
  )
}

// The desktop omits pinned IPs from HostRelay.urls. Only the signed list can
// supply them, including their pins. Host-supplied pins are never used here.
export function regionUrls(
  relay: HostRelay,
  regions: readonly ListedRegion[],
  times: ReadonlyMap<string, number>,
  preferred?: string | null,
): string[] {
  const active = officialRegions(regions, relay)
  const first = active.find((r) => r.id === preferred)?.url
  const listed = active.map((r) => r.url)
  const urls = [...new Set([...relay.urls, ...listed, RELAY_URL])].filter(
    (url) => (url === RELAY_URL || listed.includes(url)) && trustedRelay(url, RELAY_URL, listed),
  )
  // Race unknowns in announcement order. Keep a place for the main site even
  // on large lists, and include signed-only edges before the main fallback.
  const score = (url: string) =>
    (times.get(url) ?? 250) + (regions.find((r) => r.url === url)?.penaltyMs ?? 0)
  const compare = (a: string, b: string) =>
    Number(b === first) - Number(a === first) || score(a) - score(b)
  const edges = urls
    .filter((url) => url !== RELAY_URL)
    .sort(compare)
    .slice(0, MAX_REGIONS - 1)
  return [...edges, RELAY_URL].sort(compare)
}
