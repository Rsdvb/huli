// The browser tools over a fake debugger (Huli's), and Kettu's per-navigation network tracking
// across pre-commit events and redirects. Kite's outline has its own tests (outline.test.ts), so
// Kettu's tests of its outline in this file are left out.

import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import type { BrowserToolName } from '@shared/browser'
import { SurfaceControls } from '@shared/control'
import { BrowserCdp } from './cdp'
import { REDACTED } from './network'

type Handler = (params: Record<string, unknown>) => unknown

/** A tab's debugger, answering the commands a test names and `{}` to the rest. */
class FakeDebugger extends EventEmitter {
  readonly sent: { method: string; params: Record<string, unknown> }[] = []
  constructor(readonly handlers: Record<string, Handler> = {}) {
    super()
  }

  async sendCommand(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    this.sent.push({ method, params })
    const handler = this.handlers[method]
    return handler ? handler(params) : {}
  }
}

function harness(handlers: Record<string, Handler> = {}) {
  const debug = new FakeDebugger({
    'Page.getFrameTree': () => ({ frameTree: { frame: { id: 'main' } } }),
    'Accessibility.getFullAXTree': () => ({ nodes: [] }),
    ...handlers,
  })
  const contents = {
    debugger: debug,
    isDestroyed: () => false,
    isCrashed: () => false,
    getURL: () => 'http://localhost:5173/',
    getTitle: () => 'App',
  } as unknown as WebContents
  const cdp = new BrowserCdp({
    tab: () => 't1',
    tabContents: () => contents,
    load: async (_, url) => ({ url, title: 'App' }),
    back: async () => ({ url: '', title: null }),
    reload: async () => ({ url: '', title: null }),
    tabs: async () => ({ text: '', value: {} }),
    resize: async (_, size) => size,
    controls: new SurfaceControls({ changed: () => {} }),
    log: () => {},
    uploadFiles: async () => [],
    askUpload: async () => 'deny',
  })
  cdp.watch('t1', contents)
  const emit = (method: string, params: Record<string, unknown>): void => {
    debug.emit('message', {}, method, params)
  }
  const call = (tool: BrowserToolName, args: Record<string, unknown> = {}) =>
    cdp.call('s1', tool, args, { deadline: Date.now() + 5_000 })
  return { cdp, debug, emit, call }
}

const APP = 'http://localhost:5173/app.js'

describe('the console tool', () => {
  it('reports errors the page threw or left rejected, with their stack', async () => {
    const { emit, call } = harness()
    emit('Runtime.consoleAPICalled', { type: 'log', args: [{ type: 'string', value: 'ready' }] })
    emit('Runtime.exceptionThrown', {
      exceptionDetails: {
        text: 'Uncaught',
        url: APP,
        lineNumber: 2,
        exception: {
          type: 'object',
          subtype: 'error',
          description: `TypeError: x is not a function\n    at render (${APP}:3:5)`,
        },
        stackTrace: {
          callFrames: [{ functionName: 'render', url: APP, lineNumber: 2, columnNumber: 4 }],
        },
      },
    })
    emit('Runtime.exceptionThrown', {
      exceptionDetails: {
        text: 'Uncaught (in promise)',
        exception: { type: 'string', value: 'offline' },
      },
    })
    const errors = await call('browser_console_messages', { level: 'error' })
    expect(errors.value.messages).toEqual([
      {
        level: 'error',
        text: 'Uncaught TypeError: x is not a function',
        url: APP,
        line: 3,
        stack: `render (${APP}:3:5)`,
      },
      { level: 'error', text: 'Uncaught (in promise) offline', url: '', line: 1 },
    ])
    const all = await call('browser_console_messages')
    expect(all.value.messages).toHaveLength(3)
  })

  it('refuses a level it does not know', async () => {
    const { call } = harness()
    await expect(call('browser_console_messages', { level: 'verbose' })).rejects.toThrow(/level/)
  })
})

