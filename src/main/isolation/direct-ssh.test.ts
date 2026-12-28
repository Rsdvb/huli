import assert from 'node:assert/strict'
import { test } from 'vitest'
import { EventEmitter } from 'node:events'
import { Duplex, PassThrough, Transform } from 'node:stream'
import type { Socket } from 'node:net'
import { createHash } from 'node:crypto'
import { AgentProtocol, Server, utils, type ParsedKey } from 'ssh2'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { guestCommand, signerArgs } from '../../../tools/isolation/guest-ssh.mjs'
import {
  configTargets,
  hostArgs,
  pickerRows,
  pickedTarget,
} from '../../../tools/isolation/host-ssh.mjs'
import { Bridge, choices, promptContent } from '../../../tools/isolation/adapter.mjs'
import {
  parseAccess,
  parseTarget,
  physicalRoute,
  directCommand,
  isTailAddress,
  tailPeer,
  selectTailRoute,
  watchTailRoute,
  directRequest,
} from '../../../tools/isolation/direct-ssh.mjs'

test('Mac SSH uses a fixed helper and a single explicit local identity in paths with spaces', () => {
  const client = { alias: 'test', user: 'ops', host: '192.168.33.20', port: 22, key: 'id_ed25519' }
  const route = { index: 3, source: '192.168.33.10' }
  const args = hostArgs(client, route, 'pwd', '/Users/Test User/.ssh', 'darwin')
  assert.ok(args.includes('IdentityFile="/Users/Test User/.ssh/id_ed25519"'))
  assert.ok(
    args.includes('ProxyCommand=./kite-platform --ssh-link 3 192.168.33.10 192.168.33.20 22'),
  )
  assert.ok(args.includes('ForwardAgent=no') && args.includes('StrictHostKeyChecking=yes'))
  assert.deepEqual(args.slice(-3), ['--', 'ops@192.168.33.20', 'pwd'])
  for (const path of [
    '/Users/test/../.ssh',
    '/Users/test/.ssh/a',
    'Users/test/.ssh',
    '/Users/test%h/.ssh',
    'C:/Users/test/.ssh',
  ])
    assert.throws(() => hostArgs(client, route, 'pwd', path, 'darwin'))
})
const address = 'ops@192.168.33.20:2222'
const target = { user: 'ops', host: '192.168.33.20', port: 2222, key: 'id_ed25519' }
test('only an explicit unicast IPv4 destination and a single guest identity name are accepted', () => {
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
  const host = { ...rpc, params: { ...rpc.params, name: 'windows' } }
  const local = { ssh: false, windows: true }
  assert.ok('error' in (await directRequest(host, allow, send)))
  assert.ok('error' in (await directRequest(rpc, allow, send, local)))
  assert.equal(calls, 0)
  const allowed = await directRequest(rpc, allow, send)
  assert.ok('result' in allowed)
  assert.equal(allowed.result.content[0].text, 'ok')
  assert.equal(calls, 1)
})

test('attachment bytes stay in the VM protocol and cannot select local files or options', () => {
  const file = (uri: string, blob = 'AABh') => ({ type: 'resource', resource: { uri, blob } })
  const content = promptContent([
    file('kite-file:///%2E%2E%2FReport%201.pdf'),
    { type: 'resource', resource: { uri: 'file:///outside', text: '/access' } },
  ])
  assert.deepEqual(content, [
    { type: 'file', name: '.._Report_1.pdf', data: 'AABh' },
    { type: 'text', text: '[User attachment]\n/access' },
  ])
  for (const bad of [
    file('file:///x'),
    file('kite-file:///x', '**'),
    file('kite-file:///%'),
    { type: 'resource_link', uri: 'https://example.org/x' },
    { type: 'image', data: 'AAAA', mimeType: 'image/png' },
  ])
    assert.throws(() => promptContent([bad]))
})

