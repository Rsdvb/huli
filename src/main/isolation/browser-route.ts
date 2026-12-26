import type { BrowserCallRequest, BrowserCallAnswer } from '@shared/browser'

type Task = { kind: 'open'; url: string } | { kind: 'capture' }
type Controller = {
  clone?: string
  owner: number
  key: string
  run: (task: Task, live: () => boolean) => Promise<string | undefined>
}
type Route = { controller?: Controller; busy: boolean; turn: number }
const routes = new Map<string, Route>()
const denied = (message: string): BrowserCallAnswer => ({ error: { code: 'not_allowed', message } })

export function guestTask(tool: string, args: Record<string, unknown>): Task | undefined {
  if (tool === 'browser_take_screenshot' && !args.full_page && !args.ref) return { kind: 'capture' }
  if (tool === 'browser_tabs' && args.action === 'new') return { kind: 'open', url: 'about:blank' }
  if (
    tool !== 'browser_navigate' ||
    typeof args.url !== 'string' ||
    args.url.length > 8192 ||
    (args.forward_ports !== undefined &&
      (!Array.isArray(args.forward_ports) || args.forward_ports.length))
  )
    return
  try {
    const url = new URL(args.url)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return
    return { kind: 'open', url: url.href }
  } catch {
    return
  }
}

export function checkSession(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,160}$/.test(value)) throw Error('invalid')
  return value
}

export function useGuest(session: string, controller: Controller) {
  const id = checkSession(session)
  const prior = routes.get(id)
  if (prior?.busy || (prior?.controller && prior.controller.owner !== controller.owner))
    throw Error('busy')
  routes.set(id, { controller, busy: false, turn: 0 })
}
export function guestMode(session: string, key?: string) {
  const route = routes.get(checkSession(session))
  return !route ? 'host' : route.controller && route.controller.key === key ? 'guest' : 'paused'
}
export function hasGuestRoute(session: string) {
  return routes.has(session)
}
// The view can disappear mid-turn. Keep a tombstone until the person explicitly
// chooses host tools, so a subsequent call cannot land on their own desktop.
export function pauseGuest(key: string) {
  for (const route of routes.values())
    if (route.controller?.key === key) {
      route.controller = undefined
      route.turn++
    }
}
export function restoreHost(session: string, owner: number) {
  const route = routes.get(checkSession(session))
  if (route?.busy || (route?.controller && route.controller.owner !== owner)) throw Error('busy')
  routes.delete(session)
}
export function endGuestTurn(session: string) {
  const route = routes.get(session)
  if (route) route.turn++
}
export function guestBrowserCall(
  request: BrowserCallRequest,
  readOnly: boolean,
): Promise<BrowserCallAnswer> | undefined {
  const { sessionId, tool, args } = request
  const route = routes.get(sessionId)
  const refuse = (message: string) => Promise.resolve(denied(message))
  if (request.cage) {
    if (request.cage.kind === 'host') {
      if (route)
        return refuse('会话仍绑定隔离浏览器。使用纸鸢本机浏览器前，请在浏览器菜单恢复本机。')
      return
    }
    if (
      request.cage.kind !== 'guest' ||
      !request.cage.clone ||
      route?.controller?.clone !== request.cage.clone
    )
      return refuse('请在当前对话的浏览器菜单选择同一隔离环境，并保持工作台可见。没有切换到本机。')
  }
  if (!route) return
  const controller = route.controller
  if (
    !controller ||
    readOnly ||
    request.isolated ||
    request.allowTarget ||
    request.allowUpload ||
    request.allowTab
  )
    return refuse('隔离浏览器工具已暂停。请在当前会话的浏览器菜单重新选择。')
  if (route.busy) return refuse('隔离浏览器仍在处理上一项操作。')
  const task = guestTask(tool, args)
  if (!task)
    return refuse(
      '隔离浏览器仅支持打开网址、新建标签和经确认的当前视口截图。本机浏览器未执行此操作。',
    )
  const generation = route.turn
  const live = () =>
    routes.get(sessionId) === route && route.controller === controller && generation === route.turn
  route.busy = true
  return (async (): Promise<BrowserCallAnswer> => {
    try {
      const image = await controller.run(task, live)
      if (!live()) return denied('会话已切换或操作已停止。')
      if (task.kind === 'capture') {
        if (!image) return denied('请先在右侧打开本次授权的隔离浏览器。')
        return {
          result: {
            text: '已获取用户确认的隔离浏览器画面。',
            value: { url: '', title: '隔离浏览器' },
            image,
            imageMimeType: 'image/jpeg',
          },
        }
      }
      const text = '已向隔离浏览器发送新建标签请求。网页加载结果请在工作台查看。'
      return {
        result: {
          text,
          value:
            tool === 'browser_tabs'
              ? { tabs: [] }
              : { url: task.url, title: null, snapshot: text, status: null },
        },
      }
    } catch {
      return denied('操作未获确认或隔离浏览器不可用。请检查工作台、账号和出口状态。')
    } finally {
      route.busy = false
    }
  })()
}
