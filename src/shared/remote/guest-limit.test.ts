// Huli: what a guest held to one folder, or to watching, may ask of the computer. A limit that does
// not read never widens, and whatever is not named is refused.

import { describe, expect, it } from 'vitest'
import { ISOLATION_AGENT_ID } from '../isolation'
import { parseDeviceGuest } from './device'
import {
  inFolderOf,
  isGuestFolder,
  limitAllows,
  limitAllowsAdmin,
  limitAllowsRemote,
  limitAllowsSession,
  limitHears,
  parseGuestLimit,
  sameFolder,
  sameLimit,
  withinLimit,
  type GuestLimit,
} from './guest-limit'

const VM = `cage-${'a'.repeat(24)}`
const OTHER_VM = `cage-${'b'.repeat(24)}`
const PATH = 'E:\\lab\\paper'
const folder: GuestLimit = { kind: 'folder', path: PATH, environment: VM }
const watch: GuestLimit = { kind: 'watch' }
const text = [{ type: 'text', text: 'hi' }]

describe('Huli: a guest’s folder', () => {
  it('is one folder however Windows spells it, and holds what lies in it alone', () => {
    for (const same of ['e:/LAB/paper', 'E:\\lab\\paper\\']) {
      expect(sameFolder(same, PATH), same).toBe(true)
    }
    for (const inside of [PATH, 'e:/lab/paper/a/b.md']) {
      expect(inFolderOf(inside, PATH), inside).toBe(true)
    }
    for (const outside of [
      'E:\\lab',
      'E:\\lab\\paper2',
      'E:\\lab\\paper\\..\\secret',
      'E:\\lab\\paper\\.\\..\\secret',
      'lab\\paper',
      '/lab/paper',
      null,
      7,
    ]) {
      expect(inFolderOf(outside, PATH), String(outside)).toBe(false)
      expect(sameFolder(outside, PATH), String(outside)).toBe(false)
    }
    // Elsewhere two spellings are two folders.
    expect(sameFolder('/Lab', '/lab')).toBe(false)
    expect(inFolderOf('/lab/x', '/lab/')).toBe(true)
  })

  it('is no disk, no root and no relative path', () => {
    for (const bad of ['', 'E:\\', 'e:', '/', 'paper', '..\\x', 'E:\\a\\..', 'E:\\a\n', null, {}]) {
      expect(isGuestFolder(bad), JSON.stringify(bad)).toBe(false)
    }
    for (const good of [PATH, '/home/me/lab', '\\\\nas\\share\\lab']) {
      expect(isGuestFolder(good), good).toBe(true)
    }
  })
})

describe('Huli: a guest’s limit', () => {
  it('reads what was kept, and nothing that does not say all of it', () => {
    expect(parseGuestLimit(folder)).toEqual(folder)
    expect(parseGuestLimit({ ...watch, path: 'x' })).toEqual(watch)
    for (const bad of [
      null,
      'watch',
      [],
      {},
      { kind: 'full' },
      { ...folder, path: 'E:\\' },
      { ...folder, environment: 'default' },
      { ...folder, environment: 'cage-default' },
      { kind: 'folder', path: PATH },
    ]) {
      expect(parseGuestLimit(bad), JSON.stringify(bad)).toBeNull()
    }
  })

  it('holds a guest whose limit does not read to less, never to nothing', () => {
    const guest = { id: 'labmate-account', name: 'labmate' }
    expect(parseDeviceGuest(guest)).toEqual(guest)
    expect(parseDeviceGuest({ ...guest, limit: folder })).toEqual({ ...guest, limit: folder })
    const read = parseDeviceGuest({ ...guest, limit: { kind: 'later' } })
    expect(read === null || read.limit?.kind === 'watch').toBe(true)
  })

  it('tells its own sessions by the folder and the VM both', () => {
    const own = { path: 'e:/lab/paper', environment: VM }
    expect(withinLimit(own, folder)).toBe(true)
    expect(withinLimit({ ...own, environment: OTHER_VM }, folder)).toBe(false)
    expect(withinLimit({ ...own, path: 'E:\\lab' }, folder)).toBe(false)
    expect(withinLimit(null, folder)).toBe(false)
    expect(withinLimit(own, watch)).toBe(false)
    expect(sameLimit(folder, { ...folder })).toBe(true)
    expect(sameLimit(folder, { ...folder, environment: OTHER_VM })).toBe(false)
    expect(sameLimit(folder, watch)).toBe(false)
    expect(sameLimit(undefined, undefined)).toBe(true)
    expect(sameLimit(undefined, watch)).toBe(false)
  })
})

