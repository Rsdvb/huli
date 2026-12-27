import { cleanup, render } from '@testing-library/react'
import { expect, it } from 'vitest'
import { ISOLATION_AGENT_ID } from '@shared/isolation'
import { threadFromSnapshot, type SessionView } from '@shared/thread'
import { TooltipProvider } from '@renderer/components/ui/tooltip'
import { PlanChip } from '@renderer/features/session/plan-chip'
import { useThreadsStore, type Replica } from '@renderer/stores/threads'
import { mountGuard, seedStores, settle } from './fixtures'

it('shows a VM plan under the same header as a native plan', async () => {
  seedStores()
  await settle()
  const previous = useThreadsStore.getState().replicas
  const guard = mountGuard()
  const session: SessionView = {
    id: 'pinned',
    agentId: ISOLATION_AGENT_ID as SessionView['agentId'],
    projectPath: '/work',
    acpSessionId: 'guest',
    status: 'running',
    title: null,
    config: [],
    commands: [],
    usage: null,
    error: null,
    turnStartedAt: 1,
    turnStartUsed: null,
    createdAt: 1,
    updatedAt: 1,
    parentId: null,
    origin: 'user',
    subagent: null,
    routine: null,
    queue: [],
    queuePaused: false,
  }
  const state = threadFromSnapshot({
    session,
    seq: 1,
    entries: [
      {
        id: 'p',
        kind: 'plan',
        items: [
          { content: '准备', priority: 'medium', status: 'completed' },
          { content: '核对图片', priority: 'medium', status: 'in_progress' },
        ],
      },
    ],
  })
  try {
    useThreadsStore.setState({ replicas: { pinned: { state } as Replica } })
    const view = render(
      <TooltipProvider>
        <PlanChip sessionId="pinned" status="running" />
      </TooltipProvider>,
      guard.rootOptions,
    )
    await settle()
    guard.expectNoCrash('VM plan')
    expect(view.container.querySelector('.ks-plan-chip__text')?.textContent).toContain('核对图片')
    expect(view.container.querySelector('.ks-plan-chip__count')?.textContent).toMatch(/1.*2/)
  } finally {
    cleanup()
    useThreadsStore.setState({ replicas: previous })
    guard.restore()
  }
})
