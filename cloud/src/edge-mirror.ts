import { HOST_CLIENTS } from '@shared/huli-cloud'
import { parseSignedRegionList } from '@shared/remote/relay-regions'
import type { EdgeSnapshot, RegistryEvent } from './edge-api'
import type { RelayRegistry } from './relay'
import { RelayTokens } from './relay-tokens'
import { sha256Hex } from './secrets'
import type { ComputerProfile } from './store'

type Computer = EdgeSnapshot['computers'][number]

function strings(values: unknown): values is string[] {
  return Array.isArray(values) && values.every((item) => typeof item === 'string')
}

/** Reject a partial answer before replacing any of the previous grants. */
function index(snapshot: EdgeSnapshot) {
  const {
    relayTokenKey,
    accounts,
    families,
    accessTokens,
    computers,
    shares,
    demoAccounts,
    regions,
  } = snapshot
  if (
    typeof relayTokenKey !== 'string' ||
    !/^[\w-]{43}$/.test(relayTokenKey) ||
    !accounts.every((a) => strings([a.id, a.username]) && typeof a.disabled === 'boolean') ||
    !families.every((f) => strings([f.id, f.account, f.clientId])) ||
    !accessTokens.every((t) => strings([t.hash, t.family]) && Number.isSafeInteger(t.expiresAt)) ||
    !computers.every((c) => strings([c.id, c.account, c.family, c.signKey])) ||
    !shares ||
    typeof shares !== 'object' ||
    Array.isArray(shares) ||
    !Object.values(shares).every(strings) ||
    !strings(demoAccounts) ||
    (regions !== null &&
      (typeof regions !== 'string' || !parseSignedRegionList(JSON.parse(regions))))
  ) {
    throw new Error('Invalid edge snapshot')
  }

  return {
    key: Buffer.from(relayTokenKey, 'base64url'),
    accounts: new Map(accounts.filter((a) => !a.disabled).map((a) => [a.id, a.username])),
    families: new Map(families.map((f) => [f.id, f])),
    access: new Map(accessTokens.map((t) => [t.hash, t])),
    computers: new Map(computers.map((c) => [c.id, c])),
    shares: new Map(Object.entries(shares)),
    demo: new Set(demoAccounts),
  }
}

interface Registration {
  computer: Computer
  confirmed: number
  retry: boolean
  profile?: ComputerProfile | null
  left?: boolean
}

/** All calls from Relay are synchronous. Only the reporting queue talks to the primary. */
export class EdgeMirror implements RelayRegistry {
  private view: ReturnType<typeof index>
  tokens: RelayTokens
  private readonly hosts = new Map<string, Registration>()
  private readonly sending = new Set<string>()
  private confirmations = 0

  constructor(
    snapshot: EdgeSnapshot,
    private readonly post: (event: RegistryEvent) => Promise<boolean>,
    private readonly log: (line: string) => void,
  ) {
    this.view = index(snapshot)
    this.tokens = new RelayTokens(this, this.view.key)
  }

  /** A snapshot requested before a registration completed may still lack that computer. */
  get revision(): number {
    return this.confirmations
  }

  refresh(snapshot: EdgeSnapshot, revision: number): void {
    this.view = index(snapshot)
    this.tokens = new RelayTokens(this, this.view.key)
    for (const [id, host] of this.hosts) {
      const { computer } = host
      const family = this.family(computer.family)
      if (family?.account !== computer.account || !HOST_CLIENTS.includes(family.clientId)) {
        this.hosts.delete(id)
        continue
      }
      if (!host.confirmed || host.confirmed > revision) this.record(computer)
      if (host.retry) {
        host.retry = false
        void this.flush(host)
      }
    }
  }

  family(id: string) {
    const family = this.view.families.get(id)
    return family && this.view.accounts.has(family.account) ? family : null
  }

  accessEntry(token: string) {
    const entry = this.view.access.get(sha256Hex(token))
    if (!entry || entry.expiresAt <= Date.now()) return null
    const family = this.family(entry.family)
    return family && { family, expiresAt: entry.expiresAt }
  }

  owner(id: string) {
    const computer = this.view.computers.get(id)
    return computer && this.family(computer.family)?.account === computer.account ? computer : null
  }

  shared(id: string, account: string): boolean {
    const owner = this.owner(id)
    const local = this.hosts.get(id)?.computer
    return (
      !!owner &&
      owner.account === local?.account &&
      owner.family === local.family &&
      this.view.accounts.has(account) &&
      this.view.shares.get(id)?.includes(account) === true
    )
  }

  accountName(account: string): string | null {
    return this.view.accounts.get(account) ?? null
  }

  demo(account: string): boolean {
    return this.view.demo.has(this.accountName(account) ?? '')
  }

  private record(computer: Computer): void {
    const { id, account } = computer
    if (this.view.computers.get(id)?.account !== account) this.view.shares.delete(id)
    this.view.computers.set(id, computer)
  }

  register(id: string, family: string, signKey: string): boolean {
    const owner = this.family(family)
    if (!owner || !HOST_CLIENTS.includes(owner.clientId)) return false
    const computer = { id, family, signKey, account: owner.account }
    this.record(computer)
    const host = { computer, confirmed: 0, retry: false }
    this.hosts.set(id, host)
    void this.flush(host)
    return true
  }

  profile(id: string, profile: ComputerProfile | null): void {
    const host = this.hosts.get(id)
    if (!host) return
    host.profile = profile
    void this.flush(host)
  }

  seen(id: string, left: boolean): void {
    const host = this.hosts.get(id)
    if (!host) return
    host.left = left
    if (left && host.retry) this.hosts.delete(id)
    else void this.flush(host)
  }

  // Coalesce pings and profile changes behind a single in-flight write per host. Registration
  // always goes first. A failed write waits for a successful poll before retrying.
  private async flush(host: Registration): Promise<void> {
    const { id, family, signKey } = host.computer
    if (this.sending.has(id) || host.retry) return
    this.sending.add(id)
    try {
      while (this.hosts.get(id) === host) {
        let event: RegistryEvent
        if (!host.confirmed) {
          event = { action: 'register', id, family, signKey }
        } else if (host.profile !== undefined) {
          event = { action: 'profile', id, family, profile: host.profile }
        } else if (host.left !== undefined) {
          event = { action: 'seen', id, family, left: host.left }
        } else break
        if (!(await this.post(event))) {
          if (this.hosts.get(id) === host) this.hosts.delete(id)
          this.log('huli-cloud: edge registry event refused')
          break
        }
        if (event.action === 'register') host.confirmed = ++this.confirmations
        if (event.action === 'profile' && event.profile === host.profile) delete host.profile
        if (event.action === 'seen' && event.left === host.left) {
          if (event.left && this.hosts.get(id) === host) this.hosts.delete(id)
          delete host.left
        }
      }
    } catch {
      this.log('huli-cloud: edge registry unavailable')
      if (host.left && this.hosts.get(id) === host) this.hosts.delete(id)
      host.retry = true
    } finally {
      this.sending.delete(id)
      const replacement = this.hosts.get(id)
      if (replacement && replacement !== host) void this.flush(replacement)
    }
  }
}
