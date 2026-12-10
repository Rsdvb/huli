// Huli: Kite's own checks of the browser tools' arguments, kept when Kettu trimmed
// browser-tools.test.ts: an upload names only absolute paths the user is asked about, and the
// network tools take only what they read, each refused before main sees it.

import { describe, expect, it, vi } from 'vitest'
import type { BrowserCallRequest } from '@shared/browser'
import { BROWSER_TOOLS, BrowserTools } from './browser-tools'

function tools() {
  const call = vi.fn(async (request: BrowserCallRequest) => ({
    result: { text: 'ok', value: { args: request.args } },
  }))
  const service = new BrowserTools({
    call,
    pageOf: (sessionId) => sessionId,
    projectOf: () => '/project',
  })
  return { service, call }
}

const caller = { sessionId: 's1', project: '/project' }

describe('browser_upload_file arguments', () => {
  const file = process.platform === 'win32' ? 'C:\\Users\\me\\report.har' : '/home/me/report.har'

  it('tells the agent the user is asked each time', () => {
    const tool = BROWSER_TOOLS.find((t) => t.name === 'browser_upload_file')
    expect(tool?.inputSchema.required).toEqual(['paths'])
    expect(tool?.description).toMatch(/user is asked every time/)
  })

  it.each([[{ paths: [file] }], [{ paths: [file, file], ref: 'e4', element: 'Attach' }]])(
    'forwards %j to main as given',
    async (input) => {
      const { service, call } = tools()
      const result = await service.call(caller, 'browser_upload_file', input)
      expect(result.isError).toBeUndefined()
      expect(call.mock.calls[0][0]).toMatchObject({ tool: 'browser_upload_file', args: input })
    },
  )

  it.each([
    [{}, /paths must list/],
    [{ paths: [] }, /paths must list/],
    [{ paths: file }, /paths must list/],
    [{ paths: Array.from({ length: 11 }, () => file) }, /paths must list/],
    [{ paths: [42] }, /must be text/],
    [{ paths: [''] }, /must be text/],
    [{ paths: ['report.har'] }, /not an absolute path/],
    [{ paths: ['../secrets/id_ed25519'] }, /not an absolute path/],
    [{ paths: [file], ref: 'button' }, /ref must be/],
    [{ paths: [file], url: 'https://example.com/' }, /Unknown argument url/],
  ])('refuses %j before main sees it', async (input, message) => {
    const { service, call } = tools()
    const result = await service.call(caller, 'browser_upload_file', input)
    expect(result.isError).toBe(true)
    expect(result.structuredContent).toMatchObject({ code: 'invalid' })
    expect(String((result.content[0] as { text: string }).text)).toMatch(message)
    expect(call).not.toHaveBeenCalled()
  })
})

describe('the network tools arguments', () => {
  it.each([
    ['browser_network_requests', { url: '/api/', include_static: true }],
    ['browser_network_requests', { since_navigation: true }],
    ['browser_network_request', { id: '1234.56' }],
  ])('forwards %s %j to main as given', async (name, input) => {
    const { service, call } = tools()
    const result = await service.call(caller, name, input)
    expect(result.isError).toBeUndefined()
    expect(call.mock.calls[0][0]).toMatchObject({ tool: name, args: input })
  })

  it.each([
    ['browser_network_requests', { url: 42 }, /url must be text/],
    ['browser_network_requests', { include_static: 'yes' }, /true or false/],
    ['browser_network_requests', { url: 'x'.repeat(2_001) }, /url must be text/],
    ['browser_network_request', {}, /id is needed/],
    ['browser_network_request', { id: ' ' }, /must not be empty/],
    ['browser_network_request', { id: 'x'.repeat(201) }, /id must be text/],
    ['browser_network_request', { id: '1', body: true }, /Unknown argument body/],
  ])('refuses %s %j before main sees it', async (name, input, message) => {
    const { service, call } = tools()
    const result = await service.call(caller, name, input)
    expect(result.isError).toBe(true)
    expect(String((result.content[0] as { text: string }).text)).toMatch(message)
    expect(call).not.toHaveBeenCalled()
  })
})
