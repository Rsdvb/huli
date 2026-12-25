import assert from 'node:assert/strict'
import { test } from 'vitest'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Bridge, choices } from '../../../tools/isolation/adapter.mjs'
import {
  parseTarget,
  physicalRoute,
  directCommand,
  sshArgs,
  directRequest,
} from '../../../tools/isolation/direct-ssh.mjs'

const address = 'ops@192.168.33.20:2222'
const target = { user: 'ops', host: '192.168.33.20', port: 2222, key: 'id_ed25519' }
test('only an explicit unicast IPv4 destination and a single local identity name are accepted', () => {
  assert.deepEqual(parseTarget(address), target)
  assert.equal(parseTarget('ops@8.8.8.8 id_test')?.port, 22)
  for (const bad of [
    '',
    '-oProxyCommand=x@1.2.3.4',
    'ops@localhost',
    'ops@::1',
    'a@192.168.1.1:0',
    'a@127.23.0.1',
    'a@0.0.0.0',
    'a@224.1.2.3',
    'a@100.64.2.3',
    'a@169.254.169.254',
    'a@198.18.2.3',
    'a@198.20.0.2',
    'a@1.2.3.4:65536',
    address + ' ../id',
    address + ' id -J relay',
    address + ' CON',
    address + '\nwhoami',
  ]) {
    assert.equal(parseTarget(bad), null, bad)
  }
})
test('the guest supplies just one visible command, never SSH options or a replacement destination', () => {
  assert.equal(directCommand({ command: 'uname -s' }), 'uname -s')
  for (const bad of [
    null,
    {},
    { command: 'id', target: 'x' },
    { command: 'a\nb' },
    { command: 'x\u202e foo' },
    { command: 'a'.repeat(2049) },
  ])
    assert.equal(directCommand(bad), null)
  const args = sshArgs(
    target,
    'uname -s',
    'C:\\Users\\test user\\.ssh\\id_ed25519',
    12,
    '192.168.33.10',
  )
  for (const flag of [
    'StrictHostKeyChecking=yes',
    'BatchMode=yes',
    'ForwardAgent=no',
    'IdentityAgent=none',
    'ClearAllForwardings=yes',
    'IdentitiesOnly=yes',
    'PermitLocalCommand=no',
  ])
    assert.ok(args.includes(flag), flag)
  assert.equal(args.at(-1), 'uname -s')
  assert.ok(args.some((a: string) => a.startsWith('ProxyCommand=') && !a.includes('uname')))
})
test('no direct call without a fresh approval and no transport for an unrecognized tool', async () => {
  const rpc = {
    id: 1,
    jsonrpc: '2.0',
    method: 'tools/call',
    params: { name: 'exec', arguments: { command: 'id' } },
  }
  let calls = 0
  const send = async () => {
    calls++
    return { text: 'ok' }
  }
  const decline = async () => false
  const denied = await directRequest(rpc, decline, send)
  assert.ok('result' in denied)
  assert.equal(denied.result.isError, true)
  const allow = async () => true
  assert.ok(
    'error' in
      (await directRequest({ ...rpc, params: { ...rpc.params, name: 'other' } }, allow, send)),
  )
  assert.equal(calls, 0)
  const allowed = await directRequest(rpc, allow, send)
  assert.ok('result' in allowed)
  assert.equal(allowed.result.content[0].text, 'ok')
  assert.equal(calls, 1)
})

test('routes require a matching physical source and never spill local destinations onto a default route', () => {
  const local = new Set(['192.168.2.10', '10.0.0.4', '100.110.1.3'])
  const routes = [
    '5 192.168.2.10 0.0.0.0/0 12',
    '5 192.168.2.10 192.168.2.0/24 15',
    '6 10.0.0.4 0.0.0.0/0 9',
  ].join('\r\n')
  assert.equal(physicalRoute('192.168.2.21', routes, local)?.index, 5)
  assert.equal(physicalRoute('8.8.8.8', routes, local)?.index, 6)
  for (const host of [
    '10.1.0.1',
    '192.168.2.10',
    '192.168.2.255',
    '172.20.2.1',
    '100.110.1.3',
    '192.168.2.0',
  ])
    assert.equal(physicalRoute(host, routes, local), null, host)
  assert.equal(physicalRoute('8.8.8.8', routes, new Set()), null)
})

