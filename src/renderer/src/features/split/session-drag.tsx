import { useLayoutEffect, useRef } from 'react'
import {
  DragDropProvider,
  DragOverlay,
  PointerSensor,
  type DragEndEvent,
  type DragMoveEvent,
  type DragStartEvent,
} from '@dnd-kit/react'
import { Folder01Icon } from '@hugeicons/core-free-icons'
import { AgentMark } from '@renderer/components/agents/agent-mark'
import { DragFeedback, lightPlugins } from '@renderer/components/drag-feedback'
import { dropIntoFolder } from '@renderer/features/session-folders/drag'
import { rowDragEnded, rowDragMoved, rowDragStarted } from '@renderer/features/sidebar/row-drag'
import { notifyOverlayGeometryChange } from '@renderer/features/browser/overlay-cover'
import { SUBAGENT_ICON } from '@renderer/features/session/subagent/icon'
import {
  dropIntoComposer,
  overComposer,
} from '@renderer/features/session/composer/session-mentions'
import { Glyph } from '@renderer/features/shell/glyph'
import { selectionFor, useSessionSelection } from '@renderer/stores/session-selection'
import { hostOfSession, sessionTitle, useSessionsStore } from '@renderer/stores/sessions'
import { dropViewAt } from '@renderer/stores/view'
import {
  splitSize,
  dragEnded,
  dragMoved,
  dragStarted,
  InSessionDrag,
  useSessionDragStore,
  viewOf,
  type SessionDragData,
} from './session-drag-model'
import type { Box } from './layout'

const MOUSE_DRAG_DISTANCE_PX = 8
const pointerDefaults = PointerSensor.defaults.activationConstraints
const sensors = [
  PointerSensor.configure({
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
  }
  const move = (event: DragMoveEvent) => {
    // The operation's position is still the one before this move; the move's own is `to`.
    const point = event.to ?? pointerOf(event)
    // Huli: over the sidebar, the drop is the sidebar's: a row's new place or another project;
    // over a composer it mentions the session. Neither marks a pane for it.
    const sidebar = rowDragMoved(point)
    dragMoved(point, sidebar || overComposer(event.operation.target?.data))
  }
  const end = (event: DragEndEvent) => {
    const drop = dragEnded(event.canceled)
    const { source, target } = event.operation
    const taken =
      !event.canceled &&
      (dropIntoComposer(source?.data, target?.data) || dropIntoFolder(source?.data, target?.data))
    if (rowDragEnded(event.canceled || taken) || taken) return
    const size = splitSize()
    if (!drop || !size) return
    const view = viewOf(drop.data)
    if (view) dropViewAt(view, drop.place, size)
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

function SessionChip({ sessionId }: { sessionId: string | undefined }) {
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
  if (!summary) return null
  return (
    <div
      data-overlay-layer=""
      className="flex h-8 max-w-60 items-center gap-[9px] rounded-lg bg-surface py-1.5 pr-2.5 pl-2 text-ui text-primary shadow-menu"
    >
      {summary.origin === 'subagent' ? (
        <Glyph icon={SUBAGENT_ICON} size={14} className="shrink-0 text-secondary" />
      ) : (
        <AgentMark agent={summary.agentId} size={14} hostId={hostOfSession(summary)} />
      )}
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
