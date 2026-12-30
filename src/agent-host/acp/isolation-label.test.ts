import { agent, methods } from '@agentclientprotocol/sdk/unstable'
import { expect, it } from 'vitest'
import type { VmClaudeSettings } from '@shared/claude-subagents'
import { ISOLATION_OWNER } from '@shared/isolation'
import type { AgentDefinition } from '../catalog'
import { inProcessTransport } from './connection'
import { ACP_DRIVER } from './driver'

const quiet = { traffic: () => {}, account: () => {}, ignored: () => {}, log: () => {} }

/** What an agent of the plugin `owner` is told with each of two prompts, the setting changed between. */
async function told(owner: string, guestVms: string[] = [], vmClaude?: () => VmClaudeSettings) {
  const metas: unknown[] = []
  const app = agent({ name: 'Bridge' })
    .onRequest(methods.agent.initialize, () => ({ protocolVersion: 1, agentCapabilities: {} }))
    .onRequest(methods.agent.session.new, () => ({ sessionId: 's' }))
    .onRequest(methods.agent.session.prompt, (ctx) => {
      metas.push(ctx.params._meta)
      return { stopReason: 'end_turn' as const }
    })
  let label: string | null = null
  await ACP_DRIVER.load?.()
  const connection = ACP_DRIVER.connect(inProcessTransport(app), {
    def: {
      id: 'plugin',
      name: 'VM',
      registryId: '',
      plugin: { id: owner, name: 'VM', icon: null },
      launch: { kind: 'node-script', script: 'adapter.mjs' },
      install: { hint: 'detect.hint.pluginAgent', url: '' },
    } as AgentDefinition,
    hooks: quiet,
    env: {},
    platform: 'win32',
    claudeTestEntrypoint: () => label,
    guestVms: () => guestVms,
    ...(vmClaude ? { vmClaude } : {}),
  })
  await connection.initialize('1.0.0')
  const { sessionId } = await connection.newSession('/w', {})
  for (const next of [null, 'kite-dev']) {
    label = next
    await connection.prompt(sessionId, [{ type: 'text', text: 'hi' }])
  }
  return metas
}

it('tells only the built-in isolation adapter what to call Kite, as the setting is then', async () => {
  expect(await told(ISOLATION_OWNER)).toEqual([
    { 'kite/client': 'kettu' },
    { 'kite/client': 'kite-dev' },
  ])
  expect(await told('someoneelse00')).toEqual([undefined, undefined])
})

it('names the VMs guests have to the built-in isolation adapter alone', async () => {
  const vms = [`cage-${'a'.repeat(24)}`]
  expect(await told(ISOLATION_OWNER, vms)).toMatchObject([
    { 'kite/guest-vms': vms },
    { 'kite/guest-vms': vms },
  ])
  expect(await told('someoneelse00', vms)).toEqual([undefined, undefined])
})

it("tells the built-in isolation adapter the owner's Claude Code settings, as they are then", async () => {
  let at = 0
  const settings = () => ({ subagentsAtOnce: ++at })
  expect(await told(ISOLATION_OWNER, [], settings)).toMatchObject([
    { 'kite/claude': { subagentsAtOnce: 1 } },
    { 'kite/claude': { subagentsAtOnce: 2 } },
  ])
  expect(await told('someoneelse00', [], settings)).toEqual([undefined, undefined])
})
