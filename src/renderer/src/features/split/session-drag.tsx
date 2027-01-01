import { useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { EditorView } from '@codemirror/view'
import { BubbleChatIcon, Folder01Icon } from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import {
  DragDropProvider,
  DragOverlay,
  PointerSensor,
  type DragEndEvent,
  type DragMoveEvent,
  type DragStartEvent,
} from '@dnd-kit/react'
import '@renderer/features/board/drag-overlay.css'
import { AgentMark } from '@renderer/components/agents/agent-mark'
import { DragFeedback, lightPlugins } from '@renderer/components/drag-feedback'
import { pressesInside } from '@renderer/components/tab-sensors'
import { notifyOverlayGeometryChange } from '@renderer/features/browser/overlay-cover'
import { dropIntoFolder } from '@renderer/features/session-folders/drag'
import {
  dropIntoComposer,
  overComposer,
} from '@renderer/features/session/composer/session-mentions'
import { Glyph } from '@renderer/features/shell/glyph'
import {
  finishPinDrag,
  startSessionOrTaskPinDrag,
  updatePinDragPointer,
} from '@renderer/features/sidebar/pin-drag-drop'
import { rowDragEnded, rowDragMoved, rowDragStarted } from '@renderer/features/sidebar/row-drag'
import { selectionFor, useSessionSelection } from '@renderer/stores/session-selection'
import { hostOfSession, sessionTitle, useSessionsStore } from '@renderer/stores/sessions'
import { bringHere } from '@renderer/app/session-window'
import { dropViewAt } from '@renderer/stores/view'
import {
  clearSessionComposerSettling,
  splitSize,
  dragEnded,
  dragMoved,
  dragStarted,
  InSessionDrag,
  useSessionDragStore,
  viewOf,
  type SessionComposerSettling,
  type SessionDragData,
} from './session-drag-model'
import type { Box } from './layout'

const MOUSE_DRAG_DISTANCE_PX = 8
const pointerDefaults = PointerSensor.defaults.activationConstraints
const sensors = [
  PointerSensor.configure({
    preventActivation: pressesInside,
    activationConstraints: (event, source) => {
      const constraints =
        typeof pointerDefaults === 'function' ? pointerDefaults(event, source) : pointerDefaults
      if (event.pointerType !== 'mouse' || !constraints) return constraints
      // Mouse defaults are [Delay, Distance(5)]; drop Delay so a hold remains a click,
      // and raise Distance to 8 px so normal clicks with tiny jitter do not turn into drags.
      return constraints.slice(1).map((constraint) => {
        const opts = (constraint as unknown as { options?: { value?: unknown } }).options
        if (typeof opts?.value === 'number') {
          const DistanceCtor = constraint.constructor as new (options: {
            value: number
          }) => typeof constraint
          return new DistanceCtor({ value: MOUSE_DRAG_DISTANCE_PX })
        }
        return constraint
      })
    },
  }),
]

const pointerOf = (event: DragStartEvent | DragMoveEvent | DragEndEvent) => {
  const { x, y } = event.operation.position.current
  return { x, y }
}

/** The drag provider around the sidebar and the main area, with the chip under the pointer. */
export function SplitDragProvider({ children }: { children: React.ReactNode }) {
  const start = (event: DragStartEvent) => {
    const data = event.operation.source?.data as SessionDragData | undefined
    if (!data?.sessionId) return
    dragStarted(data, pointerOf(event))
    rowDragStarted(data, event.operation.source?.element, event.operation.position.initial)
    if (!data.paneId) startSessionOrTaskPinDrag(data.sessionId)
  }
  const move = (event: DragMoveEvent) => {
    // The operation's position is still the one before this move; the move's own is `to`.
    const point = event.to ?? pointerOf(event)
    // Huli: over the sidebar, the drop is the sidebar's: a row's new place or another project;
    // over a composer it mentions the session. Neither marks a pane for it.
    const sidebar = rowDragMoved(point)
    updatePinDragPointer(point)
    dragMoved(point, sidebar || overComposer(event.operation.target?.data))
  }
  const end = (event: DragEndEvent) => {
    const { composerDrop, composerBlocked } = useSessionDragStore.getState()
    const hadComposerTarget = !event.canceled && (composerDrop !== null || composerBlocked !== null)
    const drop = dragEnded(event.canceled)
    const { source, target } = event.operation
    // Onto Pinned, or a pinned one back onto its own project, which unpins it.
    const pinned = finishPinDrag(event.canceled || hadComposerTarget)
    const taken =
      !event.canceled &&
      (hadComposerTarget ||
        pinned ||
        dropIntoComposer(source?.data, target?.data) ||
        dropIntoFolder(source?.data, target?.data))
    if (rowDragEnded(event.canceled || taken) || taken) return
    const size = splitSize()
    if (!drop || !size) return
    const view = viewOf(drop.data)
    if (!view) return
    const place = (): void => dropViewAt(view, drop.place, size)
    if (view.kind === 'session') void bringHere(view.sessionId, place)
    else place()
  }
  return (
    <DragDropProvider
      sensors={sensors}
      plugins={lightPlugins}
      onDragStart={start}
      onDragMove={move}
      onDragEnd={end}
    >
      <DragFeedback />
      <InSessionDrag value>{children}</InSessionDrag>
      <DragOverlay dropAnimation={null}>
        {(source) =>
          sessionOf(source.data) ? (
            <SessionChip sessionId={sessionOf(source.data)} />
          ) : (
            // Huli: a sidebar group being moved, as its sortable list names it.
            <GroupChip name={(source.data as { chip?: string } | undefined)?.chip} />
          )
        }
      </DragOverlay>
      <SessionComposerDragOverlay />
    </DragDropProvider>
  )
}

const sessionOf = (data: unknown): string | undefined =>
  (data as Partial<SessionDragData> | null | undefined)?.sessionId

function GroupChip({ name }: { name: string | undefined }) {
  if (!name) return null
  return (
    <div className="flex h-8 max-w-60 items-center gap-[9px] rounded-lg bg-surface py-1.5 pr-2.5 pl-2 text-ui text-primary shadow-menu">
      <Glyph icon={Folder01Icon} size={14} className="shrink-0 text-secondary" />
      <span className="min-w-0 truncate">{name}</span>
    </div>
  )
}

const SESSION_SETTLE_DURATION_MS = 230

function findVisibleComposer(selector: string): HTMLElement | null {
  for (const el of document.querySelectorAll<HTMLElement>(selector)) {
    if (!el.closest('[inert]') && el.checkVisibility?.() !== false) return el
  }
  return null
}

function findComposerElementForSettling(draft: string, paneId: string | null): HTMLElement | null {
  if (paneId) {
    const inPane = findVisibleComposer(`[data-split-pane="${CSS.escape(paneId)}"] [data-composer]`)
    if (inPane) return inPane
  }
  return (
    findVisibleComposer(`[data-composer-session="${CSS.escape(draft)}"]`) ??
    findVisibleComposer('[data-composer]')
  )
}

function findInsertedSessionChip(
  composer: HTMLElement | null,
  beforeChips: Set<Element>,
): HTMLElement | null {
  if (!composer) return null
  const chips = Array.from(composer.querySelectorAll<HTMLElement>('[data-chip]'))
  const added = chips.find((chip) => !beforeChips.has(chip))
  if (!added) return null
  const rect = added.getBoundingClientRect()
  return rect.width > 0 && rect.height > 0 ? added : null
}

function resolveSessionLandingPoint(
  composer: HTMLElement | null,
  fallbackX: number,
  fallbackY: number,
): { x: number; y: number; height: number } {
  if (!composer) return { x: fallbackX, y: fallbackY, height: 24 }
  const editorDom = composer.querySelector<HTMLElement>('.cm-editor')
  const view = editorDom ? EditorView.findFromDOM(editorDom) : null
  if (view) {
    const head = Math.max(0, view.state.selection.main.head - 2)
    const coords = view.coordsAtPos(head) ?? view.coordsAtPos(view.state.selection.main.head)
    if (coords && (coords.bottom > coords.top || coords.left > 0)) {
      const h = Math.max(18, coords.bottom - coords.top)
      return { x: coords.left, y: coords.top + h / 2, height: h }
    }
  }
  const content = composer.querySelector<HTMLElement>('.cm-content') ?? composer
  const rect = content.getBoundingClientRect()
  if (rect.width > 0 && rect.height > 0) {
    return {
      x: rect.left + Math.min(72, rect.width / 2),
      y: rect.top + Math.min(20, rect.height / 2),
      height: 24,
    }
  }
  return { x: fallbackX, y: fallbackY, height: 24 }
}

/**
 * Post-drop settle glide matching `FileDragOverlay`: glides the dragged session pill straight
 * into the newly inserted composer session chip and cross-fades cleanly into place.
 */
function SettlingSessionChipGhost({
  settling,
  onDone,
}: {
  settling: SessionComposerSettling
  onDone: (id: number) => void
}) {
  const ref = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return

    const halfW = (el.offsetWidth || 140) / 2
    const halfH = (el.offsetHeight || 28) / 2
    const pillH = el.offsetHeight || 28

    el.style.opacity = '1'
    el.style.transform = `translate3d(${(settling.fromX - halfW).toFixed(2)}px, ${(settling.fromY - halfH).toFixed(2)}px, 0) rotate(-2deg) scale(0.95)`

    let softTarget: HTMLElement | null = null
    let raf = 0

    const restoreSoftTarget = () => {
      if (softTarget) {
        softTarget.style.opacity = ''
        softTarget.style.transition = ''
        softTarget = null
      }
    }

    const composer = findComposerElementForSettling(settling.draft, settling.paneId)
    const initial = resolveSessionLandingPoint(composer, settling.fromX, settling.fromY)
    let targetX = initial.x
    let targetY = initial.y
    let targetScale = Math.max(0.66, Math.min(0.88, initial.height / pillH || 0.78))
    let chipLocked = false

    const lockChipIfMounted = () => {
      if (chipLocked) return
      const liveComposer = findComposerElementForSettling(settling.draft, settling.paneId)
      const inserted = findInsertedSessionChip(liveComposer, settling.beforeChips)
      if (!inserted) return
      chipLocked = true
      const rect = inserted.getBoundingClientRect()
      targetX = rect.left + rect.width / 2
      targetY = rect.top + rect.height / 2
      targetScale = Math.max(0.66, Math.min(0.88, rect.height / pillH || 0.78))
      softTarget = inserted
      softTarget.style.opacity = '0.18'
      softTarget.style.transition = `opacity ${SESSION_SETTLE_DURATION_MS}ms ease`
      requestAnimationFrame(() => {
        if (softTarget) softTarget.style.opacity = '1'
      })
    }

    lockChipIfMounted()
    const startTime = performance.now()
    const step = (now: number) => {
      if (!chipLocked) lockChipIfMounted()
      const rawT = Math.min(1, (now - startTime) / SESSION_SETTLE_DURATION_MS)
      const eased = 1 - Math.pow(1 - rawT, 3.5)

      const x = settling.fromX + (targetX - settling.fromX) * eased
      const y = settling.fromY + (targetY - settling.fromY) * eased
      const angle = -2 * (1 - eased)
      const scale = 0.95 + (targetScale - 0.95) * eased
      const fade = Math.pow(Math.max(0, 1 - rawT), 1.35)

      el.style.opacity = fade.toFixed(3)
      el.style.transform = `translate3d(${(x - halfW).toFixed(2)}px, ${(y - halfH).toFixed(2)}px, 0) rotate(${angle.toFixed(2)}deg) scale(${scale.toFixed(3)})`

      if (rawT < 1) {
        raf = requestAnimationFrame(step)
      } else {
        restoreSoftTarget()
        onDone(settling.id)
      }
    }

    raf = requestAnimationFrame(step)
    return () => {
      cancelAnimationFrame(raf)
      restoreSoftTarget()
    }
  }, [settling, onDone])

  return (
    <div
      ref={ref}
      data-overlay-layer=""
      className="fixed top-0 left-0 z-90 inline-flex h-7 max-w-60 items-center gap-1.5 rounded-[7px] bg-raised px-2 text-ui font-medium text-primary shadow-menu pointer-events-none"
      aria-hidden
    >
      <Glyph icon={BubbleChatIcon} className="size-3.25 shrink-0 text-control-on" />
      <span className="min-w-0 truncate">{settling.title}</span>
      {settling.count > 1 && (
        <span className="shrink-0 text-caption text-tertiary">+{settling.count - 1}</span>
      )}
    </div>
  )
}

