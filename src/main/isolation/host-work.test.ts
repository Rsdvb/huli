import { EventEmitter } from 'node:events'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  symlinkSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { expect, test, vi } from 'vitest'
import { readHostImage } from '../../../tools/isolation/host-image.mjs'
import { Bridge, choices } from '../../../tools/isolation/adapter.mjs'
import {
  directCommand,
  directRequest,
  hostCommand,
  runWindows,
  shellTool,
  windowsTool,
} from '../../../tools/isolation/direct-ssh.mjs'

const script =
  '# ' +
  'a'.repeat(2100) +
  "\n$x = Get-Content -LiteralPath '原件 1.txt' -Raw -Encoding UTF8\n[IO.File]::WriteAllText((Join-Path $PWD.Path '原件 1.txt'),$x+'已验证')\nGet-Content -LiteralPath '原件 1.txt' -Raw -Encoding UTF8"
const request = (name: string, command: string) => ({
  jsonrpc: '2.0',
  id: 1,
  method: 'tools/call',
  params: { name, arguments: { command } },
})

test('the local script interface cannot be used as SSH or with only a guest grant', async () => {
  const ok = vi.fn(async () => true)
  const execute = vi.fn(async () => ({ text: 'ok' }))
  const rpc = request(shellTool, script)
  expect(hostCommand({ command: script.replaceAll('\n', '\r\n') })).toBe(script)
  expect(directCommand({ command: script })).toBeNull()
  for (const command of ['a\rb', 'a\0b', 'a\u202eb', ' '.repeat(2), 'a'.repeat(12001)])
    expect(hostCommand({ command })).toBeNull()
  expect(hostCommand({ command: 'pwd', target: 'another' })).toBeNull()
  expect(await directRequest(rpc, ok, execute, { ssh: false, windows: false })).toHaveProperty(
    'error',
  )
  expect(
    await directRequest(request('exec', script), ok, execute, { ssh: true, windows: true }),
  ).toHaveProperty('error')
  expect(ok).not.toHaveBeenCalled()
  expect(await directRequest(rpc, async () => false, execute, { windows: true })).toMatchObject({
    result: { isError: true },
  })
  expect(execute).not.toHaveBeenCalled()
  expect(await directRequest(rpc, ok, execute, { windows: true })).toMatchObject({
    result: { isError: false },
  })
  expect(execute).toHaveBeenCalledWith(script)
})

test.runIf(process.platform === 'win32')(
  'PowerShell edits a disposable file in place without a guest copy and checks the grant before executing',
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'kite 本机 验证 '))
    t.onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
    const file = join(dir, '原件 1.txt')
    writeFileSync(file, '样本')
    const signal = new AbortController().signal
    await expect(
      runWindows({
        command: script,
        dir,
        signal,
        validate: async () => {
          throw Error('revoked')
        },
      }),
    ).rejects.toThrow('revoked')
    expect(readFileSync(file, 'utf8')).toBe('样本')
    const result = await runWindows({ command: script, dir, signal, validate: async () => {} })
    expect(result.text.trim()).toBe('样本已验证')
    expect(readFileSync(file, 'utf8')).toBe('样本已验证')
    expect(readdirSync(dir)).toEqual(['原件 1.txt'])
  },
)