describe('the network tools', () => {
  function loaded(
    emit: (method: string, params: Record<string, unknown>) => void,
    request: { id: string; url: string; type: string; status: number; mimeType?: string },
    headers: Record<string, string> = {},
    extra: Record<string, unknown> = {},
  ): void {
    emit('Network.requestWillBeSent', {
      requestId: request.id,
      type: request.type,
      timestamp: 10,
      wallTime: 1_700_000_000,
      request: { method: 'POST', url: request.url, headers, ...extra },
    })
    emit('Network.responseReceived', {
      requestId: request.id,
      type: request.type,
      response: {
        status: request.status,
        statusText: 'OK',
        mimeType: request.mimeType ?? 'application/json',
        headers: { 'Set-Cookie': 'sid=s3cr3t; HttpOnly', 'Content-Type': 'application/json' },
      },
    })
    emit('Network.loadingFinished', {
      requestId: request.id,
      encodedDataLength: 120,
      timestamp: 10.2,
    })
  }

  it('lists requests by address, leaving out static resources that loaded', async () => {
    const { emit, call } = harness()
    loaded(emit, { id: '1', url: 'http://localhost:5173/api/login', type: 'Fetch', status: 200 })
    loaded(emit, { id: '2', url: 'http://localhost:5173/logo.png', type: 'Image', status: 200 })
    loaded(emit, { id: '3', url: 'http://localhost:5173/api/cart', type: 'XHR', status: 500 })
    const listed = await call('browser_network_requests')
    expect((listed.value.requests as { id: string }[]).map((request) => request.id)).toEqual([
      '1',
      '3',
    ])
    expect(listed.text).toMatch(/1 loaded image.*left out/)
    const everything = await call('browser_network_requests', { include_static: true })
    expect(everything.value.requests).toHaveLength(3)
    const cart = await call('browser_network_requests', { url: 'API/CART' })
    expect(cart.value.requests).toEqual([
      expect.objectContaining({ id: '3', status: 500, url: 'http://localhost:5173/api/cart' }),
    ])
  })

  it('gives one request with its credentials and secret fields replaced', async () => {
    const { emit, call } = harness({
      'Network.getResponseBody': () => ({
        body: JSON.stringify({ user: 'ann', access_token: 'tok-9f8e' }),
        base64Encoded: false,
      }),
    })
    loaded(
      emit,
      { id: '7', url: 'http://localhost:5173/api/login', type: 'Fetch', status: 200 },
      { Authorization: 'Bearer abc.def', 'Content-Type': 'application/json' },
      { postData: JSON.stringify({ user: 'ann', password: 'hunter2' }), hasPostData: true },
    )
    emit('Network.requestWillBeSentExtraInfo', {
      requestId: '7',
      headers: { Cookie: 'sid=s3cr3t' },
    })
    const result = await call('browser_network_request', { id: '7' })
    expect(result.value).toMatchObject({
      method: 'POST',
      status: 200,
      request_headers: {
        Authorization: `Bearer ${REDACTED}`,
        Cookie: `sid=${REDACTED}`,
        'Content-Type': 'application/json',
      },
      response_headers: { 'Set-Cookie': `sid=${REDACTED}; HttpOnly` },
      timing: expect.objectContaining({ total_ms: 200 }),
    })
    expect(JSON.parse(result.value.request_body as string)).toEqual({
      user: 'ann',
      password: REDACTED,
    })
    expect(JSON.parse(result.value.response_body as string)).toEqual({
      user: 'ann',
      access_token: REDACTED,
    })
    expect(JSON.stringify(result)).not.toMatch(/hunter2|tok-9f8e|s3cr3t|abc\.def/)
  })

  it('says when a request is unknown', async () => {
    const { call } = harness()
    await expect(call('browser_network_request', { id: '404' })).rejects.toThrow(/No request/)
  })
})

/** A page of a main region holding a button and the given lines of text, as the tree reports it. */
function page(texts: string[], buttons = ['Pay']) {
  const nodes: Record<string, unknown>[] = [
    { nodeId: 'root', role: { value: 'RootWebArea' }, name: { value: 'App' }, childIds: ['main'] },
  ]
  const kids: string[] = []
  buttons.forEach((name, i) => {
    kids.push(`b${i}`)
    nodes.push({
      nodeId: `b${i}`,
      parentId: 'main',
      role: { value: 'button' },
      name: { value: name },
      backendDOMNodeId: 100 + i,
    })
  })
  texts.forEach((text, i) => {
    kids.push(`p${i}`, `t${i}`)
    nodes.push(
      { nodeId: `p${i}`, parentId: 'main', role: { value: 'paragraph' }, childIds: [`s${i}`] },
      { nodeId: `s${i}`, parentId: `p${i}`, role: { value: 'StaticText' }, name: { value: text } },
    )
  })
  nodes.push({
    nodeId: 'main',
    parentId: 'root',
    role: { value: 'main' },
    backendDOMNodeId: 10,
    childIds: kids,
  })
  return { nodes }
}

