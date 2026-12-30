// Huli: a guest's identity on the way between the hosts, and what a guest may call.

import { describe, expect, it } from 'vitest'
import { otherAccount, parseDeviceGuest, parsePortDevice } from './device'
import { eventSession, guestAllowsAdmin, guestRefusesMethod, sessionsNamed } from './guest'

const ID = '0123456789abcdef0123456789abcdef'

describe('Huli: a guest on the way between the hosts', () => {
  it('keeps a port’s guest, and takes no port whose guest does not read', () => {
    const guest = { id: 'labmate-account', name: 'labmate' }
    expect(parsePortDevice({ id: ID, name: 'iPhone', guest })).toEqual({
      id: ID,
      name: 'iPhone',
      guest,
    })
    expect(parsePortDevice({ id: ID, name: 'iPhone' })?.guest).toBeUndefined()
    for (const bad of [null, 'labmate', { id: 'a b', name: 'x' }, { id: 'x', name: '' }]) {
      expect(parsePortDevice({ id: ID, name: 'iPhone', guest: bad })).toBeNull()
    }
    expect(parseDeviceGuest({ id: 'x', name: 'a\u0007' })).toBeNull()
  })

  it('never counts a guest’s device as another account’s to turn away', () => {
    const guest = { id: 'labmate-account', name: 'labmate' }
    expect(otherAccount({ account: 'labmate-account', guest }, 'owner')).toBe(false)
    expect(otherAccount({ account: 'labmate-account' }, 'owner')).toBe(true)
  })
})

describe('Huli: what a guest may call', () => {
  it('names every session a request does, one level down too', () => {
    expect(
      sessionsNamed({ sessionId: 'a', sessionIds: ['b', 'c'], from: { sessionId: 'd' } }),
    ).toEqual(['a', 'b', 'c', 'd'])
    expect(sessionsNamed({ deep: { deeper: { sessionId: 'x' } } })).toEqual([])
    expect(sessionsNamed(undefined)).toEqual([])
  })

  it('tells which session an event is about', () => {
    expect(eventSession({ type: 'session.removed', sessionId: 's' })).toBe('s')
    expect(eventSession({ type: 'session.summary', summary: { id: 's' } })).toBe('s')
    expect(eventSession({ type: 'session.patches', batch: { sessionId: 's' } })).toBe('s')
    expect(eventSession({ type: 'session.side', summary: { id: 's' } })).toBe('s')
    expect(
      eventSession({ type: 'artifacts.commentBatch', id: 'a', batch: { sessionId: 's' } }),
    ).toBe('s')
    expect(eventSession({ type: 'files.changed', projectPath: '/p' })).toBeNull()
  })

  it('keeps the computer’s settings, sign-ins and sharing the owner’s', () => {
    for (const method of [
      'settings.update',
      'remote.pair',
      'sharing.setAccess',
      'account.attach',
    ]) {
      expect(guestAllowsAdmin(method)).toBe(false)
    }
    expect(guestAllowsAdmin('settings.get')).toBe(true)
    for (const method of [
      'sync.setEnabled',
      'forwards.disconnectAll',
      'updates.runningWork',
      'storage.scan',
      'storage.clean',
    ]) {
      expect(guestAllowsAdmin(method)).toBe(false)
    }
    for (const method of [
      'settings.answerChange',
      'agents.logout',
      'market.connect',
      'bin.empty',
      'fs.read',
      'fs.write',
      'fs.delete',
      'fileAccess.pickFile',
      'sync.now',
      'agents.clearCredentials',
      'sessions.allowProjectConfig',
      'projectConfig.allow',
      'projectConfig.reset',
      'protocolBridge.ensure',
      'projects.createGroup',
      'projects.reorderGroups',
      'bots.deleteRequests',
      'tasks.setAutoPool',
      'agentInbox.list',
      'agentInbox.answer',
      'sessions.trustGeminiFolder',
      'sessions.listArchived',
      'sessions.archivedStats',
      'sessions.setBotWorkVisibility',
      'computer.remoteCall',
      'computer.remoteControl',
      'agentProviders.setOfficialDisabled',
      'providers.refreshModels',
      'market.answerExtensionChange',
      'workflows.plan',
      'roles.listEditable',
      'roles.save',
      'roles.delete',
      'memory.query',
      'memory.get',
      'memory.setProviders',
      'memory.backendStatus',
      'tasks.triggerInput',
      'tasks.completeStep',
      'tasks.retriggerStep',
      'agentInbox.archiveReports',
      'agents.pinModel',
      'plugins.logs',
      'plugins.clearLogs',
      'plugins.pendingProjectAdds',
      'plugins.answerProjectAdd',
      'workflows.cancelPlan',
      'agents.updateGateway',
      'agents.refreshGateway',
      'cards.installFolder',
      'cards.keep',
      'cards.remove',
      'projects.pinGroup',
      'bots.externalConnect',
      'agentInbox.removeSender',
      'migration.scan',
      'migration.apply',
      'migration.cancelApply',
    ]) {
      expect(guestRefusesMethod(method)).toBe(true)
    }
    for (const method of [
      'sessions.prompt',
      'files.read',
      'git.commit',
      'git.stashPush',
      'agents.list',
      'projects.groups',
      'projects.mcp',
      'sessions.sideSteer',
      'sessions.summary',
      'sessions.dismissNotice',
      'plugins.templates',
      'roles.list',
      'git.stashApply',
    ]) {
      expect(guestRefusesMethod(method)).toBe(false)
    }
  })
})
