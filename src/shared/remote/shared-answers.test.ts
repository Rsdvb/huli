// Huli: what a guest answers in a session shared with it, as each app shows it.

import { describe, expect, it } from 'vitest'
import type { PermissionOption, ThreadEntry } from '../thread'
import { sharedMarks, sharedOf, type SharedAccess } from './guest'
import { onceOptions, sharedAnswers } from './shared-answers'

const option = (id: string, kind: PermissionOption['kind']): PermissionOption => ({
  id,
  kind,
  name: id,
})
const options = [
  option('always', 'allow_always'),
  option('once', 'allow_once'),
  option('never', 'reject_always'),
  option('no', 'reject_once'),
]
const tool = (permission: object | null, more: object = {}) =>
  ({
    id: 'e',
    kind: 'tool',
    permission: permission && { requestId: 'r', options, ...permission },
    ...more,
  }) as unknown as ThreadEntry

const answeredBy = (entry: ThreadEntry) =>
  (['view', 'send', 'approve'] as const).filter((shared) => sharedAnswers(entry, shared))

describe('Huli: what a guest answers in a shared session', () => {
  it('is the agent’s questions for one that may send', () => {
    expect(answeredBy(tool({ questions: [{}] }))).toEqual(['send', 'approve'])
  })

  it('is a plain request, high ones too, only for one the owner lets approve', () => {
    expect(answeredBy(tool({}))).toEqual(['approve'])
    expect(answeredBy(tool({ risk: { level: 'high', reason: 'x' } }))).toEqual(['approve'])
    expect(onceOptions(options).map(({ id }) => id)).toEqual(['once', 'no'])
  })

  it('is never a plan, a form, an answer that lasts or one of Kite’s own cards', () => {
    expect(answeredBy(tool({ plan: { markdown: 'x' } }))).toEqual([])
    expect(answeredBy(tool({ elicitation: { kind: 'form' } }))).toEqual([])
    expect(answeredBy(tool({}, { question: 'Which?' }))).toEqual([])
    expect(answeredBy(tool({ options: [option('always', 'allow_always')] }))).toEqual([])
    expect(answeredBy(tool(null))).toEqual([])
    expect(answeredBy({ id: 'e', kind: 'settings_change' } as unknown as ThreadEntry)).toEqual([])
  })
})

it('Huli: marks approving beside sending, which an app from before it still reads', () => {
  for (const access of ['view', 'send', 'approve'] satisfies SharedAccess[]) {
    expect(sharedOf(sharedMarks(access))).toBe(access)
  }
  expect(sharedMarks('approve').shared).toBe('send')
  expect(sharedOf({})).toBeUndefined()
  expect(sharedOf(undefined)).toBeUndefined()
})
