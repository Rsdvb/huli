import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js'
import type { ComputerUse } from '../computer/service'
import { carriesTool } from '@shared/bot-tools'
import type { MarketServer } from '@shared/marketplace'
import { FIND, GATEWAY_WITH_SERVERS } from '../tool-gateway'
import { asFullAccess } from '../sessions/full-call'
import { isBrowserToolName, type BrowserTools } from './browser-tools'

// The guest can only request named actions. The signed-in adapter supplies
// the destination and the app scope separately, never in guest arguments.
const pages = new Set([
  'browser_navigate',
  'browser_reload',
  'browser_navigate_back',
  'browser_tabs',
  'browser_snapshot',
  'browser_click',
  'browser_type',
  'browser_select_option',
  'browser_press_key',
  'browser_scroll',
  'browser_take_screenshot',
  'browser_wait_for',
  'browser_ask_user',
  'browser_hover',
  'browser_drag',
])
const guest = new Set(['browser_navigate', 'browser_tabs', 'browser_take_screenshot'])
const windows = new Set([
  'computer_list_apps',
  'computer_list_windows',
  'computer_get_window_state',
  'computer_click',
  'computer_type_text',
  'computer_press_key',
  'computer_hotkey',
  'computer_scroll',
  'computer_drag',
  'computer_invoke_menu',
])
/** The adapter's own word, never the guest's, that the owner gave full access to this computer. */
export const isFullCage = (meta: Record<string, unknown> | undefined) => meta?.full === true
/**
 * Puts the MCP servers a Claude on this computer gets in the project behind the gateway of a
 * session with full access, and gives the tools to reach them.
 */
export function cageServerTools(
  grant: { project: string; servers: Set<string>; gated: Set<string> },
  deps: { libraryServers?(): readonly MarketServer[] },
): Tool[] {
  const servers = (deps.libraryServers?.() ?? []).filter((server) =>
    carriesTool('mcp', server, null, 'claude-code', grant.project),
  )
  grant.servers = new Set(servers.map((server) => server.id))
  grant.gated = new Set(grant.servers)
  if (servers.length === 0) return []
  const names = servers.map((server) => server.name).join(', ')
  const description = `${GATEWAY_WITH_SERVERS.description} The MCP servers: ${names}.`
  return [{ ...GATEWAY_WITH_SERVERS, description }, FIND]
}

export type CageComputer = Pick<ComputerUse, 'call' | 'stop'>

export function cageTools(tools: Tool[]): Tool[] {
  return tools
    .filter(({ name }) => pages.has(name) || windows.has(name))
    .map(({ name, description, inputSchema }) => {
      const properties = { ...inputSchema.properties }
      delete properties.host
      delete properties.forward_ports
      return {
        name,
        description,
        inputSchema: { ...inputSchema, properties, additionalProperties: false },
      }
    })
}

/** Any of Kettu's tools, as a local session in Full access has them. */
export async function fullCageCall(
  browser: BrowserTools,
  stop: { browser?: (id: string) => void; computer?: CageComputer | undefined },
  caller: Parameters<BrowserTools['call']>[0],
  name: string,
  input: unknown,
  meta: Record<string, unknown> | undefined,
  signal: AbortSignal | undefined,
  call: () => Promise<CallToolResult>,
): Promise<CallToolResult> {
  const { sessionId } = caller
  const onBrowser = isBrowserToolName(name)
  const clone = meta?.clone
  if (signal?.aborted || typeof clone !== 'string' || !/^[a-f0-9]{10}$/.test(clone))
    return refused()
  const cancel = () => {
    if (onBrowser) stop.browser?.(sessionId)
    else if (name.startsWith('computer_')) void stop.computer?.stop(sessionId)
  }
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    return await asFullAccess(sessionId, () =>
      onBrowser
        ? browser.call(caller, name, input ?? {}, { kind: 'host', clone, full: true })
        : call(),
    )
  } catch (error) {
    // Wrong arguments say what is wrong, so the agent can correct them.
    return { isError: true, content: [{ type: 'text', text: (error as Error).message }] }
  } finally {
    signal?.removeEventListener('abort', cancel)
  }
}

const refused = (): CallToolResult => ({
  isError: true,
  content: [{ type: 'text', text: '该操作未授权或已停止，请检查当前对话的 /access 设置。' }],
})

export async function cageCall(
  tools: Tool[],
  browser: BrowserTools,
  computer: CageComputer | undefined,
  stopBrowser: ((id: string) => void) | undefined,
  caller: Parameters<BrowserTools['call']>[0],
  name: string,
  input: Record<string, unknown> | undefined,
  meta: Record<string, unknown> | undefined,
  signal?: AbortSignal,
): Promise<CallToolResult> {
  const shape = cageTools(tools).find((t) => t.name === name)?.inputSchema
  const args = input ?? {}
  const clone = meta?.clone
  if (
    !shape ||
    signal?.aborted ||
    typeof clone !== 'string' ||
    !/^[a-f0-9]{10}$/.test(clone) ||
    Object.keys(args).some((k) => !Object.hasOwn(shape.properties ?? {}, k))
  )
    return refused()
  const kind = meta?.kind
  if (kind === 'desktop' && windows.has(name) && computer) {
    const apps = meta?.apps
    if (
      typeof apps !== 'string' ||
      !(apps === '*' || /^[a-f0-9]{64}(,[a-f0-9]{64}){0,15}$/.test(apps))
    )
      return refused()
    const stop = () => computer.stop(caller.sessionId)
    signal?.addEventListener('abort', stop, { once: true })
    try {
      return await computer.call(caller.sessionId, name, args, { apps, signal })
    } finally {
      signal?.removeEventListener('abort', stop)
    }
  }
  if (!pages.has(name) || (kind !== 'guest' && kind !== 'host')) return refused()
  if (kind === 'guest' && (!guest.has(name) || (name === 'browser_tabs' && args.action !== 'new')))
    return refused()
  if (name === 'browser_navigate') {
    try {
      if (typeof args.url !== 'string') return refused()
      const url = new URL(args.url)
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
        return refused()
    } catch {
      return refused()
    }
  }
  const stop = () => stopBrowser?.(caller.sessionId)
  signal?.addEventListener('abort', stop, { once: true })
  try {
    return await browser.call(caller, name, args, { kind, clone })
  } finally {
    signal?.removeEventListener('abort', stop)
  }
}
