import { useEffect, type ComponentProps } from 'react'
import {
  useDragDropMonitor,
  type BeforeDragStartEvent,
  type DragDropManager,
  type DragDropProvider,
  type DragEndEvent,
} from '@dnd-kit/react'

type Plugins = NonNullable<ComponentProps<typeof DragDropProvider>['plugins']>

/**
 * dnd-kit's default plugins without Cursor and PreventSelection. Each puts a `* { ... }` rule on
 * the page while a drag runs, and adding the rule and taking it away restyles every element: a
 * long frame as the drag starts and another as it ends (about 100 ms each beside a sidebar of 300
 * rows). `@dnd-kit/react` does not export them, so they are told apart by their code. A provider
 * that takes these renders `DragFeedback`, which does their work.
 */
export const lightPlugins: Plugins = (defaults) =>
  defaults.filter((plugin) => !/\b(grabbing|selectionchange)\b/.test(String(plugin)))

const clearSelection = (): void => getSelection()?.removeAllRanges()

// The element a pointer drag holds the pointer capture on, and its own cursor before the drag.
let held: { element: HTMLElement; pointerId: number; cursor: string } | null = null
let activeManager: DragDropManager | null = null
let detachGuards: (() => void) | null = null

function releaseHeld(restoreBodyCapture: boolean): void {
  if (!held) return
  const { element, pointerId, cursor } = held
  held = null
  element.style.cursor = cursor
  if (restoreBodyCapture) {
    try {
      document.body.setPointerCapture(pointerId)
    } catch {
      // The pointer is up already.
    }
  }
}

function cleanupDragGuards(): void {
  detachGuards?.()
  detachGuards = null
  activeManager = null
  document.removeEventListener('selectionchange', clearSelection, { capture: true })
  delete document.documentElement.dataset.kettuDragging
}

function cancelActiveDrag(event?: Event): void {
  const manager = activeManager
  if (!manager || manager.dragOperation.status.idle) {
    cleanupDragGuards()
    releaseHeld(false)
    return
  }
  manager.actions.stop({ canceled: true, event })
  if (activeManager === manager && manager.dragOperation.status.idle) {
    cleanupDragGuards()
    releaseHeld(false)
  }
}

/**
 * Attaches window/document recovery guards so a missed `pointerup` (Alt+Tab, window blur,
 * release outside the window, or source unmount) can never leave a fixed drag overlay stuck over
 * the sidebar while the rest of the list scrolls underneath.
 */
function attachDragGuards(
  manager: DragDropManager,
  isMouse: boolean,
  heldElement: HTMLElement | null,
): void {
  detachGuards?.()
  activeManager = manager
  const onBlur = (event: FocusEvent) => cancelActiveDrag(event)
  const onVisibilityChange = (event: Event) => {
    if (document.hidden) cancelActiveDrag(event)
  }
  const onPointerMove = (event: PointerEvent) => {
    if (isMouse && event.pointerType === 'mouse' && (event.buttons & 1) === 0) {
      cancelActiveDrag(event)
    }
  }
  const onWheel = (event: WheelEvent) => {
    // Allow intentional wheel scrolling while the primary button is held during a drag,
    // but immediately cancel any stuck drag if the button is already up.
    if (isMouse && (event.buttons & 1) === 0) {
      cancelActiveDrag(event)
    }
  }
  const onLostCapture = (event: PointerEvent) => {
    if (heldElement && !heldElement.isConnected) {
      cancelActiveDrag(event)
    }
  }

  window.addEventListener('blur', onBlur)
  document.addEventListener('visibilitychange', onVisibilityChange)
  window.addEventListener('pointermove', onPointerMove, { capture: true, passive: true })
  window.addEventListener('wheel', onWheel, { capture: true, passive: true })
  heldElement?.addEventListener('lostpointercapture', onLostCapture)

  detachGuards = () => {
    window.removeEventListener('blur', onBlur)
    document.removeEventListener('visibilitychange', onVisibilityChange)
    window.removeEventListener('pointermove', onPointerMove, { capture: true })
    window.removeEventListener('wheel', onWheel, { capture: true })
    heldElement?.removeEventListener('lostpointercapture', onLostCapture)
  }
}

/**
 * The pointer sensor gives the body the pointer capture, which takes the hover off everything the
 * pointer is over: the sidebar and the rows restyle as the drag starts, and again as it ends
 * (about 80 ms each beside 300 rows). The dragged element holds it instead, right after, so the
 * hover stays where it was; the capture's cursor is the one that shows.
 */
function holdPointer(element: HTMLElement, pointerId: number): boolean {
  try {
    element.setPointerCapture(pointerId)
  } catch {
    return false
  }
  held = { element, pointerId, cursor: element.style.cursor }
  element.style.cursor = 'grabbing'
  return true
}

function dragStarting(event: BeforeDragStartEvent, manager: DragDropManager): void {
  const pointer = event.operation.activatorEvent
  const element = event.operation.source?.element
  const isMouse = pointer instanceof PointerEvent && pointer.pointerType === 'mouse'
  // After the sensor's own capture, which it takes once this event returns, and only for a drag
  // that did start.
  queueMicrotask(() => {
    if (manager.dragOperation.status.idle) return
    clearSelection()
    document.documentElement.dataset.kettuDragging = ''
    document.addEventListener('selectionchange', clearSelection, { capture: true })
    let heldEl: HTMLElement | null = null
    if (pointer instanceof PointerEvent && element instanceof HTMLElement) {
      if (holdPointer(element, pointer.pointerId)) heldEl = element
    }
    attachDragGuards(manager, isMouse, heldEl)
  })
}

function dragEnded(event: DragEndEvent): void {
  cleanupDragGuards()
  if (!held) return
  const { element } = held
  if (event.nativeEvent?.type !== 'pointerup') {
    // Canceled with the button still down: the body takes the capture back, so the release clicks
    // nothing, as the sensor expects.
    releaseHeld(true)
    return
  }
  releaseHeld(false)
  // The click that follows the release lands on the dragged element, which the sensor only
  // expects of the body; it is no click on that element.
  const swallow = (click: MouseEvent) => {
    if (click.detail > 0 && click.target instanceof Node && element.contains(click.target)) {
      click.preventDefault()
      click.stopImmediatePropagation()
    }
  }
  window.addEventListener('click', swallow, true)
  setTimeout(() => window.removeEventListener('click', swallow, true), 0)
}

const handlers = { onBeforeDragStart: dragStarting, onDragEnd: dragEnded }

/** No selected text, and the hover left alone, while a drag of the enclosing provider runs. */
export function DragFeedback(): null {
  useDragDropMonitor(handlers)
  useEffect(
    () => () => {
      cancelActiveDrag()
    },
    [],
  )
  return null
}
