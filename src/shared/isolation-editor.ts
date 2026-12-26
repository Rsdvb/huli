import { canApply, panelDraft, type PanelChange, type PanelState } from './isolation-panel'

export interface EditorView {
  open: boolean
  busy: boolean
  confirm: boolean
  error?: string
  data?: { state: PanelState; draft: PanelChange }
}
const closed: EditorView = { open: false, busy: false, confirm: false }

// Both devices confirm the exact draft displayed. A failed save must be read
// back before retrying: the connection may have dropped after the commit.
export function editor(request: (change?: PanelChange) => Promise<PanelState>) {
  let view = closed
  const listeners = new Set<() => void>()
  let sequence = 0
  function show(v: EditorView) {
    view = v
    listeners.forEach((cb) => cb())
  }
  async function run(change?: PanelChange) {
    if (view.busy) return
    const n = ++sequence
    show({ open: true, busy: true, confirm: false })
    try {
      const state = await request(change)
      if (n === sequence)
        show(
          change
            ? closed
            : {
                open: true,
                busy: false,
                confirm: false,
                data: { state, draft: panelDraft(state) },
              },
        )
    } catch (e) {
      if (n === sequence)
        show({
          open: true,
          busy: false,
          confirm: false,
          error: e instanceof Error ? e.message : String(e),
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
    close: () => {
      sequence++
      show(closed)
    },
    change: (draft: PanelChange) => {
      if (view.data && !view.confirm) show({ ...view, data: { ...view.data, draft } })
    },
    back: () => show({ ...view, confirm: false }),
    submit: () => {
      if (!view.data || !canApply(view.data.state, view.data.draft)) return
      if (view.confirm) return run(view.data.draft)
      show({ ...view, confirm: true })
    },
  }
}
