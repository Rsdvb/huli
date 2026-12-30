import { describe, expect, it } from 'vitest'
import { HOST_METHODS } from '../agent-host'
import { demoAllows, demoAllowsAdmin, demoAllowsRemote, demoTakes } from './demo'

const PROJECT = '/var/lib/kite-demo/demo/project'

describe('Huli: what a device of the review demo computer may ask', () => {
  it('names only methods the agent host has', () => {
    const known = new Set<string>(HOST_METHODS)
    for (const method of HOST_METHODS) {
      if (demoAllows(method, {}, PROJECT)) expect(known.has(method)).toBe(true)
    }
    expect(demoAllows('no.such', {}, PROJECT)).toBe(false)
    expect(demoAllows('constructor', {}, PROJECT)).toBe(false)
    expect(demoAllows('sessions.pageWindow', { sessionId: 's', limit: 20 }, PROJECT)).toBe(true)
  })

  it('refuses whatever runs, installs or changes the computer', () => {
    for (const method of [
      'agents.install',
      'agents.setApiKey',
      'agents.authenticate',
      'environment.installNode',
      'projects.add',
      'projects.create',
      'projects.clone',
      'paths.complete',
      'paths.drives',
      'sessions.runCommand',
      'sessions.terminalCommand',
      'sessions.switchAgent',
      'sessions.mcpAct',
      'sessions.reloadPlugins',
      'sessions.restoreFiles',
      'sessions.handoff',
      'sessions.detach',
      'sessions.import',
      'files.write',
      'files.create',
      'files.delete',
      'files.rename',
      'files.upload',
      'files.readAgentFile',
      'git.push',
      'git.commit',
      'git.createPullRequest',
      'git.pull',
      'git.fetch',
      'git.discardChanges',
      'github.issues',
      'market.addMcp',
      'market.importMcp',
      'market.connect',
      'mcp.retry',
      'plugins.install',
      'plugins.setEnabled',
      'routines.create',
      'routines.runNow',
      'bots.create',
      'tasks.start',
      'workflows.add',
      'computer.takeOver',
      'computer.installElevated',
      'browser.tabs',
      'devices.answerAccess',
      'webReader.install',
      'settings.answerChange',
      'secrets.answer',
      'memory.save',
      'moves.receive',
      'usage.reimport',
      'storage.clearImages',
      'star.add',
      'agents.clearCredentials',
      'git.stashPush',
      'git.stashPop',
      'git.stashDrop',
      'projectConfig.allow',
      'sessions.allowProjectConfig',
      'protocolBridge.ensure',
      'projects.createGroup',
      'projects.detectIcons',
      'sessions.sideSteer',
      'tasks.setAutoPool',
      'bots.deleteRequests',
    ]) {
      expect(HOST_METHODS).toContain(method)
      expect(demoAllows(method, { projectPath: PROJECT }, PROJECT)).toBe(false)
    }
  })

  it('starts sessions of the fake agent in the demo project alone, with nothing more', () => {
    const create = { agentId: 'fake-agent', projectPath: PROJECT }
    expect(demoAllows('sessions.create', create, PROJECT)).toBe(true)
    expect(
      demoAllows(
        'sessions.create',
        { ...create, prompt: [{ type: 'text', text: 'Hi' }], options: { model: 'fast' } },
        PROJECT,
      ),
    ).toBe(true)
    for (const params of [
      { ...create, agentId: 'claude-code' },
      { ...create, projectPath: null },
      { ...create, projectPath: '/etc' },
      { ...create, projectPath: `${PROJECT}/../..` },
      { ...create, worktree: { base: 'main' } },
      { ...create, sandbox: 'none' },
      { ...create, profileId: 'p' },
      { ...create, manager: { approvals: 'user' } },
      { ...create, role: 'r' },
      { ...create, parentId: 's' },
      {
        ...create,
        prompt: [{ type: 'ref', ref: { kind: 'terminal', terminalId: 't', name: 'x' } }],
      },
      null,
      [],
      'sessions',
    ]) {
      expect(demoAllows('sessions.create', params, PROJECT)).toBe(false)
    }
  })

  it('takes messages of text and pictures, never files, terminals or commands', () => {
    const send = (content: unknown) =>
      demoAllows('sessions.prompt', { sessionId: 's', content }, PROJECT)
    expect(send([{ type: 'text', text: 'Hello' }])).toBe(true)
    expect(
      send([{ type: 'ref', ref: { kind: 'image', mimeType: 'image/png', data: 'AA==' } }]),
    ).toBe(true)
    expect(send([{ type: 'ref', ref: { kind: 'attachment', attachment: { id: 'a' } } }])).toBe(true)
    for (const ref of [
      { kind: 'terminal', terminalId: 't', name: 'x' },
      { kind: 'page', tabId: 't', name: 'x' },
      { kind: 'device', deviceId: 'd', name: 'x' },
      { kind: 'session', sessionId: 's', name: 'x' },
      { kind: 'plugin', pluginId: 'p', source: 's', item: 'i', word: 'w', name: 'n' },
      { kind: 'link', uri: 'file:///etc/passwd', name: 'x' },
    ]) {
      expect(send([{ type: 'ref', ref }])).toBe(false)
    }
    expect(send([{ type: 'text', text: '/x', command: { name: 'x' } }])).toBe(false)
    expect(send('Hello')).toBe(false)
    expect(
      demoAllows('sessions.queue', { sessionId: 's', content: [], comments: {} }, PROJECT),
    ).toBe(false)
  })

  it('takes the ids a phone sends with a message and a new session, and nothing beside them', () => {
    const ids = { clientId: 'c1', requestId: 'c1' }
    const message = { sessionId: 's', content: [{ type: 'text', text: 'Hello' }] }
    const create = { agentId: 'fake-agent', projectPath: PROJECT }
    expect(demoAllows('sessions.queue', { ...message, ...ids }, PROJECT)).toBe(true)
    expect(demoAllows('sessions.send', { ...message, ...ids }, PROJECT)).toBe(true)
    expect(demoAllows('sessions.prompt', { ...message, ...ids }, PROJECT)).toBe(true)
    expect(demoAllows('sessions.create', { ...create, ...ids }, PROJECT)).toBe(true)
    for (const extra of [{ requestId: {} }, { clientId: 'x'.repeat(200) }, { worktree: true }]) {
      expect(demoAllows('sessions.queue', { ...message, ...ids, ...extra }, PROJECT)).toBe(false)
      expect(demoAllows('sessions.create', { ...create, ...ids, ...extra }, PROJECT)).toBe(false)
    }
  })

  it('names the methods a phone shows buttons for', () => {
    for (const method of ['sessions.create', 'sessions.queue', 'git.changes', 'settings.get']) {
      expect(demoTakes(method), method).toBe(true)
    }
    for (const method of ['routines.list', 'usage.summary', 'terminals.list', 'git.commit']) {
      expect(demoTakes(method), method).toBe(false)
    }
  })

  it('reads files of the demo project alone', () => {
    for (const method of ['files.list', 'files.read', 'files.readBytes', 'git.status']) {
      expect(demoAllows(method, { projectPath: PROJECT, path: 'README.md' }, PROJECT)).toBe(true)
      expect(demoAllows(method, { projectPath: '/', path: 'etc/passwd' }, PROJECT)).toBe(false)
      expect(demoAllows(method, { path: '/etc/passwd' }, PROJECT)).toBe(false)
    }
    expect(demoAllows('files.readBytes', { sessionId: 's', path: '/etc/passwd' }, PROJECT)).toBe(
      false,
    )
  })

  it('attaches what the device sent, or a file of the demo project', () => {
    const add = (source: unknown) => demoAllows('attachments.add', { source, thumb: null }, PROJECT)
    expect(add({ bytes: { $stream: 1 }, mimeType: 'image/png', name: 'a.png' })).toBe(true)
    expect(add({ projectPath: PROJECT, path: 'README.md' })).toBe(true)
    expect(add({ projectPath: '/', path: 'etc/passwd' })).toBe(false)
    expect(add({ grantId: 'g' })).toBe(false)
    expect(add({ folderPath: '/' })).toBe(false)
    expect(add({ filePath: '/etc/passwd' })).toBe(false)
    expect(add(null)).toBe(false)
  })

  it('lets a device read the host, never change it', () => {
    for (const method of ['settings.get', 'host.info', 'themes.get']) {
      expect(demoAllowsAdmin(method)).toBe(true)
    }
    for (const method of [
      'settings.update',
      'settings.addAgent',
      'settings.setShellPath',
      'marketplace.setKeys',
      'remote.status',
      'storage.scan',
      'storage.clean',
      'remote.pair',
      'remote.removeDevice',
      'remote.reset',
      'remote.useOwnRelay',
      'remote.addReverseHost',
      'host.restart',
      'updates.download',
      'updates.restart',
      'themes.add',
      'sharing.publish',
      'diagnostics.startRecording',
      'host.report',
    ]) {
      expect(demoAllowsAdmin(method)).toBe(false)
    }
  })

  it('refuses terminals, devices, port forwards and previews', () => {
    expect(demoAllowsRemote('media.read')).toBe(true)
    expect(demoAllowsRemote('notifications.set')).toBe(true)
    for (const method of [
      'terminals.create',
      'terminals.list',
      'devices.list',
      'ports.list',
      'ports.forward',
      'preview.open',
      'artifacts.openFrame',
    ]) {
      expect(demoAllowsRemote(method)).toBe(false)
    }
  })
})