/**
 * Global portal overlay for sidebar session drags into composers: draws dashed rings on every
 * eligible composer as soon as drag starts (solid focus ring + tint on hover), a cursor reason
 * tooltip when hovering over an ineligible composer, and the post-drop settle glide animation.
 */
function SessionComposerDragOverlay() {
  const { t } = useTranslation('files')
  const dragging = useSessionDragStore((s) => s.dragging)
  const eligibleComposers = useSessionDragStore((s) => s.eligibleComposers)
  const composerDrop = useSessionDragStore((s) => s.composerDrop)
  const composerBlocked = useSessionDragStore((s) => s.composerBlocked)
  const dragSessionIds = useSessionDragStore((s) => s.dragSessionIds)
  const dragTitle = useSessionDragStore((s) => s.dragTitle)
  const settling = useSessionDragStore((s) => s.composerSettling)

  const hasRings = Boolean(dragging && !dragging.paneId && eligibleComposers.length > 0)
  const visible = hasRings || Boolean(composerBlocked) || Boolean(settling)

  useLayoutEffect(() => {
    if (!visible) return
    notifyOverlayGeometryChange()
    return () => notifyOverlayGeometryChange()
  }, [visible])

  if (typeof document === 'undefined' || !visible) return null

  const badgeText =
    dragSessionIds.length > 1
      ? t('drag.overlayMany', { count: dragSessionIds.length })
      : t('drag.overlaySingle', { name: dragTitle })

  return createPortal(
    <>
      {hasRings &&
        eligibleComposers.map((ring) => {
          const isOver =
            composerDrop !== null &&
            composerDrop.draft === ring.draft &&
            composerDrop.paneId === ring.paneId
          return (
            <div
              key={`${ring.paneId ?? 'main'}:${ring.draft}`}
              data-overlay-layer=""
              data-session-composer-ring=""
              className="kb-mobile-composer-ring kb-desktop-composer-ring"
              data-over={isOver || undefined}
              style={{
                left: ring.rect.left,
                top: ring.rect.top,
                width: ring.rect.right - ring.rect.left,
                height: ring.rect.bottom - ring.rect.top,
              }}
            >
              <span className="kb-mobile-composer-ring__badge">{badgeText}</span>
            </div>
          )
        })}
      {composerBlocked && (
        <div
          data-overlay-layer=""
          data-session-composer-blocked=""
          role="tooltip"
          style={{
            left: Math.min(composerBlocked.x + 14, window.innerWidth - 260),
            top: Math.min(composerBlocked.y + 16, window.innerHeight - 40),
          }}
          className="pointer-events-none fixed z-95 max-w-64 rounded-lg bg-toast px-2.5 py-1 text-caption font-medium text-toast-foreground shadow-toast"
        >
          {composerBlocked.reason}
        </div>
      )}
      {settling && (
        <SettlingSessionChipGhost
          key={settling.id}
          settling={settling}
          onDone={clearSessionComposerSettling}
        />
      )}
    </>,
    document.body,
  )
}

