// Where a session's screen stands on the root stack, for openSession: React-free, for the phone's
// tests.

/** The route of a session's screen on the root stack. */
export const SESSION_ROUTE = 'session/[id]'

/** What the root stack holds, as react-navigation states it. */
export interface StackState {
  index: number
  routes: readonly { name: string; params?: object }[]
}

/**
 * What opening `sessionId` does on `stack`: nothing when it is the screen in front, go back
 * `count` screens to the one below that shows it, or push a new one.
 */
export function stackPlan(
  stack: StackState | null | undefined,
  sessionId: string,
): { kind: 'front' } | { kind: 'back'; count: number } | { kind: 'push' } {
  if (!stack) return { kind: 'push' }
  for (let i = Math.min(stack.index, stack.routes.length - 1); i >= 0; i--) {
    const route = stack.routes[i]!
    if (route.name !== SESSION_ROUTE) continue
    if ((route.params as { id?: unknown } | undefined)?.id !== sessionId) continue
    return i === stack.index ? { kind: 'front' } : { kind: 'back', count: stack.index - i }
  }
  return { kind: 'push' }
}
