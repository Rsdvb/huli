import {
  canApply,
  escalates,
  panelDraft,
  type PanelChange,
  type PanelState,
  type InventoryRequest,
  type PanelList,
} from './isolation-panel'

export interface EditorView {
  open: boolean
  busy: boolean
  confirm: boolean
  error?: string
  loadingList?: PanelList
  listError?: string
  data?: { state: PanelState; draft: PanelChange }
}
const closed: EditorView = { open: false, busy: false, confirm: false }

// A HostError travels as a plain object over both desktop IPC and paired links.
function panelError(error: unknown): string {
  const message = typeof error === 'object' && error && 'message' in error ? error.message : error
  return typeof message === 'string' && message.trim() && message !== '[object Object]'
    ? message
    : '未能确认隔离权限。请检查电脑连接后重新读取。'
}

// Both devices confirm the exact draft displayed when it allows more than before.
// Taking access away saves at once. A failed save must be read back before
// retrying: the connection may have dropped after the commit.
export function editor(
  request: (change?: PanelChange, inventory?: InventoryRequest) => Promise<PanelState>,
  onSaved?: () => void,
) {
  let view = closed
  const listeners = new Set<() => void>()
  let sequence = 0
  function show(v: EditorView) {
    view = v
    listeners.forEach((cb) => cb())
  }
  async function overview() {
    try {
      return await request(undefined, 'summary')
    } catch (e) {
      // A .150 host rejects the optional read selector. Only retry this read,
      // never a grant or a failed connection.
      if (!/Invalid isolation settings/i.test(panelError(e))) throw e
      return { ...(await request()), legacy: true as const }
    }
  }
  async function expand(section: PanelList) {
    const data = view.data
    if (!data?.state.pendingLists?.includes(section)) return
    if (view.loadingList || view.confirm || view.busy) return
    const n = ++sequence
    show({ ...view, loadingList: section, listError: undefined })
    try {
      const revision = data.state.revision
      const state = await request(undefined, { section, revision })
      if (n !== sequence || !view.data) return
      if (state.revision !== revision || state.pendingLists?.includes(section))
        throw Error('授权范围已改变，请重新打开权限设置。')
      show({ ...view, loadingList: undefined, data: { state, draft: view.data.draft } })
    } catch (e) {
      if (n === sequence) show({ ...view, loadingList: undefined, listError: panelError(e) })
    }
  }
  async function run(change?: PanelChange) {
    if (view.busy) return
    const n = ++sequence
    // What is being saved stays in view, but no longer takes edits.
    show(change ? { ...view, busy: true } : { open: true, busy: true, confirm: false })
    try {
      const state = change ? await request(change) : await overview()
      if (n !== sequence) return
      if (change) {
        show(closed)
        onSaved?.()
      } else
        show({
          open: true,
          busy: false,
          confirm: false,
          data: { state, draft: panelDraft(state) },
        })
    } catch (e) {
      if (n === sequence)
        show({
          open: true,
          busy: false,
          confirm: false,
          error: panelError(e),
        })
    }
  }
  return {
    read: () => view,
    subscribe: (fn: () => void) => {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    open: () => run(),
    expand,
    close: () => {
      sequence++
      show(closed)
    },
    change: (draft: PanelChange) => {
      if (view.data && !view.confirm && !view.busy) show({ ...view, data: { ...view.data, draft } })
    },
    back: () => {
      if (!view.busy) show({ ...view, confirm: false })
    },
    submit: () => {
      if (view.busy || view.loadingList || !view.data) return
      const { state, draft } = view.data
      if (!canApply(state, draft)) return
      if (view.confirm || !escalates(state, draft)) return run(draft)
      show({ ...view, confirm: true })
    },
  }
}
