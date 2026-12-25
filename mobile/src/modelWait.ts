import type { TurnWaitState } from '@shared/thread'
import { modelWaitKind } from '@shared/turn-phase'

/** Older hosts only set the phase. Never infer a retry from elapsed time. */
export function modelWaitText(wait: TurnWaitState | null | undefined): string {
  switch (modelWaitKind(wait)) {
    case 'retrying':
      return wait?.maxAttempts
        ? `等待模型响应 · 第 ${wait.attempt}/${wait.maxAttempts} 次重试`
        : `等待模型响应 · 第 ${wait?.attempt} 次重试`
    case 'preparing':
      return '正在准备下一步'
    case 'waiting':
      return '等待模型响应'
  }
}