test('remembered local access follows a single clone, account and project, with an exact SSH selection', async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kite grants ')))
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const profile = join(root, 'Kite-Isolation', 'config.json')
  const runtime = join(root, 'Kite-Isolation', 'acp')
  const id = 'd86acf3dc6'
  const dir = join(root, 'Kite-Isolation', 'clones', id)
  const project = join(root, 'work'),
    other = join(root, 'other')
  mkdirSync(project)
  mkdirSync(other)
  mkdirSync(dir, { recursive: true })
  const save = (file: string, obj: unknown) =>
    writeFileSync(join(dir, file + '.json'), JSON.stringify(obj))
  save('config', {})
  save('clone', { id, name: 'WorkA', single_account: true })
  save('account-space', { version: 1, subject: '1'.repeat(64) })
  save('claude-accounts', { accounts: [{ id: 'a'.repeat(24), number: 1, status: 'ready' }] })
  const ticket = 'A'.repeat(48)
  let chosen = '',
    authScope = '',
    last = ''
  const bridge = new Bridge({
    hostAvailable: true,
    cli: join(dir, 'config.json'),
    profile,
    runtime,
    collection: root,
    send: (msg: { params: { update: { content?: { text: string } } } }) => {
      const content = msg.params.update.content
      if (content) last = content.text
    },
    authorize: async ({ scope, target }: { scope: string; target: string }) => {
      chosen = target
      authScope = scope
      return {
        vm: true,
        ssh: true,
        windows: true,
        browser: true,
        apps: '*',
        strict: false,
        ticket,
        target,
      }
    },
    unseal: async (input: { ticket: string; scope: string }) => {
      assert.equal(input.ticket, ticket)
      assert.equal(input.scope, authScope)
      return {
        vm: true,
        ssh: true,
        windows: true,
        browser: true,
        apps: '*',
        ticket,
        target: chosen,
      }
    },
  })
  const open = async (cwd: string) => {
    const { sessionId } = await bridge.request('session/new', { cwd })
    await bridge.request('session/set_config_option', {
      sessionId,
      configId: 'cage-environment',
      value: choices(profile)[0].value,
    })
    return async (text: string) => {
      last = ''
      await bridge.request('session/prompt', { sessionId, prompt: [{ type: 'text', text }] })
      return last
    }
  }
  const one = await open(project)
  await one('/direct-ssh ' + address)
  assert.match(await one('/access'), /Windows|Mac/)
  const two = await open(project)
  assert.match(await two('/access status'), /(Windows|Mac).*本机浏览器.*全部本机软件/)
  assert.doesNotMatch(last, /当前 SSH/)
  await two('/direct-ssh ops@192.168.1.219')
  assert.doesNotMatch(await two('/access status'), /当前 SSH/)
  await two('/direct-ssh ' + address)
  assert.match(await two('/access status'), /当前 SSH/)
  assert.doesNotMatch(await (await open(other))('/access status'), /Windows|Mac/)
  save('account-space', { version: 1, subject: '2'.repeat(64) })
  assert.doesNotMatch(await two('/access status'), /Windows|Mac/)
  save('account-space', { version: 1, subject: '1'.repeat(64) })
  await one('/access off')
  assert.doesNotMatch(await two('/access status'), /Windows|Mac/)
  bridge.close()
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
  assert.equal(physicalRoute('100.64.2.3', routes, local), null)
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
  let picks = 0
  let paused = false,
    mode = 'deny',
    started = 0,
    asked = 0,
    ran = 0
  const bridge = new Bridge({
    hostAvailable: true,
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
    pick: async () => {
      picks++
      return { target: { ...target, alias: 'build' }, stamp: 'test', route: undefined }
    },
    confirm: async (input: unknown) => {
      const { guestEnv } = input as { guestEnv: Record<string, string> }
      assert.equal(guestEnv.CLAUDE_CAGE_CONFIG, join(dir, 'config.json'))
      assert.equal(guestEnv.SSH_AUTH_SOCK, undefined)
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
      assert.equal(args[args.indexOf('--permission-mode') + 1], mode === 'off' ? 'default' : 'auto')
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
        if (['apply_flag_settings', 'get_context_usage'].includes(row.request?.subtype)) return
        if (row.type === 'control_request') {
          assert.deepEqual(row.request.sdkMcpServers, mode === 'off' ? [] : ['kite_direct'])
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
  const params = { sessionId, choice: choices(config)[0].value }
  const view = await bridge.request('_kite/isolation/access', params)
  assert.ok('revision' in view)
  await bridge.request('_kite/isolation/access', {
    ...params,
    change: {
      revision: view.revision,
      flags: 0,
      autoReview: true,
      apps: [],
      all: false,
      target: '',
      remember: false,
    },
  })
  await prompt('/host-ssh')
  assert.equal(picks, 1)
  assert.equal(started, 0)
  await prompt('/host-ssh off')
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

test('only the selected VM has the identity and known_hosts, with no host path, key transfer, or remote command', () => {
  const args = signerArgs(target)
  assert.deepEqual(args.slice(0, 7), [
    'run',
    '--workdir',
    '/',
    '/usr/bin/env',
    '-i',
    'PATH=/usr/bin:/bin',
    '/usr/bin/ssh-agent',
  ])
  assert.deepEqual(args.slice(-2), ['id_ed25519', '[192.168.33.20]:2222'])
  assert.ok(args.at(-3)?.includes('/usr/bin/ssh-keygen'))
  assert.ok(args.at(-3)?.includes('/usr/bin/ssh-add'))
  for (const invalid of ['../private', 'C:\\Windows\\file', '/tmp/key', '.', 'x\nid', '-X'])
    assert.throws(() => signerArgs({ ...target, key: invalid }))
})

test('Tailscale requires an active peer endpoint, keeps the same device, and never falls back to the default route', async () => {
  const host = '100.64.2.3',
    source = '100.127.255.18'
  const local = new Set([source])
  const peer = {
    ID: 'other',
    Online: true,
    InNetworkMap: true,
    TailscaleIPs: [host],
    Active: true,
    CurAddr: '192.168.2.88:41641',
    Relay: 'sfo',
    PeerRelay: '',
  }
  const state = {
    BackendState: 'Running',
    Self: { TailscaleIPs: [source], ID: 'me' },
    Peer: { key: peer },
  }
  assert.equal(parseTarget('user@' + host)?.host, host)
  for (const ip of ['100.64.0.0', '100.127.255.255']) assert.equal(isTailAddress(ip), true)
  for (const ip of ['100.63.255.255', '100.128.0.0', '10.0.1.1'])
    assert.equal(isTailAddress(ip), false)
  assert.equal(tailPeer(state, host, new Set()), null)
  assert.equal(tailPeer(state, source, local), null)
  assert.equal(tailPeer({ ...state, BackendState: 'Stopped' }, host, local), null)
  assert.equal(tailPeer({ ...state, Peer: { key: peer, mirror: peer } }, host, local), null)
  const route = tailPeer(state, host, local)
  assert.ok(route?.direct)
  for (const patch of [
    { Active: false },
    { CurAddr: '' },
    { Online: false },
    { PeerRelay: 'peer' },
    { InNetworkMap: false },
  ]) {
    const result = tailPeer({ ...state, Peer: { key: { ...peer, ...patch } } }, host, local)
    assert.ok(!result?.direct)
  }
  const idle = { ...route, direct: false }
  let probes = 0
  const probe = async () => {
    probes++
    return ''
  }
  const opts = { signal: new AbortController().signal }
  assert.equal(await selectTailRoute(host, opts, async () => null, probe), null)
  assert.equal(probes, 0)
  assert.equal(await selectTailRoute(host, opts, async () => idle, probe), null)
  for (const after of [route, { ...route, peer: 'reassigned' }]) {
    let first = true
    const result = await selectTailRoute(
      host,
      opts,
      async () => {
        if (first) {
          first = false
          return idle
        }
        return after
      },
      probe,
    )
    assert.equal(result, after === route ? route : null)
  }
  assert.equal(probes, 3)
  assert.equal(
    await selectTailRoute(host, opts, async () => route, probe, { ...route, peer: 'changed' }),
    null,
  )
  assert.equal(await selectTailRoute(host, opts, async () => route, probe, route), route)
  for (const after of [
    null,
    idle,
    { ...route, source: '100.64.1.2' },
    { ...route, self: 'changed' },
  ]) {
    let lost = 0,
      first = true
    const monitor = watchTailRoute(
      route,
      opts,
      () => {
        lost++
      },
      async () => {
        if (first) {
          first = false
          return route
        }
        return after
      },
    )
    await monitor.check()
    await assert.rejects(monitor.check())
    assert.equal(lost, 1)
    monitor.close()
  }
})

// In-memory SSH server and guest signer. Neither side can contact a real host.
test('only the pinned server can obtain a guest signature and execute the approved command', async (t) => {
  const host = utils.generateKeyPairSync('ed25519')
  const key = utils.parseKey(utils.generateKeyPairSync('ed25519').private) as ParsedKey
  const pin = createHash('sha256')
    .update((utils.parseKey(host.public) as ParsedKey).getPublicSSH())
    .digest('hex')
  let signatures = 0,
    executions = 0
  for (const testCase of ['success', 'wrong host', 'no key', 'route lost']) {
    // SSH packet handling assumes socket writes do not synchronously re-enter the peer.
    const wire = () =>
      new Transform({
        transform(data, _encoding, done) {
          const copy = Buffer.from(data)
          setImmediate(() => done(null, copy))
        },
      })
    const forward = wire(),
      back = wire()
    const local = Duplex.from({ readable: back, writable: forward }),
      remote = Duplex.from({ readable: forward, writable: back })
    const server = new Server({ hostKeys: [host.private] }, (client) => {
      client.on('error', () => {})
      client.on('authentication', (auth) => {
        if (auth.method !== 'publickey' || !auth.key.data.equals(key.getPublicSSH()))
          return auth.reject()
        if (auth.signature && (!auth.blob || !key.verify(auth.blob, auth.signature)))
          return auth.reject()
        auth.accept()
      })
      client.on('ready', () =>
        client.on('session', (accept) =>
          accept().on('exec', (accept, _reject, info) => {
            executions++
            assert.equal(info.command, 'pwd')
            const channel = accept()
            channel.write('approved')
            channel.exit(0)
            channel.end()
          }),
        ),
      )
    })
    t.onTestFinished(() => {
      local.destroy()
      remote.destroy()
      server.close()
    })
    const protocol = new AgentProtocol(false)
    const stdin = new PassThrough(),
      stdout = new PassThrough()
    const signer = Object.assign(new EventEmitter(), { stdin, stdout })
    stdin.on('data', (data) => protocol.write(Buffer.from(String(data).trim(), 'base64')))
    protocol.on('data', (data: Buffer) => stdout.write(data.toString('base64') + '\n'))
    protocol.on('identities', (req) =>
      protocol.getIdentitiesReply(req, testCase === 'no key' ? [] : [key]),
    )
    protocol.on('sign', (req, _pub, data) => {
      signatures++
      protocol.signReply(req, key.sign(data))
    })
    let checks = 0
    const result = await guestCommand({
      target,
      command: 'pwd',
      signal: AbortSignal.timeout(3000),
      signerProcess: () => {
        const fingerprint = testCase === 'wrong host' ? '0'.repeat(64) : pin
        queueMicrotask(() => stdout.write('guest-pins ' + fingerprint + '\n'))
        return signer
      },
      openLink: () => {
        server.injectSocket(remote as Socket)
        return local
      },
      checkRoute: async () => {
        checks++
        if (testCase === 'route lost' && checks > 1) throw Error('lost')
      },
    })
    if (testCase === 'success') assert.deepEqual(result, { text: 'approved' })
    else assert.ok((result as { failed: boolean }).failed)
    assert.equal(executions, 1, testCase)
    assert.equal(signatures, testCase === 'route lost' ? 2 : 1, testCase)
  }
})

test('host aliases do not run config directives or silently drop a jump host', () => {
  const block =
    'Host build\n HostName 192.168.33.20\n User ops\n Port 2222\n IdentityFile ~/.ssh/id_ed25519\n'
  const [item] = configTargets(block)
  assert.deepEqual(item, { ...target, alias: 'build' })
  for (const extra of [
    'ProxyJump jump',
    'ProxyCommand cmd',
    'Match all',
    'Include secrets',
    'LocalCommand id',
    'ForwardAgent yes',
    'HostName 8.8.8.8',
    'IdentityFile ~/.ssh/second',
    'Host *\n ProxyJump jump',
  ]) {
    assert.deepEqual(configTargets(block + extra), [])
  }
  for (const key of ['../file', '/tmp/id', '~/.ssh/../id', '~/.ssh/start -oProxyCommand=x']) {
    assert.deepEqual(configTargets(block.replace('~/.ssh/id_ed25519', key)), [])
  }
  assert.deepEqual(configTargets(block + block), [])
  assert.deepEqual(configTargets(block.replace('192.168.33.20', '127.0.0.1')), [])
  const args = hostArgs(
    item,
    { index: 3, source: '192.168.33.10' },
    'whoami',
    'C:/Users/Test User/.ssh',
  )
  for (const flag of [
    'StrictHostKeyChecking=yes',
    'IdentityAgent=none',
    'IdentitiesOnly=yes',
    'BatchMode=yes',
    'ForwardAgent=no',
    'ClearAllForwardings=yes',
  ])
    assert.ok(args.includes(flag))
  assert.ok(args.includes('none') && args.includes('-F'))
  assert.deepEqual(args.slice(-3), ['--', 'ops@192.168.33.20', 'whoami'])
  assert.ok(!args.join(' ').includes('build'))
  assert.throws(() =>
    hostArgs(
      { ...item, host: '1.1.1.1 & calc' },
      { index: 3, source: '192.168.33.10' },
      'whoami',
      'C:/test',
    ),
  )
})
test('host picker output references only a displayed row and pins both Tailscale identities', () => {
  const alias = { ...target, alias: 'build' }
  const source = '100.64.0.2',
    host = '100.64.0.8',
    local = new Set([source, '192.168.33.100'])
  const peer = {
    ID: 'peer',
    Online: true,
    InNetworkMap: true,
    TailscaleIPs: [host],
    HostName: 'pc',
  }
  const state = {
    BackendState: 'Running',
    Self: { ID: 'self', TailscaleIPs: [source] },
    Peer: { one: peer },
  }
  const rows = pickerRows([alias, { ...alias, host: source }], state, local)
  assert.equal(rows.length, 2)
  assert.deepEqual(pickedTarget(rows, '0').target, alias)
  const guest = pickedTarget(rows, '1\tops\t22\tid_ed25519')
  assert.deepEqual(guest.target, { ...target, host, port: 22 })
  assert.equal(guest.route.peer, 'peer')
  assert.equal(guest.route.self, 'self')
  for (const bad of [
    '-1',
    '2',
    '1',
    '0\tuser\t22\tid',
    '1\tx@1.2.3.4\t22\tid',
    '1\tuser\t22\t../key',
  ])
    assert.throws(() => pickedTarget(rows, bad))
  assert.equal(pickerRows([], { ...state, Peer: { one: peer, two: peer } }, local).length, 0)
  assert.equal(
    pickerRows([], { ...state, Peer: { one: { ...peer, Online: false } } }, local).length,
    0,
  )
})

test('old grants cannot activate browser or desktop, and app scope cannot go missing', () => {
  const digest = 'b'.repeat(64)
  const old = parseAccess('7 ' + digest)
  assert.equal(old.apps, undefined)
  assert.equal(old.browser, false)
  assert.equal(old.windows, true)
  assert.equal(parseAccess('v2 16 - ' + digest).apps, digest)
  assert.equal(parseAccess('v2 31 ' + digest + ' *').browser, true)
  for (const input of [
    '8 -',
    '31 ' + digest,
    'v2 16 - -',
    'v2 8 - *',
    'v2 32 - -',
    'v2 31 - *',
    'v2 16 - ' + Array(17).fill(digest).join(','),
  ])
    assert.throws(() => parseAccess(input))
})
