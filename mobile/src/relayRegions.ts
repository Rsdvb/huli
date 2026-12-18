import { ed25519 } from '@noble/curves/ed25519.js'
import {
  decodeRelayBytes,
  MAX_REGIONS,
  RELAY_URL,
  regionsPath,
  trustedRelay,
  type HostRelay,
} from '@shared/remote/relay'
import {
  REGIONS_CHECK_MS,
  REGIONS_RETRY_GAP_MS,
  REGION_KEYS,
  REGION_LIST_CONTEXT,
  parseRegionPayload,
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
  private list: RegionList | null = null
  private checked = 0
  private next = 0
  private loading?: Promise<void>
  private refreshing?: Promise<void>

  constructor(private readonly storage: RegionStorage) {}

  private async accept(raw: unknown, checked: number, save: boolean): Promise<void> {
    const signed = parseSignedRegionList(raw)
    if (!signed) return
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
    this.list = list
    this.checked = checked
    if (save) {
      this.next = checked + REGIONS_CHECK_MS
      await this.storage.write(JSON.stringify({ signed, checked }))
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
      false,
    )
  }

  private async fetchList(): Promise<void> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 5000)
    try {
      const response = await fetch(RELAY_URL + regionsPath(), {
        signal: controller.signal,
        credentials: 'omit',
      })
      if (!response.ok || Number(response.headers.get('content-length')) > MAX_BYTES) return
      const text = await response.text()
      if (text.length <= MAX_BYTES) await this.accept(JSON.parse(text), Date.now(), true)
    } finally {
      clearTimeout(timer)
    }
  }

  current(): ListedRegion[] {
    const age = Date.now() - this.checked
    if (!this.checked || age < 0 || age >= KEEP_MS) return []
    return (
      this.list?.regions.filter(
        (r) => r.state === 'active' && (r.url === RELAY_URL || r.group === 'official'),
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

// The desktop omits pinned IPs from HostRelay.urls. Only the signed list can
// supply them, including their pins. Host-supplied pins are never used here.
export function regionUrls(
  relay: HostRelay,
  regions: readonly ListedRegion[],
  times: ReadonlyMap<string, number>,
): string[] {
  const listed =
    relay.groups && !relay.groups.includes('official')
      ? []
      : regions.filter((r) => r.state === 'active' && r.group === 'official').map((r) => r.url)
  const urls = [...new Set([...relay.urls, ...listed, RELAY_URL])].filter(
    (url) => (url === RELAY_URL || listed.includes(url)) && trustedRelay(url, RELAY_URL, listed),
  )
  // Race unknowns in announcement order. Keep a place for the main site even
  // on large lists, and include signed-only edges before the main fallback.
  const score = (url: string) =>
    (times.get(url) ?? 250) + (regions.find((r) => r.url === url)?.penaltyMs ?? 0)
  const edges = urls
    .filter((url) => url !== RELAY_URL)
    .sort((a, b) => score(a) - score(b))
    .slice(0, MAX_REGIONS - 1)
  return [...edges, RELAY_URL].sort((a, b) => score(a) - score(b))
}
