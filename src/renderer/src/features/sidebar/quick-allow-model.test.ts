// Huli: 全部允许 over a parent's tree or Needs you allows once only the plain requests the host
// does not judge high, and counts what it leaves for the user, waits outside a queue included.

import { expect, it } from 'vitest'
import type { QueuedRequest } from '@shared/permission-queue'
import type { PermissionRisk } from '@shared/risk'
import { allowAllOf } from './quick-allow-model'

const OPTIONS = [
  { id: 'allow-once', name: 'Allow once', kind: 'allow_once' as const },
  { id: 'reject-once', name: 'Reject', kind: 'reject_once' as const },
]

function request(
  requestId: string,
  queue: number,
  extra: { level?: PermissionRisk['level']; plan?: boolean } = {},
): QueuedRequest {
  return {
    kind: 'tool',
    id: `tool-${requestId}`,
    title: `Run ${requestId}`,
    toolKind: 'execute',
    status: 'pending',
    content: [],
    locations: [],
    permissionResult: null,
    permission: {
      requestId,
      options: OPTIONS,
      queue,
      ...(extra.level ? { risk: { level: extra.level, reason: 'test' } } : {}),
      ...(extra.plan ? { plan: { markdown: 'plan', previous: null } } : {}),
    },
  } as QueuedRequest
}

it('allows the plain requests of every session and leaves high ones and plans', () => {
  const all = allowAllOf([
    { sessionId: 'a', queue: [request('a1', 1, { level: 'low' })], count: 1 },
    {
      sessionId: 'b',
      queue: [
        request('b1', 1, { level: 'medium' }),
        request('b2', 2, { level: 'high' }),
        request('b3', 3, { plan: true }),
      ],
      count: 3,
    },
  ])
  expect(all.total).toBe(2)
  expect(all.left).toBe(2)
  expect(all.parts.map((part) => part.sessionId)).toEqual(['a', 'b'])
  expect(all.parts[1]!.answered.map((entry) => entry.permission.requestId)).toEqual(['b1'])
  expect(all.parts[1]!.skipped.map((entry) => entry.permission.requestId)).toEqual(['b2', 'b3'])
})

it('counts waits outside the queue as left, and leaves out what was answered here', () => {
  const all = allowAllOf(
    [
      { sessionId: 'a', queue: [request('a1', 1), request('a2', 2)], count: 3 },
      { sessionId: 'b', queue: [request('b1', 1)], count: 1 },
    ],
    new Set(['a1', 'b1']),
  )
  expect(all.total).toBe(1)
  expect(all.left).toBe(1)
  expect(all.parts).toHaveLength(1)
  expect(all.parts[0]!.others).toBe(1)
  expect(all.parts[0]!.answered.map((entry) => entry.permission.requestId)).toEqual(['a2'])
})