describe('snapshots', () => {
  function pageHarness() {
    let tree = page(['Ready'])
    const harnessed = harness({ 'Accessibility.getFullAXTree': () => tree })
    return { ...harnessed, show: (next: ReturnType<typeof page>) => (tree = next) }
  }

  it('answer an action with what changed since the last one', async () => {
    const { call, show } = pageHarness()
    const items = Array.from({ length: 30 }, (_, i) => `Order ${i} shipped`)
    show(page(items))
    const first = await call('browser_snapshot')
    expect((first.value.snapshot as string).split('\n').slice(0, 4)).toEqual([
      '- Page: App (http://localhost:5173/)',
      '- main [ref=e1]:',
      '  - button "Pay" [ref=e2]',
      '  - paragraph: Order 0 shipped',
    ])
    show(page([...items, 'Card declined']))
    const pressed = await call('browser_press_key', { key: 'Enter' })
    expect(pressed.text).toMatch(/shows what changed/)
    const lines = (pressed.value.snapshot as string).split('\n')
    expect(lines[0]).toBe('- Page: App (http://localhost:5173/)')
    expect(lines[1]).toMatch(/^Changes since your last snapshot/)
    expect(lines.slice(2)).toEqual(['  - main [ref=e1]:', '+   - paragraph: Card declined'])
    const again = await call('browser_press_key', { key: 'Enter' })
    expect(again.value.snapshot).toMatch(/Nothing changed since your last snapshot/)
    // The whole page again, with the refs it had.
    const whole = await call('browser_snapshot')
    expect(whole.value.snapshot).toMatch(/\[ref=e2\]/)
    expect(whole.value.snapshot).toMatch(/- paragraph: Card declined$/)
  })

  it('tell a change on a long page from a line its cap pushed out', async () => {
    const { call, show } = pageHarness()
    const items = Array.from({ length: 2_100 }, (_, i) => `Order ${i}`)
    show(page(items))
    expect((await call('browser_snapshot')).value.snapshot).toMatch(/more lines$/)
    show(page(['Card declined', ...items]))
    const pressed = await call('browser_press_key', { key: 'Enter' })
    const lines = (pressed.value.snapshot as string).split('\n')
    expect(lines.slice(2)).toEqual(['  - main [ref=e1]:', '+   - paragraph: Card declined'])
  })

  it('answer with the whole page when it is as short as the changes', async () => {
    const { call, show } = pageHarness()
    await call('browser_snapshot')
    show(page(['Paid']))
    const pressed = await call('browser_press_key', { key: 'Enter' })
    expect(pressed.value.snapshot).toMatch(/^- Page: .*\n- main \[ref=e1\]:/)
  })

  it('give a new document whole, and its refs anew', async () => {
    const { call, emit, show } = pageHarness()
    await call('browser_snapshot')
    emit('Page.frameNavigated', { frame: { id: 'main' } })
    await expect(call('browser_click', { ref: 'e2' })).rejects.toMatchObject({ code: 'stale_ref' })
    show(page(['Welcome'], ['Start']))
    const pressed = await call('browser_press_key', { key: 'Tab' })
    expect(pressed.value.snapshot).not.toMatch(/Changes since/)
    expect(pressed.value.snapshot).toMatch(/- button "Start" \[ref=e2\]/)
  })

  it('show one element alone, to a depth', async () => {
    const { call } = pageHarness()
    await call('browser_snapshot')
    const scoped = await call('browser_snapshot', { ref: 'e1', depth: 0 })
    expect(scoped.value.snapshot).toBe('- Page: App (http://localhost:5173/)\n- main [ref=e1]: …')
    await expect(call('browser_snapshot', { ref: 'e9' })).rejects.toMatchObject({
      code: 'stale_ref',
    })
  })
})