test('dedicated chats mount private scratch, keep the real host cwd, and resume without restoring temporary grants', async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kite-host-work ')))
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const base = join(root, 'Kite-Isolation')
  const project = join(root, '项目 A')
  const id = 'd86acf3dc6'
  const profile = join(base, 'config.json')
  const dir = join(base, 'clones', id)
  const home = join(root, 'home')
  for (const folder of [dir, project, home]) mkdirSync(folder, { recursive: true })
  writeFileSync(join(project, 'sample.txt'), 'original')
  const save = (name: string, data: unknown) =>
    writeFileSync(join(dir, name + '.json'), JSON.stringify(data))
  save('config', {})
  save('clone', { id, name: 'WorkA', single_account: true })
  save('account-space', { version: 1, subject: '1'.repeat(64) })
  save('claude-accounts', { accounts: [{ id: 'a'.repeat(24), number: 1, status: 'ready' }] })
  let mount = ''
  const starts: { dir: string; instruction: string }[] = []
  const approvals: string[] = []
  const hostDirs: string[] = []
  const parallel: unknown[] = []
  let running = 0
  let most = 0
  const imageReplies: unknown[] = []
  writeFileSync(join(project, '测试 图.png'), pixel, 'base64')
  const bridge = new Bridge({
    cli: join(dir, 'config.json'),
    profile,
    runtime: join(base, 'acp'),
    workspaceHome: home,
    collection: root,
    hostAvailable: true,
    authorize: async () => ({
      vm: false,
      ssh: false,
      windows: true,
      browser: false,
      apps: null,
      strict: false,
      ticket: undefined,
      target: '-',
    }),
    send: (msg: {
      method: string
      id: string
      params: { toolCall: { rawInput: { directory: string } } }
    }) => {
      if (msg.method !== 'session/request_permission') return
      approvals.push(msg.params.toolCall.rawInput.directory)
      void bridge.receive({
        jsonrpc: '2.0',
        id: msg.id,
        result: { outcome: { outcome: 'selected', optionId: 'allow' } },
      })
    },
    call: async () => ({
      ready: true,
      vm_running: true,
      network_open: true,
      projects: mount ? [mount] : [],
      safety: {
        gate: {
          mode: 'open',
          policy_verified: true,
          until: new Date(Date.now() + 60000).toISOString(),
        },
      },
    }),
    windowsRun: async ({ dir, validate }: { dir: string; validate: () => Promise<unknown> }) => {
      await validate()
      most = Math.max(most, ++running)
      await new Promise((done) => setTimeout(done, 20))
      running--
      hostDirs.push(dir)
      return { text: 'ok' }
    },
    start: ((_exe: string, args: string[], opts: { cwd: string }) => {
      mount = opts.cwd
      const instruction = args[args.indexOf('--append-system-prompt') + 1]!
      starts.push({ dir: mount, instruction })
      const proc = Object.assign(new EventEmitter(), {
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        kill: () => queueMicrotask(() => proc.emit('close', 1)),
      })
      const send = (obj: unknown) =>
        queueMicrotask(() => proc.stdout.write(JSON.stringify(obj) + '\n'))
      const finish = () => {
        send({ type: 'result', subtype: 'success', result: 'done' })
        queueMicrotask(() => proc.emit('close', 0))
      }
      proc.stdin.on('data', (chunk) => {
        const msg = JSON.parse(String(chunk))
        if (msg.type === 'control_request')
          send({
            type: 'control_response',
            response: { request_id: msg.request_id, subtype: 'success' },
          })
        else if (msg.type === 'user' && instruction.includes(windowsTool))
          // Two agents of one chat ask at the same moment, one also for a background command.
          for (const id of ['host-1', 'host-1b', 'host-1c'])
            send({
              type: 'control_request',
              request_id: id,
              request: {
                subtype: 'mcp_message',
                server_name: 'kite_direct',
                message:
                  id === 'host-1c'
                    ? {
                        ...request(shellTool, ''),
                        params: {
                          name: shellTool,
                          arguments: { command: 'npm run dev', background: true },
                        },
                      }
                    : request(shellTool, 'pwd'),
              },
            })
        else if (['host-1b', 'host-1c'].includes(msg.response?.request_id))
          parallel.push(msg.response.response.mcp_response.result)
        else if (msg.response?.request_id === 'host-1')
          send({
            type: 'control_request',
            request_id: 'host-2',
            request: {
              subtype: 'mcp_message',
              server_name: 'kite_direct',
              message: imageRequest('测试 图.png'),
            },
          })
        else {
          if (msg.response?.request_id === 'host-2')
            imageReplies.push(msg.response.response.mcp_response.result)
          finish()
        }
      })
      return proc
    }) as never,
  })
  t.onTestFinished(() => bridge.close())
  const { sessionId } = await bridge.request('session/new', { cwd: project })
  await bridge.request('session/set_config_option', {
    sessionId,
    configId: 'cage-environment',
    value: choices(profile)[0].value,
  })
  const prompt = (text: string) =>
    bridge.request('session/prompt', { sessionId, prompt: [{ type: 'text', text }] })
  await prompt('/access')
  await prompt('inspect')
  const scratch = starts[0]!.dir
  expect(scratch).not.toBe(project)
  expect(scratch.startsWith(join(home, '.kite-workspaces'))).toBe(true)
  expect(approvals).toEqual([])
  expect(starts[0]!.instruction).toContain(windowsTool)
  expect(starts[0]!.instruction).not.toContain('Work in the mounted project')
  // The background command only runs while the grant of this chat holds.
  await vi.waitFor(() => expect(hostDirs).toEqual([project, project, project]))
  expect(JSON.stringify(parallel)).toContain('后台任务 h1 已启动')
  expect(parallel).toContainEqual({ isError: false, content: [{ type: 'text', text: 'ok' }] })
  expect(most).toBeGreaterThan(1)
  expect(readdirSync(scratch)).toEqual([])
  expect(imageReplies).toEqual([
    { isError: false, content: [{ type: 'image', mimeType: 'image/png', data: pixel }] },
  ])
  expect(readFileSync(join(project, '测试 图.png'), 'base64')).toBe(pixel)
  await bridge.request('session/close', { sessionId })
  await bridge.request('session/resume', { sessionId, cwd: project })
  await prompt('continue')
  expect(starts[1]!.dir).toBe(scratch)
  expect(starts[1]!.instruction).not.toContain(windowsTool)
  expect(starts[1]!.instruction).toContain('original project is not mounted')
  expect(hostDirs).toEqual([project, project, project])
  expect(approvals).toEqual([])
})