describe('Huli: what a guest held to a folder may ask', () => {
  const asks = (method: string, params: object = {}) => limitAllows(folder, method, params, false)
  const start = {
    agentId: ISOLATION_AGENT_ID,
    projectPath: PATH,
    projectOwner: 'project',
    options: { 'cage-environment': VM, model: 'opus' },
    prompt: text,
    requestId: 'r',
  }

  it('starts a session in its VM and its folder, and no other', () => {
    expect(asks('sessions.create', start)).toBe(true)
    expect(asks('sessions.create', { ...start, options: undefined })).toBe(true)
    const prepare = { ...start, prompt: undefined, requestId: undefined }
    expect(asks('sessions.prepare', prepare)).toBe(true)
    for (const more of [
      { agentId: 'claude-code' },
      { projectPath: 'E:\\lab' },
      { projectPath: 'E:\\lab\\paper\\..\\..' },
      { projectPath: undefined },
      { options: { 'cage-environment': OTHER_VM } },
      { options: { 'cage-environment': 'default' } },
      { profileId: 'p1' },
      { worktree: { branch: 'x' } },
      { parentId: 's' },
      { startedBy: 's' },
      { mode: 'bypassPermissions' },
      { somethingAddedLater: true },
      { prompt: [...text, { type: 'ref', ref: { kind: 'terminal' } }] },
    ]) {
      const params = { ...start, ...more }
      expect(asks('sessions.create', params), JSON.stringify(more)).toBe(false)
    }
    // An attachment said to be sent before is taken as it stands, whatever file it names.
    const sent = { type: 'ref', ref: { kind: 'file', attachment: { sent: 'C:\\secret' } } }
    expect(asks('sessions.create', { ...start, prompt: [sent] })).toBe(false)
  })

  it('reads its folder, and none beside it', () => {
    for (const method of ['files.list', 'files.read', 'files.search', 'files.readBytes']) {
      expect(asks(method, { projectPath: PATH, path: 'a.md' }), method).toBe(true)
      expect(asks(method, { projectPath: 'E:\\lab', path: 'a.md' }), method).toBe(false)
      expect(asks(method, { path: 'a.md' }), method).toBe(false)
    }
    // With a session it would read what the agent keeps outside the folder.
    expect(asks('files.readBytes', { projectPath: PATH, path: 'a', sessionId: 's' })).toBe(false)
    expect(asks('attachments.add', { source: { bytes: 'x' } })).toBe(true)
    expect(asks('attachments.add', { source: { projectPath: PATH, path: 'a.md' } })).toBe(true)
    for (const source of [
      { filePath: 'C:\\secret' },
      { folderPath: 'C:\\' },
      { grantId: 'g' },
      { projectPath: 'E:\\lab', path: 'a.md' },
      { bytes: 'x', filePath: 'C:\\secret' },
      null,
    ]) {
      expect(asks('attachments.add', { source }), JSON.stringify(source)).toBe(false)
    }
  })

  it('is refused the computer’s own, and whatever is added later', () => {
    for (const method of [
      'files.write',
      'files.delete',
      'files.reveal',
      'git.status',
      'git.commitChanges',
      'terminal.open',
      'projects.add',
      'projects.create',
      'agents.setApiKey',
      'agents.refreshOptions',
      'agents.reloadEnvironment',
      'providers.list',
      'memory.list',
      'market.addMcp',
      'routines.list',
      'tasks.start',
      'worktrees.list',
      'recycleBin.list',
      'ssh.listLeases',
      'sessions.importScan',
      'somethingAddedLater',
      'constructor',
      'toString',
    ]) {
      expect(asks(method, { projectPath: PATH }), method).toBe(false)
      expect(limitAllows(watch, method, { projectPath: PATH }, false), method).toBe(false)
    }
    // A draft that names no VM yet starts in the guest's own; the agent host puts it in.
    for (const environment of [undefined, 'cage-default', VM, OTHER_VM]) {
      const draft = {
        agentId: ISOLATION_AGENT_ID,
        projectPath: PATH,
        options: { 'cage-environment': environment },
      }
      expect(limitAllows(folder, 'sessions.prepare', draft, false)).toBe(environment !== OTHER_VM)
    }
    for (const params of ['x', 7, [1]]) {
      expect(limitAllows(folder, 'sessions.list', params, false)).toBe(false)
    }
  })

  it('works in its own sessions without leaving the VM', () => {
    const may = (method: string, params: object = {}) =>
      limitAllowsSession(folder, 'own', method, { sessionId: 's', ...params })
    for (const method of ['sessions.prompt', 'sessions.send', 'sessions.queue']) {
      expect(may(method, { content: text }), method).toBe(true)
      expect(may(method, { content: text, unarchive: true }), method).toBe(true)
      expect(may(method, { content: text, agentId: 'claude-code' }), method).toBe(false)
      const session = [{ type: 'ref', ref: { kind: 'session', sessionId: 'other' } }]
      expect(may(method, { content: session }), method).toBe(false)
    }
    expect(may('sessions.rename', { title: 'x' })).toBe(true)
    expect(may('permissions.respond', { requestId: 'r', optionId: 'allow' })).toBe(true)
    expect(may('sessions.setConfigOption', { optionId: 'model', value: 'opus' })).toBe(true)
    expect(may('sessions.setConfigOption', { optionId: 'cage-environment', value: VM })).toBe(true)
    expect(may('files.read', { projectPath: PATH, path: 'a.md' })).toBe(true)
    expect(may('sessions.retry', { startOver: true })).toBe(true)
    // In one shared with it, only as sending again would.
    const shared = (method: string, params: object = {}) =>
      limitAllowsSession(folder, 'send', method, { sessionId: 's', ...params })
    expect(shared('sessions.retry')).toBe(true)
    expect(shared('sessions.retry', { startOver: true })).toBe(false)
    expect(shared('sessions.send', { content: text })).toBe(true)
    expect(shared('sessions.send', { content: text, unarchive: true })).toBe(false)
    expect(shared('sessions.goalAction', { action: 'pause' })).toBe(false)
    expect(limitAllowsSession(folder, 'view', 'sessions.retry', { sessionId: 's' })).toBe(false)
    for (const [method, params] of [
      ['sessions.setConfigOption', { optionId: 'cage-environment', value: OTHER_VM }],
      ['sessions.prompt', { content: text, agentId: 'claude-code' }],
      ['sessions.retry', { agentId: 'claude-code' }],
      ['sessions.switchAgent', { agentId: 'claude-code' }],
      ['sessions.isolationAccess', {}],
      ['sessions.isolationConnect', {}],
      ['sessions.runCommand', { command: 'dir' }],
      ['sessions.fork', {}],
      ['sessions.editMessage', {}],
      ['sessions.rewind', {}],
      ['sessions.regenerateTitle', {}],
      ['sessions.share', {}],
      ['files.read', { projectPath: 'E:\\lab', path: 'a.md' }],
      ['git.status', { projectPath: PATH }],
      ['terminal.open', {}],
      ['somethingAddedLater', {}],
    ] as const) {
      expect(may(method, params), method).toBe(false)
    }
  })
})