describe('acting on an element', () => {
  /** A page with the button "Pay" (e2), whose probe answers come from `probes` in turn. */
  function buttonHarness(probes: Record<string, unknown>[]) {
    let next = 0
    const harnessed = harness({
      'Accessibility.getFullAXTree': () => page(['Ready']),
      'DOM.resolveNode': () => ({ object: { objectId: 'button' } }),
      'Runtime.callFunctionOn': () => ({
        result: { value: probes[Math.min(next++, probes.length - 1)] },
      }),
    })
    return { ...harnessed, probed: () => next }
  }

  const ready = {
    connected: true,
    visible: true,
    enabled: true,
    editable: true,
    inside: true,
    covered: null,
    x: 40,
    y: 60,
  }

  it('waits until the element can be clicked, then clicks its centre', async () => {
    const { call, debug, probed } = buttonHarness([
      { ...ready, visible: false },
      { ...ready, covered: 'div#spinner' },
      ready,
    ])
    await call('browser_snapshot')
    const clicked = await call('browser_click', { ref: 'e2', element: 'Pay' })
    expect(clicked.text).toMatch(/^Clicked "Pay"\./)
    expect(probed()).toBe(3)
    const presses = debug.sent.filter(
      (sent) => sent.method === 'Input.dispatchMouseEvent' && sent.params.type === 'mousePressed',
    )
    expect(presses).toEqual([
      expect.objectContaining({ params: expect.objectContaining({ x: 40, y: 60 }) }),
    ])
  })

  it('fails at once on an element the page removed', async () => {
    const { call, debug } = buttonHarness([{ ...ready, connected: false }])
    await call('browser_snapshot')
    await expect(call('browser_click', { ref: 'e2' })).rejects.toMatchObject({
      code: 'stale_ref',
      message: expect.stringMatching(/no longer on the page/),
    })
    expect(debug.sent.some((sent) => sent.method.startsWith('Input.'))).toBe(false)
  })

  it('gives up on one that stays disabled, saying why', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] })
    try {
      const { call, debug } = buttonHarness([{ ...ready, enabled: false }])
      await call('browser_snapshot')
      const clicking = call('browser_click', { ref: 'e2' })
      const failed = expect(clicking).rejects.toMatchObject({
        code: 'invalid',
        message: expect.stringMatching(/ref e2 is disabled\. It still was after 5 s\./),
      })
      await vi.advanceTimersByTimeAsync(6_000)
      await failed
      expect(debug.sent.some((sent) => sent.method.startsWith('Input.'))).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('waiting for the page', () => {
  it('waits for a selector in every frame, each in an isolated world', async () => {
    let polls = 0
    const { call, debug } = harness({
      'Page.getFrameTree': () => ({
        frameTree: { frame: { id: 'main' }, childFrames: [{ frame: { id: 'child' } }] },
      }),
      'Page.createIsolatedWorld': (params) => ({
        executionContextId: params.frameId === 'main' ? 1 : 2,
      }),
      'Runtime.evaluate': (params) => {
        if (params.contextId === 1) return { result: { value: { matched: 0, visible: 0 } } }
        polls += 1
        return { result: { value: { matched: 1, visible: polls >= 3 ? 1 : 0 } } }
      },
    })
    const waited = await call('browser_wait_for', { selector: '[role=alert]', time: 5 })
    expect(waited.text).toMatch(/^An element matching "\[role=alert\]" is visible\./)
    expect(polls).toBe(3)
    const worlds = debug.sent.filter((sent) => sent.method === 'Page.createIsolatedWorld')
    expect(worlds.map((sent) => sent.params.frameId)).toEqual(['main', 'child'])
    const searched = debug.sent.find((sent) => sent.method === 'Runtime.evaluate')
    expect(searched?.params.expression).toContain('"selector":"[role=alert]"')
  })

  it('finds text in a frame and fails on a selector the page cannot read', async () => {
    const { call } = harness({
      'Page.getFrameTree': () => ({
        frameTree: { frame: { id: 'main' }, childFrames: [{ frame: { id: 'child' } }] },
      }),
      'Page.createIsolatedWorld': (params) => ({
        executionContextId: params.frameId === 'main' ? 1 : 2,
      }),
      'Runtime.evaluate': (params) => {
        const expression = String(params.expression)
        if (expression.includes('"selector"'))
          return { result: { value: { error: 'bad selector' } } }
        return { result: { value: { found: params.contextId === 2 } } }
      },
    })
    expect((await call('browser_wait_for', { text: 'Inside frame' })).text).toMatch(/appeared/)
    await expect(call('browser_wait_for', { selector: 'a[' })).rejects.toMatchObject({
      code: 'invalid',
      message: expect.stringMatching(/could not use the selector: bad selector/),
    })
  })

  it('waits for a ref’s element to go', async () => {
    let shown = 2
    const { call } = harness({
      'Accessibility.getFullAXTree': () => page(['Loading']),
      'DOM.resolveNode': () => ({ object: { objectId: 'spinner' } }),
      'Runtime.callFunctionOn': () => ({
        result: { value: { connected: shown-- > 0, visible: true } },
      }),
    })
    await call('browser_snapshot')
    const waited = await call('browser_wait_for', { ref: 'e2', state: 'detached' })
    expect(waited.text).toMatch(/^ref e2 is detached\./)
  })
})

interface RecordedRequest {
  method: string
  url: string
  status: number | null
  type: string
  size: number | null
}

function createNetworkHarness(
  initialFrame: { id: string; loaderId?: string } = { id: 'F1', loaderId: 'L0' },
) {
  const dbg = new EventEmitter() as EventEmitter & {
    sendCommand: (method: string, params?: Record<string, unknown>) => Promise<unknown>
  }
  dbg.sendCommand = async (method: string) => {
    if (method === 'Page.getFrameTree') {
      return { frameTree: { frame: initialFrame } }
    }
    return {}
  }

  let currentUrl = 'about:blank'
  const contents = {
    debugger: dbg,
    isDestroyed: () => false,
    isCrashed: () => false,
    getURL: () => currentUrl,
    getTitle: () => 'Test',
  } as unknown as WebContents

  const cdp = new BrowserCdp({
    tab: () => 'tab-1',
    tabContents: () => contents,
    load: async (_sessionId, url) => {
      currentUrl = url
      return { url, title: 'Test' }
    },
    back: async () => ({ url: currentUrl, title: 'Test' }),
    reload: async () => ({ url: currentUrl, title: 'Test' }),
    tabs: async () => ({ text: '', value: {} }),
    resize: async (_tabId, size) => size,
    controls: new SurfaceControls({ changed: () => {} }),
    log: () => {},
    uploadFiles: async () => [],
    askUpload: async () => 'deny',
  })
  cdp.watch('tab-1', contents)

  const emit = (method: string, params: Record<string, unknown>): void => {
    dbg.emit('message', {}, method, params)
  }

  const networkRequests = async (
    sinceNavigation?: boolean,
  ): Promise<{ text: string; requests: RecordedRequest[] }> => {
    // Huli: Kite's list leaves static resources out unless asked, and gives each request's id.
    const res = await cdp.call(
      's1',
      'browser_network_requests',
      sinceNavigation === undefined
        ? { include_static: true }
        : { since_navigation: sinceNavigation, include_static: true },
      { deadline: Date.now() + 5_000 },
    )
    const listed = (res.value.requests ?? []) as (RecordedRequest & { id: string })[]
    return {
      text: res.text,
      requests: listed.map(({ method, url, status, type, size }) => ({
        method,
        url,
        status,
        type,
        size,
      })),
    }
  }

  const request = (id: string) =>
    cdp.call('s1', 'browser_network_request', { id }, { deadline: Date.now() + 5_000 })

  return { emit, networkRequests, request }
}

describe('browser_network_requests since_navigation', () => {
  it('includes the initial main document and pre-commit requests after Page.frameNavigated', async () => {
    const { emit, networkRequests } = createNetworkHarness()

    emit('Page.frameStartedLoading', { frameId: 'F1' })
    emit('Network.requestWillBeSent', {
      requestId: 'L1',
      loaderId: 'L1',
      frameId: 'F1',
      type: 'Document',
      request: { method: 'GET', url: 'http://127.0.0.1:8765/?fresh=1' },
    })
    // Pre-commit preload / Early Hints request tagged with the new loaderId.
    emit('Network.requestWillBeSent', {
      requestId: 'early-css',
      loaderId: 'L1',
      frameId: 'F1',
      type: 'Stylesheet',
      request: { method: 'GET', url: 'http://127.0.0.1:8765/early.css' },
    })
    emit('Network.responseReceived', {
      requestId: 'L1',
      loaderId: 'L1',
      frameId: 'F1',
      type: 'Document',
      response: { status: 200 },
    })
    emit('Page.frameNavigated', {
      frame: { id: 'F1', loaderId: 'L1', url: 'http://127.0.0.1:8765/?fresh=1' },
    })
    emit('Network.loadingFinished', { requestId: 'L1', encodedDataLength: 512 })
    emit('Network.responseReceived', {
      requestId: 'early-css',
      loaderId: 'L1',
      frameId: 'F1',
      type: 'Stylesheet',
      response: { status: 200 },
    })
    emit('Network.loadingFinished', { requestId: 'early-css', encodedDataLength: 128 })

    // Even before any post-commit subresources fire, the main document and pre-commit requests are visible.
    const beforeSubresources = await networkRequests(true)
    expect(beforeSubresources.requests.map((r) => r.url)).toEqual([
      'http://127.0.0.1:8765/?fresh=1',
      'http://127.0.0.1:8765/early.css',
    ])

    emit('Network.requestWillBeSent', {
      requestId: 'api-1',
      loaderId: 'L1',
      frameId: 'F1',
      type: 'Fetch',
      request: { method: 'GET', url: 'http://127.0.0.1:8765/api/missing' },
    })
    emit('Network.responseReceived', {
      requestId: 'api-1',
      loaderId: 'L1',
      frameId: 'F1',
      type: 'Fetch',
      response: { status: 404 },
    })
    emit('Network.loadingFinished', { requestId: 'api-1', encodedDataLength: 24 })
    emit('Page.frameStoppedLoading', { frameId: 'F1' })

    const since = await networkRequests(true)
    expect(since.text).toBe(
      '3 network requests, oldest first. browser_network_request gives one by its id.',
    )
    expect(since.requests).toEqual([
      {
        method: 'GET',
        url: 'http://127.0.0.1:8765/?fresh=1',
        status: 200,
        type: 'Document',
        size: 512,
      },
      {
        method: 'GET',
        url: 'http://127.0.0.1:8765/early.css',
        status: 200,
        type: 'Stylesheet',
        size: 128,
      },
      {
        method: 'GET',
        url: 'http://127.0.0.1:8765/api/missing',
        status: 404,
        type: 'Fetch',
        size: 24,
      },
    ])
  })

  it('excludes prior-navigation requests and unload beacons after a subsequent navigation or reload', async () => {
    const { emit, networkRequests } = createNetworkHarness()

    // Navigation 1
    emit('Network.requestWillBeSent', {
      requestId: 'L1',
      loaderId: 'L1',
      frameId: 'F1',
      type: 'Document',
      request: { method: 'GET', url: 'http://127.0.0.1:8765/page-1' },
    })
    emit('Page.frameNavigated', {
      frame: { id: 'F1', loaderId: 'L1', url: 'http://127.0.0.1:8765/page-1' },
    })
    emit('Network.responseReceived', {
      requestId: 'L1',
      type: 'Document',
      response: { status: 200 },
    })
    emit('Network.loadingFinished', { requestId: 'L1', encodedDataLength: 400 })
    emit('Network.requestWillBeSent', {
      requestId: 'r-p1-js',
      loaderId: 'L1',
      frameId: 'F1',
      type: 'Script',
      request: { method: 'GET', url: 'http://127.0.0.1:8765/page-1.js' },
    })
    emit('Network.responseReceived', {
      requestId: 'r-p1-js',
      type: 'Script',
      response: { status: 200 },
    })
    emit('Network.loadingFinished', { requestId: 'r-p1-js', encodedDataLength: 300 })

    // Navigation 2 begins before commit, with interleaved beacons from Navigation 1
    emit('Network.requestWillBeSent', {
      requestId: 'L2',
      loaderId: 'L2',
      frameId: 'F1',
      type: 'Document',
      request: { method: 'GET', url: 'http://127.0.0.1:8765/page-2' },
    })
    emit('Network.requestWillBeSent', {
      requestId: 'beacon-pre',
      loaderId: 'L1',
      frameId: 'F1',
      type: 'Ping',
      request: { method: 'POST', url: 'http://127.0.0.1:8765/beacon-pre' },
    })
    emit('Page.frameNavigated', {
      frame: { id: 'F1', loaderId: 'L2', url: 'http://127.0.0.1:8765/page-2' },
    })
    emit('Network.requestWillBeSent', {
      requestId: 'beacon-post',
      loaderId: 'L1',
      frameId: 'F1',
      type: 'Ping',
      request: { method: 'POST', url: 'http://127.0.0.1:8765/beacon-post' },
    })
    emit('Network.responseReceived', {
      requestId: 'L2',
      type: 'Document',
      response: { status: 200 },
    })
    emit('Network.loadingFinished', { requestId: 'L2', encodedDataLength: 500 })
    emit('Network.requestWillBeSent', {
      requestId: 'r-p2-js',
      loaderId: 'L2',
      frameId: 'F1',
      type: 'Script',
      request: { method: 'GET', url: 'http://127.0.0.1:8765/page-2.js' },
    })
    emit('Network.loadingFailed', { requestId: 'r-p2-js' })

    const nav2Since = await networkRequests(true)
    expect(nav2Since.requests).toEqual([
      {
        method: 'GET',
        url: 'http://127.0.0.1:8765/page-2',
        status: 200,
        type: 'Document',
        size: 500,
      },
      {
        method: 'GET',
        url: 'http://127.0.0.1:8765/page-2.js',
        status: null,
        type: 'Script',
        size: null,
      },
    ])

    // Omitting since_navigation returns the full history across both navigations.
    const all = await networkRequests()
    expect(all.requests.map((r) => r.url)).toEqual([
      'http://127.0.0.1:8765/page-1',
      'http://127.0.0.1:8765/page-1.js',
      'http://127.0.0.1:8765/page-2',
      'http://127.0.0.1:8765/beacon-pre',
      'http://127.0.0.1:8765/beacon-post',
      'http://127.0.0.1:8765/page-2.js',
    ])

    // Reloading the same URL produces a new loaderId and excludes the previous load.
    emit('Network.requestWillBeSent', {
      requestId: 'L3',
      loaderId: 'L3',
      frameId: 'F1',
      type: 'Document',
      request: { method: 'GET', url: 'http://127.0.0.1:8765/page-2' },
    })
    emit('Page.frameNavigated', {
      frame: { id: 'F1', loaderId: 'L3', url: 'http://127.0.0.1:8765/page-2' },
    })
    emit('Network.responseReceived', {
      requestId: 'L3',
      type: 'Document',
      response: { status: 200 },
    })
    emit('Network.loadingFinished', { requestId: 'L3', encodedDataLength: 505 })

    const reloaded = await networkRequests(true)
    expect(reloaded.requests).toEqual([
      {
        method: 'GET',
        url: 'http://127.0.0.1:8765/page-2',
        status: 200,
        type: 'Document',
        size: 505,
      },
    ])
  })

  it('tracks multi-hop document redirects and subresource redirects under the committed navigation', async () => {
    const { emit, networkRequests, request } = createNetworkHarness()

    // Prior navigation that must stay excluded.
    emit('Network.requestWillBeSent', {
      requestId: 'L1',
      loaderId: 'L1',
      frameId: 'F1',
      type: 'Document',
      request: { method: 'GET', url: 'http://127.0.0.1:8765/prior' },
    })
    emit('Page.frameNavigated', {
      frame: { id: 'F1', loaderId: 'L1', url: 'http://127.0.0.1:8765/prior' },
    })

    // Redirect chain: /start (302) -> /middle (301) -> /final (200) sharing requestId & loaderId.
    emit('Network.requestWillBeSent', {
      requestId: 'L2',
      loaderId: 'L2',
      frameId: 'F1',
      type: 'Document',
      request: { method: 'GET', url: 'http://127.0.0.1:8765/start' },
    })
    emit('Network.requestWillBeSent', {
      requestId: 'L2',
      loaderId: 'L2',
      frameId: 'F1',
      type: 'Document',
      redirectResponse: { status: 302, encodedDataLength: 120 },
      request: { method: 'GET', url: 'http://127.0.0.1:8765/middle' },
    })
    emit('Network.requestWillBeSent', {
      requestId: 'L2',
      loaderId: 'L2',
      frameId: 'F1',
      type: 'Document',
      redirectResponse: { status: 301, encodedDataLength: 90 },
      request: { method: 'GET', url: 'http://127.0.0.1:8765/final' },
    })
    emit('Page.frameNavigated', {
      frame: { id: 'F1', loaderId: 'L2', url: 'http://127.0.0.1:8765/final' },
    })
    emit('Network.responseReceived', {
      requestId: 'L2',
      loaderId: 'L2',
      type: 'Document',
      response: { status: 200 },
    })
    emit('Network.loadingFinished', { requestId: 'L2', encodedDataLength: 1024 })

    // Subresource redirect on the committed page.
    emit('Network.requestWillBeSent', {
      requestId: 'r-api',
      loaderId: 'L2',
      frameId: 'F1',
      type: 'Fetch',
      request: { method: 'GET', url: 'http://127.0.0.1:8765/api/v1' },
    })
    emit('Network.requestWillBeSent', {
      requestId: 'r-api',
      loaderId: 'L2',
      frameId: 'F1',
      type: 'Fetch',
      redirectResponse: { status: 302, encodedDataLength: 64 },
      request: { method: 'GET', url: 'http://127.0.0.1:8765/api/v2' },
    })
    emit('Network.responseReceived', {
      requestId: 'r-api',
      loaderId: 'L2',
      type: 'Fetch',
      response: { status: 200 },
    })
    emit('Network.loadingFinished', { requestId: 'r-api', encodedDataLength: 256 })

    // Huli: a redirect goes on in the request it redirected, whose detail lists the hops.
    const since = await networkRequests(true)
    expect(since.requests).toEqual([
      {
        method: 'GET',
        url: 'http://127.0.0.1:8765/final',
        status: 200,
        type: 'Document',
        size: 1024,
      },
      {
        method: 'GET',
        url: 'http://127.0.0.1:8765/api/v2',
        status: 200,
        type: 'Fetch',
        size: 256,
      },
    ])
    expect((await request('L2')).value.redirects).toEqual([
      '302 http://127.0.0.1:8765/start',
      '301 http://127.0.0.1:8765/middle',
    ])
    expect((await request('r-api')).value.redirects).toEqual(['302 http://127.0.0.1:8765/api/v1'])
  })

  it('keeps requests across same-document and subframe navigations until the main frame navigates', async () => {
    const { emit, networkRequests } = createNetworkHarness()

    emit('Network.requestWillBeSent', {
      requestId: 'L1',
      loaderId: 'L1',
      frameId: 'F1',
      type: 'Document',
      request: { method: 'GET', url: 'http://127.0.0.1:8765/app' },
    })
    emit('Page.frameNavigated', {
      frame: { id: 'F1', loaderId: 'L1', url: 'http://127.0.0.1:8765/app' },
    })
    emit('Network.requestWillBeSent', {
      requestId: 'api-init',
      loaderId: 'L1',
      frameId: 'F1',
      type: 'Fetch',
      request: { method: 'GET', url: 'http://127.0.0.1:8765/api/init' },
    })

    // Same-document navigation (hash / pushState) does not advance page.nav.
    emit('Page.navigatedWithinDocument', {
      frameId: 'F1',
      url: 'http://127.0.0.1:8765/app#section-2',
    })
    emit('Network.requestWillBeSent', {
      requestId: 'api-tab',
      loaderId: 'L1',
      frameId: 'F1',
      type: 'Fetch',
      request: { method: 'GET', url: 'http://127.0.0.1:8765/api/section-2' },
    })

    // Subframe navigation does not advance page.nav and its requests stay visible.
    emit('Network.requestWillBeSent', {
      requestId: 'L-sub',
      loaderId: 'L-sub',
      frameId: 'F-sub',
      type: 'Document',
      request: { method: 'GET', url: 'http://127.0.0.1:8765/embed' },
    })
    emit('Page.frameNavigated', {
      frame: { id: 'F-sub', parentId: 'F1', loaderId: 'L-sub', url: 'http://127.0.0.1:8765/embed' },
    })
    emit('Network.requestWillBeSent', {
      requestId: 'sub-js',
      loaderId: 'L-sub',
      frameId: 'F-sub',
      type: 'Script',
      request: { method: 'GET', url: 'http://127.0.0.1:8765/embed.js' },
    })

    const duringApp = await networkRequests(true)
    expect(duringApp.requests.map((r) => r.url)).toEqual([
      'http://127.0.0.1:8765/app',
      'http://127.0.0.1:8765/api/init',
      'http://127.0.0.1:8765/api/section-2',
      'http://127.0.0.1:8765/embed',
      'http://127.0.0.1:8765/embed.js',
    ])

    // Subsequent main-frame navigation clears both prior main-frame and subframe requests.
    emit('Network.requestWillBeSent', {
      requestId: 'L2',
      loaderId: 'L2',
      frameId: 'F1',
      type: 'Document',
      request: { method: 'GET', url: 'http://127.0.0.1:8765/next' },
    })
    emit('Page.frameNavigated', {
      frame: { id: 'F1', loaderId: 'L2', url: 'http://127.0.0.1:8765/next' },
    })

    const afterNext = await networkRequests(true)
    expect(afterNext.requests.map((r) => r.url)).toEqual(['http://127.0.0.1:8765/next'])
  })

  it('handles missing loaderId fallback, non-network navigations, and bfcache restores cleanly', async () => {
    const { emit, networkRequests } = createNetworkHarness({ id: 'F1' })

    // Fallback without loaderId (also with URL fragment stripped from HTTP request).
    emit('Network.requestWillBeSent', {
      requestId: 'doc-1',
      frameId: 'F1',
      type: 'Document',
      request: { method: 'GET', url: 'http://127.0.0.1:8765/hash-page' },
    })
    emit('Page.frameNavigated', {
      frame: { id: 'F1', url: 'http://127.0.0.1:8765/hash-page#top' },
    })

    expect((await networkRequests(true)).requests.map((r) => r.url)).toEqual([
      'http://127.0.0.1:8765/hash-page',
    ])

    // Navigating to about:blank without any network request must not re-claim the prior document.
    emit('Page.frameNavigated', {
      frame: { id: 'F1', url: 'about:blank' },
    })
    const blank = await networkRequests(true)
    expect(blank.text).toBe('No network requests.')
    expect(blank.requests).toEqual([])

    // Load page A (L1) -> navigate to page B (L2) -> bfcache restore back to page A (L1).
    emit('Network.requestWillBeSent', {
      requestId: 'L1',
      loaderId: 'L1',
      frameId: 'F1',
      type: 'Document',
      request: { method: 'GET', url: 'http://127.0.0.1:8765/a' },
    })
    emit('Page.frameNavigated', {
      frame: { id: 'F1', loaderId: 'L1', url: 'http://127.0.0.1:8765/a' },
    })
    emit('Network.requestWillBeSent', {
      requestId: 'L2',
      loaderId: 'L2',
      frameId: 'F1',
      type: 'Document',
      request: { method: 'GET', url: 'http://127.0.0.1:8765/b' },
    })
    emit('Page.frameNavigated', {
      frame: { id: 'F1', loaderId: 'L2', url: 'http://127.0.0.1:8765/b' },
    })
    emit('Page.frameNavigated', {
      type: 'BackForwardCacheRestore',
      frame: { id: 'F1', loaderId: 'L1', url: 'http://127.0.0.1:8765/a' },
    })
    expect((await networkRequests(true)).requests).toEqual([])

    // A new fetch initiated on the restored page belongs to the restored navigation.
    emit('Network.requestWillBeSent', {
      requestId: 'restored-fetch',
      loaderId: 'L1',
      frameId: 'F1',
      type: 'Fetch',
      request: { method: 'GET', url: 'http://127.0.0.1:8765/api/refresh' },
    })
    expect((await networkRequests(true)).requests.map((r) => r.url)).toEqual([
      'http://127.0.0.1:8765/api/refresh',
    ])
  })

  it('keeps current-page requests when a pending document navigation aborts without committing', async () => {
    const { emit, networkRequests } = createNetworkHarness()

    emit('Network.requestWillBeSent', {
      requestId: 'L1',
      loaderId: 'L1',
      frameId: 'F1',
      type: 'Document',
      request: { method: 'GET', url: 'http://127.0.0.1:8765/current' },
    })
    emit('Page.frameNavigated', {
      frame: { id: 'F1', loaderId: 'L1', url: 'http://127.0.0.1:8765/current' },
    })
    emit('Network.requestWillBeSent', {
      requestId: 'r-api',
      loaderId: 'L1',
      frameId: 'F1',
      type: 'Fetch',
      request: { method: 'GET', url: 'http://127.0.0.1:8765/api/data' },
    })

    // A download or failed navigation emits a Document request without Page.frameNavigated.
    emit('Network.requestWillBeSent', {
      requestId: 'L-aborted',
      loaderId: 'L-aborted',
      frameId: 'F1',
      type: 'Document',
      request: { method: 'GET', url: 'http://127.0.0.1:8765/report.pdf' },
    })
    emit('Network.loadingFailed', { requestId: 'L-aborted' })

    const since = await networkRequests(true)
    expect(since.requests.map((r) => r.url)).toEqual([
      'http://127.0.0.1:8765/current',
      'http://127.0.0.1:8765/api/data',
      'http://127.0.0.1:8765/report.pdf',
    ])
  })
})
