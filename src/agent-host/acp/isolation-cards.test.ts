import type * as acp from '@agentclientprotocol/sdk/unstable'
import { expect, it, vi } from 'vitest'
import type { SessionTarget } from '../connection'
import { newTurnScope } from '../session-updates'
import { askIsolationCard, isolationCard } from './isolation-cards'

const questions = [
  {
    question: '哪种颜色？',
    header: '颜色',
    options: [
      { label: '红', description: 'a' },
      { label: '蓝', description: 'b' },
    ],
  },
]
const call = (meta: object): acp.ToolCallUpdate => ({
  toolCallId: 'c',
  title: '卡片',
  kind: 'other',
  status: 'pending',
  _meta: { ...meta },
})
async function answered(meta: object, answer: unknown) {
  const requestPermission = vi.fn<(request: unknown) => Promise<unknown>>(async () => answer)
  const target = {
    context: () => ({
      thread: { byId: {}, order: [] },
      scope: newTurnScope(),
      now: 0,
      nextId: () => 'e:1',
      sessionIdFor: () => null,
    }),
    requestPermission,
  } as unknown as SessionTarget
  const toolCall = call(meta)
  const card = isolationCard(toolCall)!
  const reply = await askIsolationCard(card, toolCall, target, new AbortController().signal)
  return { reply, asked: requestPermission.mock.calls[0]?.[0] }
}

it('shows the VM’s questions as Kite’s own and sends the answers back', async () => {
  expect(isolationCard(call({}))).toBeNull()
  const picked = await answered(
    { 'kite/questions': questions },
    { answers: [{ question: 0, choices: [1] }] },
  )
  expect(picked.asked).toMatchObject({ questions: [{ question: '哪种颜色？' }] })
  expect(picked.reply).toEqual({
    outcome: { outcome: 'selected', optionId: 'allow' },
    _meta: { 'kite/input': { answers: { '哪种颜色？': '蓝' } } },
  })
  const unreadable = await answered({ 'kite/questions': [] }, 'cancelled')
  expect(unreadable.asked).toBeUndefined()
  expect(unreadable.reply.outcome).toEqual({ outcome: 'selected', optionId: 'deny' })
})

it('sends a plan’s approval, or what to change in it', async () => {
  const plan = { 'kite/plan': '# 做' }
  const yes = await answered(plan, { optionId: 'allow' })
  expect(yes.asked).toMatchObject({ plan: '# 做' })
  expect(yes.reply.outcome).toEqual({ outcome: 'selected', optionId: 'allow' })
  const no = await answered(plan, { optionId: 'deny', note: '先写测试' })
  expect(no.reply._meta?.['kite/message']).toContain('先写测试')
  expect((await answered(plan, 'cancelled')).reply).toEqual({ outcome: { outcome: 'cancelled' } })
})