describe('Huli: what a guest who only watches may ask', () => {
  it('reads what is shared, and starts, sends and answers nothing', () => {
    const may = (method: string, access: 'view' | 'send' = 'view') =>
      limitAllowsSession(watch, access, method, { sessionId: 's', content: text })
    for (const method of ['sessions.open', 'sessions.page', 'sessions.blob', 'sessions.watch']) {
      expect(may(method), method).toBe(true)
    }
    for (const method of ['sessions.prompt', 'sessions.cancel', 'permissions.respond']) {
      expect(may(method), method).toBe(false)
      expect(limitAllows(watch, method, { sessionId: 's', content: text }, true)).toBe(false)
    }
    for (const method of ['sessions.create', 'files.list', 'files.read', 'attachments.add']) {
      expect(limitAllows(watch, method, { projectPath: PATH }, false), method).toBe(false)
    }
    for (const method of ['sessions.list', 'sessions.search', 'artifacts.read', 'agents.list']) {
      expect(limitAllows(watch, method, {}, false), method).toBe(true)
    }
  })
})

it('Huli: keeps terminals, devices and the owner’s settings from a limited guest', () => {
  expect(limitAllowsRemote('media.read')).toBe(true)
  for (const method of ['terminal.open', 'mobileDevices.list', 'ports.open', 'files.readAny']) {
    expect(limitAllowsRemote(method), method).toBe(false)
  }
  expect(limitAllowsAdmin('host.info')).toBe(true)
  for (const method of ['settings.get', 'settings.update', 'host.load', 'artifacts.thumbnail']) {
    expect(limitAllowsAdmin(method), method).toBe(false)
  }
  expect(limitHears('agent.status')).toBe(true)
  for (const type of ['settings.changed', 'ssh.leases', 'task.changed', 'somethingAddedLater']) {
    expect(limitHears(type), type).toBe(false)
  }
})
