import { ISOLATION_AGENT_ID } from '@shared/isolation'
import type { ThreadState, TurnWaitState } from '@shared/thread'
import { modelWaitKind, turnWork } from '@shared/turn-phase'

// Says that it goes on by itself, as a dropped connection can take minutes of tries to come back.
function retryText(wait: TurnWaitState | null | undefined): string {
  const count = wait?.attempt
    ? `（第 ${wait.attempt}${wait.maxAttempts ? '/' + wait.maxAttempts : ''} 次）`
    : ''
  const why = wait?.error?.startsWith('HTTP') ? '模型服务繁忙' : '网络中断'
  return why + '，正在自动重试' + count
}

// Show live work, not invented plan steps, when Claude hasn't given us a list.
export function isolationActivity(thread: ThreadState | null): string | null {
  const session = thread?.session
  if (!session || session.agentId !== ISOLATION_AGENT_ID) return null
  if (session.status === 'awaiting_permission') return '等待确认'
  if (session.status !== 'running') return null
  const task = session.background?.find((item) => item.status === 'running')
  const { phase, step, count } = turnWork(thread)
  if (phase === 'waiting_model') {
    const kind = modelWaitKind(session.modelWait)
    return kind === 'retrying'
      ? retryText(session.modelWait)
      : kind === 'preparing'
        ? '正在准备请求'
        : '等待模型响应'
  }
  if (phase === 'approval') return '等待确认'
  if (step) {
    const action = phase === 'read' || phase === 'edit' ? step.replace(/^(\S+ )\/.*\//, '$1') : step
    return count > 1 ? count + ' 项并行 · ' + action : action
  }
  if (phase === 'writing') return '正在回复'
  if (phase === 'thinking') return '思考中'
  if (phase === 'compacting') return '正在压缩上下文'
  if (task) return task.progress || task.title
  return '隔离环境处理中'
}