test('an isolated turn revalidates the share after confirmation, rejects replay and forgets its direct target on resume', async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kite direct ')))
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const project = join(root, 'work')
  const base = join(root, 'Kite-Isolation')
  const id = 'd86acf3dc6'
  const config = join(base, 'config.json')
  const dir = join(base, 'clones', id)
  mkdirSync(project)
  mkdirSync(dir, { recursive: true })
  const save = (file: string, obj: unknown) =>
    writeFileSync(join(dir, file + '.json'), JSON.stringify(obj))
  save('config', {})
  save('clone', { id, name: 'WorkA', single_account: true })
  save('account-space', { version: 1, subject: '1'.repeat(64) })
  save('claude-accounts', { accounts: [{ id: 'a'.repeat(24), number: 1, status: 'ready' }] })
  let paused = false,
    mode = 'deny',
    started = 0,
    asked = 0,
    ran = 0
  const bridge = new Bridge({
    profile: config,
    collection: root,
    cli: join(dir, 'config.json'),
    runtime: join(base, 'acp'),
    send: (msg: { method: string; id: string }) => {
      if (msg.method === 'session/request_permission')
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
      network_paused: paused,
      projects: [project],
      workspace: project,
      safety: {
        gate: {
          mode: 'open',
          policy_verified: true,
          until: new Date(Date.now() + 60000).toISOString(),
        },
      },
    }),
    confirm: async () => {
      asked++
      paused = mode === 'pause'
      return mode !== 'deny'
    },
    connect: async ({
      validate,
      signal,
    }: {
      validate: () => Promise<void>
      signal: AbortSignal
    }) => {
      if (mode === 'cancel') {
        await validate()
        await bridge.request('session/cancel', { sessionId })
        assert.equal(signal.aborted, true)
        throw Error('cancelled')
      }
      await validate()
      ran++
      return { text: 'test-only' }
    },
    start: ((_exe: string, args: string[]) => {
      started++
      assert.ok(args.includes('--strict-mcp-config'))
      assert.equal(args.join(' ').includes(address), false)
      const proc = Object.assign(new EventEmitter(), {
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        kill: () => queueMicrotask(() => proc.emit('close', 1)),
      })
      let replies = 0
      const reply = (message: unknown) =>
        queueMicrotask(() => proc.stdout.write(JSON.stringify(message) + '\n'))
      const done = () => {
        reply({ type: 'result', subtype: 'success', result: 'done' })
        queueMicrotask(() => proc.emit('close', 0))
      }
      const trigger = () =>
        reply({
          type: 'control_request',
          request_id: 'key',
          request: {
            subtype: 'mcp_message',
            server_name: 'kite_direct',
            message: {
              id: 1,
              jsonrpc: '2.0',
              method: 'tools/call',
              params: { name: 'exec', arguments: { command: 'pwd' } },
            },
          },
        })
      proc.stdin.on('data', (data) => {
        const row = JSON.parse(String(data))
        if (row.type === 'control_request') {
          assert.notEqual(mode, 'off')
          assert.deepEqual(row.request.sdkMcpServers, ['kite_direct'])
          reply({
            type: 'control_response',
            response: { request_id: row.request_id, subtype: 'success' },
          })
        } else if (row.type === 'user') {
          if (mode === 'off') done()
          else trigger()
        } else {
          const result = row.response.response.mcp_response.result
          assert.equal(result.isError, mode !== 'allow' || replies > 0)
          if (mode === 'allow' && replies++ === 0) trigger()
          else done()
        }
      })
      return proc
    }) as unknown as typeof import('node:child_process').spawn,
  })
  const result = await bridge.request('session/new', { cwd: project })
  assert.ok('sessionId' in result)
  const { sessionId } = result
  await bridge.request('session/set_config_option', {
    sessionId,
    configId: 'cage-environment',
    value: choices(config)[0].value,
  })
  const prompt = (text: string) =>
    bridge.request('session/prompt', { sessionId, prompt: [{ type: 'text', text }] })
  await prompt('/direct-ssh ' + address)
  assert.equal(started, 0)
  for (mode of ['deny', 'pause', 'allow']) {
    paused = false
    await prompt('test')
  }
  assert.equal(asked, 3)
  assert.equal(ran, 1)
  assert.equal(started, 3)
  mode = 'cancel'
  assert.deepEqual(await prompt('cancel'), { stopReason: 'cancelled' })
  assert.equal(ran, 1)
  await bridge.request('session/close', { sessionId })
  await bridge.request('session/resume', { sessionId, cwd: project })
  mode = 'off'
  await prompt('local')
  assert.equal(started, 5)
  assert.equal(asked, 4)
  assert.equal(ran, 1)
})