const pixel =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const imageRequest = (path: string) => ({
  ...request('view_host_image', ''),
  params: { name: 'view_host_image', arguments: { path } },
})

test('viewing a host image requires the host grant even for a valid path and an active SSH session', async () => {
  const approve = vi.fn(async () => false)
  const execute = vi.fn(async () => ({ text: 'bogus' }))
  const list = { jsonrpc: '2.0', id: 3, method: 'tools/list' }
  for (const windows of [false, true]) {
    const reply = await directRequest(list, approve, execute, { ssh: true, windows })
    expect(JSON.stringify(reply).includes('view_host_image')).toBe(windows)
    const result = await directRequest(imageRequest('图.png'), approve, execute, {
      ssh: true,
      windows,
    })
    expect(result).toMatchObject(
      windows ? { result: { isError: true } } : { error: { code: -32601 } },
    )
  }
  expect(approve).toHaveBeenCalledTimes(1)
  expect(execute).not.toHaveBeenCalled()
})

test('host image reads take any real image on the computer and abort without touching a share', async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kite 图片 ')))
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const dir = join(root, '项目')
  mkdirSync(dir)
  const abort = new AbortController()
  const see = (name: string) => readHostImage(dir, name, abort.signal)
  const file = join(dir, '看 图.png')
  writeFileSync(file, pixel, 'base64')
  writeFileSync(join(root, 'else.png'), pixel, 'base64')
  writeFileSync(join(dir, 'bogus.png'), 'this is not a real image')
  writeFileSync(join(dir, 'huge.png'), Buffer.alloc(5242881))
  symlinkSync(root, join(dir, 'link'), 'junction')
  for (const bad of [
    'missing.png',
    'bogus.png',
    'huge.png',
    '\\\\?\\C:\\image.png',
    'a.txt:p.png',
    'ftp://site/a.png',
  ])
    await expect(see(bad)).rejects.toThrow()
  for (const good of [file, '../else.png', join(root, 'else.png'), 'link/else.png'])
    expect(await see(good)).toEqual({ type: 'image', mimeType: 'image/png', data: pixel })
  abort.abort()
  await expect(see(file)).rejects.toThrow()
})
