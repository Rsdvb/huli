import type { BrowserToolName } from '@shared/browser'

const MAX_BROWSER_LIST_TEXT_CHARS = 64 * 1024
const MAX_CONSOLE_ENTRY_CHARS = 2_000

/**
 * Expands a browser tool's summary with essential machine-readable data from `value` so MCP
 * clients that only forward `content` text to the model (ignoring `structuredContent`) still get
 * snapshots, evaluate outputs, console messages, and network requests.
 */
export function formatBrowserResultText(
  tool: BrowserToolName,
  summary: string,
  value: Record<string, unknown>,
): string {
  const snapshot = value.snapshot
  if (typeof snapshot === 'string' && snapshot.length > 0) {
    return summary.includes(snapshot) ? summary : `${summary}\n\n${snapshot}`
  }
  if (tool === 'browser_evaluate' && typeof value.value === 'string') {
    return `${summary}\n\nResult:\n${value.value}`
  }
  if (
    tool === 'browser_console_messages' &&
    Array.isArray(value.messages) &&
    value.messages.length > 0
  ) {
    const lines: string[] = []
    let used = summary.length
    for (let i = 0; i < value.messages.length; i++) {
      const entry = value.messages[i] as Record<string, unknown> | null
      if (!entry || typeof entry !== 'object') continue
      const level = typeof entry.level === 'string' ? entry.level : 'log'
      const rawText = typeof entry.text === 'string' ? entry.text : ''
      const body =
        rawText.length > MAX_CONSOLE_ENTRY_CHARS
          ? `${rawText.slice(0, MAX_CONSOLE_ENTRY_CHARS)}...`
          : rawText
      const url = typeof entry.url === 'string' && entry.url !== '' ? entry.url : ''
      const lineNumber = typeof entry.line === 'number' && entry.line > 0 ? `:${entry.line}` : ''
      const loc = url ? ` (${url}${lineNumber})` : ''
      const formatted = `[${level}] ${body}${loc}`
      if (lines.length > 0 && used + formatted.length + 1 > MAX_BROWSER_LIST_TEXT_CHARS) {
        lines.push(`... and ${value.messages.length - i} more console messages`)
        break
      }
      lines.push(formatted)
      used += formatted.length + 1
    }
    return lines.length > 0 ? `${summary}\n${lines.join('\n')}` : summary
  }
  if (
    tool === 'browser_network_requests' &&
    Array.isArray(value.requests) &&
    value.requests.length > 0
  ) {
    const lines: string[] = []
    let used = summary.length
    for (let i = 0; i < value.requests.length; i++) {
      const entry = value.requests[i] as Record<string, unknown> | null
      if (!entry || typeof entry !== 'object') continue
      const method = typeof entry.method === 'string' ? entry.method : 'GET'
      const status = typeof entry.status === 'number' ? String(entry.status) : 'pending'
      const url = typeof entry.url === 'string' ? entry.url : ''
      const meta = [
        typeof entry.type === 'string' && entry.type !== '' ? entry.type : null,
        typeof entry.size === 'number' ? `${entry.size} B` : null,
      ].filter((part): part is string => part !== null)
      const formatted = `- ${method} ${status} ${url}${meta.length > 0 ? ` (${meta.join(', ')})` : ''}`
      if (lines.length > 0 && used + formatted.length + 1 > MAX_BROWSER_LIST_TEXT_CHARS) {
        lines.push(`... and ${value.requests.length - i} more network requests`)
        break
      }
      lines.push(formatted)
      used += formatted.length + 1
    }
    return lines.length > 0 ? `${summary}\n${lines.join('\n')}` : summary
  }
  return summary
}
