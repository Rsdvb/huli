// Where a session's screen stands on the root stack, for openSession: React-free, for the phone's
// tests.

/** The route of a session's screen on the root stack. */
export const SESSION_ROUTE = 'session/[id]'

/** Expo Router's own route, which holds the root layout's stack as its nested state. */
const EXPO_ROOT = '__root'

/** What the root stack holds, as react-navigation states it. */
export interface StackState {
  index: number
  routes: readonly { name: string; params?: object; state?: unknown }[]
}

/**
 * The root layout's stack within the navigation container's state, which Expo Router nests under
 * its own route: read at the top, no session screen was ever found and each open pushed one.
 */
function appStack(state: StackState): StackState | null {
  const only = state.routes.length === 1 ? state.routes[0]! : null
  if (only?.name !== EXPO_ROOT) return state
  const inner = only.state as Partial<StackState> | undefined
  return inner && Array.isArray(inner.routes) && typeof inner.index === 'number'
    ? (inner as StackState)
    : null
}

/**
 * What opening `sessionId` does on `stack`: nothing when it is the screen in front, go back
 * `count` screens to the one below that shows it, or push a new one.
 */
export function stackPlan(
  stack: StackState | null | undefined,
  sessionId: string,
): { kind: 'front' } | { kind: 'back'; count: number } | { kind: 'push' } {
  if (stack) stack = appStack(stack)
  if (!stack) return { kind: 'push' }
  for (let i = Math.min(stack.index, stack.routes.length - 1); i >= 0; i--) {
    const route = stack.routes[i]!
    if (route.name !== SESSION_ROUTE) continue
    if ((route.params as { id?: unknown } | undefined)?.id !== sessionId) continue
    return i === stack.index ? { kind: 'front' } : { kind: 'back', count: stack.index - i }
  }
  return { kind: 'push' }
}
