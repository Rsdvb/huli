import { afterEach, expect, it, vi } from 'vitest'
import type { ThreadEntry, UserContent } from '@shared/thread'
import { startTestHost, type TestHost } from '../testing/harness'

// A host starts and runs two sessions; a busy machine takes longer than 5 s.
vi.setConfig({ testTimeout: 60_000 })

const hosts: TestHost[] = []

afterEach(async () => {
  for (const host of hosts.splice(0)) await host.stop()
})

const attachmentsOf = (content: readonly UserContent[]) =>
  content.flatMap((item) =>
    item.type === 'ref' && item.ref.kind === 'attachment' ? [item.ref.attachment] : [],
  )

it('gives a sent message again for another session, its attachments with it', async () => {
  const host = await startTestHost({ sessionTimings: { checkpointMs: 10 } })
  hosts.push(host)
  const window = host.connect()
  const pasted = await window.request('attachments.add', {
    source: {
      bytes: new TextEncoder().encode('a long log').buffer as ArrayBuffer,
      mimeType: 'text/plain',
      name: 'Pasted text 1',
    },
    thumb: null,
  })
  const start = async (prompt: UserContent[]) => {
    const { id } = await window.request('sessions.create', {
      agentId: 'fake-agent',
      projectPath: host.project,
      prompt,
    })
    await window.open(id)
    const first = (): Extract<ThreadEntry, { kind: 'user' }> | undefined =>
      window.entries(id).find((entry) => entry.kind === 'user')
    await window.until(
      () => attachmentsOf(first()?.content ?? []).some((one) => one.sent !== null),
      20_000,
    )
    return { id, entry: first()! }
  }
  const one = await start([
    { type: 'text', text: 'Read this' },
    { type: 'ref', ref: { kind: 'attachment', attachment: pasted } },
  ])

  const { content } = await window.request('sessions.copyMessage', {
    sessionId: one.id,
    entryId: one.entry.id,
  })
  expect(content[0]).toEqual({ type: 'text', text: 'Read this' })
  const [copy] = attachmentsOf(content)
  expect(copy).toMatchObject({ name: 'Pasted text 1', sent: null })
  expect(copy!.id).not.toBe(attachmentsOf(one.entry.content)[0]!.id)

  const two = await start(content)
  expect(attachmentsOf(two.entry.content)[0]).toMatchObject({ name: 'Pasted text 1' })
  // The first session keeps its own.
  expect(window.entries(one.id).find((entry) => entry.id === one.entry.id)).toEqual(one.entry)

  await expect(
    window.request('sessions.copyMessage', { sessionId: one.id, entryId: 'gone' }),
  ).rejects.toThrow()
})