function SessionChip({ sessionId }: { sessionId: string | undefined }) {
  const overComposer = useSessionDragStore((s) => s.composerDrop !== null)
  const blocked = useSessionDragStore((s) => s.composerBlocked !== null)
  const summary = useSessionsStore((s) => (sessionId ? s.byId[sessionId] : undefined))
  // Huli: a row of the picked ones carries them all, which the chip counts.
  const count = useSessionSelection((s) =>
    sessionId ? (selectionFor(sessionId, s.ids)?.length ?? 1) : 1,
  )
  const visible = Boolean(summary)
  useLayoutEffect(() => {
    if (!visible) return
    notifyOverlayGeometryChange()
    return () => notifyOverlayGeometryChange()
  }, [visible])
  if (!summary || blocked) return null
  if (overComposer) {
    return (
      <div
        data-overlay-layer=""
        className="flex h-7 max-w-60 -rotate-2 items-center gap-1.5 rounded-[7px] bg-raised px-2 text-ui font-medium text-primary shadow-menu"
      >
        <Glyph icon={BubbleChatIcon} className="size-3.25 shrink-0 text-control-on" />
        <span className="min-w-0 truncate">{sessionTitle(summary)}</span>
        {count > 1 && <span className="shrink-0 text-caption text-tertiary">+{count - 1}</span>}
      </div>
    )
  }
  return (
    <div
      data-overlay-layer=""
      className="flex h-8 max-w-60 items-center gap-[9px] rounded-lg bg-surface py-1.5 pr-2.5 pl-2 text-ui text-primary shadow-menu"
    >
      <AgentMark agent={summary.agentId} size={14} hostId={hostOfSession(summary)} />
      <span className="min-w-0 truncate">{sessionTitle(summary)}</span>
      {count > 1 && (
        <span className="-mr-0.5 shrink-0 rounded-full bg-muted px-1.5 text-hint text-secondary tabular-nums">
          {count}
        </span>
      )}
    </div>
  )
}

/** The room the drop marked, over the panes, in the split's own coordinates. */
export function DropHint() {
  const drop = useSessionDragStore((s) => s.drop)
  const ref = useRef<HTMLDivElement>(null)
  const box: Box | null = drop?.box ?? null
  const visible = box !== null
  useLayoutEffect(() => {
    if (!box) return
    const element = ref.current
    const parent = element?.offsetParent?.getBoundingClientRect()
    if (element && parent) {
      element.style.transform = `translate(${box.left - parent.left}px, ${box.top - parent.top}px)`
      element.style.width = `${box.right - box.left}px`
      element.style.height = `${box.bottom - box.top}px`
    }
    notifyOverlayGeometryChange()
  }, [box])
  useLayoutEffect(() => {
    if (!visible) return
    return () => notifyOverlayGeometryChange()
  }, [visible])
  if (!box) return null
  return (
    <div
      ref={ref}
      aria-hidden
      data-overlay-layer=""
      className="pointer-events-none absolute top-0 left-0 z-20 animate-in rounded-card bg-selection fade-in ring-1 ring-focus animation-duration-(--duration-fast)"
    />
  )
}
