import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js'
import type { ComputerUse } from '../computer/service'
import type { BrowserTools } from './browser-tools'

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
  const refuse = (): CallToolResult => ({
    isError: true,
    content: [{ type: 'text', text: '该操作未授权或已停止，请检查当前对话的 /access 设置。' }],
  })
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
    return refuse()
  const kind = meta?.kind
  if (kind === 'desktop' && windows.has(name) && computer) {
    const apps = meta?.apps
    if (
      typeof apps !== 'string' ||
      !(apps === '*' || /^[a-f0-9]{64}(,[a-f0-9]{64}){0,15}$/.test(apps))
    )
      return refuse()
    const stop = () => computer.stop(caller.sessionId)
    signal?.addEventListener('abort', stop, { once: true })
    try {
      return await computer.call(caller.sessionId, name, args, { apps, signal })
    } finally {
      signal?.removeEventListener('abort', stop)
    }
  }
  if (!pages.has(name) || (kind !== 'guest' && kind !== 'host')) return refuse()
  if (kind === 'guest' && (!guest.has(name) || (name === 'browser_tabs' && args.action !== 'new')))
    return refuse()
  if (name === 'browser_navigate') {
    try {
      if (typeof args.url !== 'string') return refuse()
      const url = new URL(args.url)
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
        return refuse()
    } catch {
      return refuse()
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
