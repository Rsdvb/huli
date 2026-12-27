import { isPointWithinSortableDropBounds, isSortableGroupLifted } from '@shared/sidebar-sortable'
import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  DragDropProvider,
  useDragDropManager,
  type DragEndEvent,
  type DragMoveEvent,
  type DragOverEvent,
  type DragStartEvent,
} from '@dnd-kit/react'
import { isSortable, useSortable } from '@dnd-kit/react/sortable'
import { DragFeedback, lightPlugins } from '@renderer/components/drag-feedback'
import { tabSensors } from '@renderer/components/tab-sensors'
import { InSessionDrag } from '@renderer/features/split/session-drag-model'
import { cn } from '@renderer/lib/utils'
import { finishPinDrag, startProjectOrBotPinDrag, updatePinDragPointer } from './pin-drag-drop'

// How far a pointer may travel during a held press that still counts as a click on the heading.
const PRESS_TRAVEL = 10

// The list a group belongs to: its groups' type, so they collide only with one another.
const ListType = createContext('')

/**
 * Groups the user can drag into another order, each a `SortableGroup` inside, such as the
 * sidebar's folders. A group dropped outside the list goes back to its place.
 *
 * Huli: inside the session drag's scope (the sidebar), the list joins that drag's manager rather
 * than opening one of its own, whose scope took the session rows inside the groups away from the
 * split's and the folders' drops. Each list's groups take a type of their own, so a session or
 * another list's group never lands among them.
 */
export function SortableList({
  onMove,
  onPress,
  onPreview,
  dragPinKind,
  className,
  children,
}: {
  className?: string
  /** `id` is the group that moved, which `from` misses once the list changed during the drag. */
  onMove: (from: number, to: number, id: string) => void
  /** A press held long enough to pick a group up and let go where it began, as a click. */
  onPress?: (id: string) => void
  /** Live drag position while dragging over the list; cleared on drag end. */
  onPreview?: (preview: { from: number; to: number } | null) => void
  /** When set, dragging an item into the top Pinned section pins it globally. */
  dragPinKind?: 'project' | 'bot'
  children: ReactNode
}) {
  const type = useId()
  const shared = useContext(InSessionDrag)
  const list = useRef<HTMLDivElement>(null)
  const [drawn, setDrawn] = useState(0)
  const dragStart = (event: DragStartEvent) => {
    const source = event.operation.source ?? null
    if (!dragPinKind || !isSortable(source) || source.type !== type) return
    startProjectOrBotPinDrag(dragPinKind, String(source.id))
    updatePinDragPointer(event.operation.position.current)
  }
  const dragMove = (event: DragMoveEvent) => {
    const source = event.operation.source ?? null
    if (!dragPinKind || !isSortable(source) || source.type !== type) return
    updatePinDragPointer(event.to ?? event.operation.position.current)
  }
  const dragOver = (event: DragOverEvent) => {
    if (!onPreview) return
    const source = event.operation.source ?? null
    if (!isSortable(source) || source.type !== type) return
    onPreview({ from: source.initialIndex, to: source.index })
  }
  const dragEnded = (event: DragEndEvent) => {
    const source = event.operation.source ?? null
    if (!isSortable(source) || source.type !== type) return
    onPreview?.(null)
    if (dragPinKind && finishPinDrag(event.canceled)) {
      setDrawn((value) => value + 1)
      return
    }
    if (event.canceled) return
    const { initial, current } = event.operation.position
    const eventType = event.nativeEvent?.type ?? ''
    const isPointerEvent = eventType.startsWith('pointer') || eventType.startsWith('mouse')
    if (source.index === source.initialIndex) {
      const travel = Math.hypot(current.x - initial.x, current.y - initial.y)
      if (isPointerEvent && travel < PRESS_TRAVEL) {
        onPress?.(String(source.id))
      }
      return
    }
    const listBox = list.current?.getBoundingClientRect() ?? null
    const sidebarBox = list.current?.closest('.ui-as-side')?.getBoundingClientRect() ?? null
    if (
      !isPointWithinSortableDropBounds({
        point: current,
        listRect: listBox,
        containerRect: sidebarBox,
        isPointerEvent,
      })
    ) {
      // Tear down both the list DOM and DragDropProvider together so active drop animations cannot
      // leave the fresh DOM out of sync with store order.
      setDrawn((value) => value + 1)
      return
    }
    onMove(source.initialIndex, source.index, String(source.id))
  }
  const body = (
    <ListType.Provider value={type}>
      <div ref={list} key={drawn} className={cn('flex shrink-0 flex-col', className)}>
        {children}
      </div>
    </ListType.Provider>
  )
  return shared ? (
    <>
      <ListEnd
        onDragStart={dragPinKind ? dragStart : undefined}
        onDragMove={dragPinKind ? dragMove : undefined}
        onDragEnd={dragEnded}
        onDragOver={onPreview ? dragOver : undefined}
      />
      {body}
    </>
  ) : (
    <DragDropProvider
      sensors={tabSensors}
      plugins={lightPlugins}
      onDragStart={dragPinKind ? dragStart : undefined}
      onDragMove={dragPinKind ? dragMove : undefined}
      onDragOver={onPreview ? dragOver : undefined}
      onDragEnd={dragEnded}
    >
      <DragFeedback />
      {body}
    </DragDropProvider>
  )
}

/** Hears the end of every drag of the enclosing manager, with the latest handler. */
function ListEnd({
  onDragStart,
  onDragMove,
  onDragEnd,
  onDragOver,
}: {
  onDragStart?: (event: DragStartEvent) => void
  onDragMove?: (event: DragMoveEvent) => void
  onDragEnd: (event: DragEndEvent) => void
  onDragOver?: (event: DragOverEvent) => void
}) {
  const manager = useDragDropManager()
  const ended = useEffectEvent(onDragEnd)
  const over = useEffectEvent((event: DragOverEvent) => onDragOver?.(event))
  const started = useEffectEvent((event: DragStartEvent) => onDragStart?.(event))
  const moved = useEffectEvent((event: DragMoveEvent) => onDragMove?.(event))
  const hearsOver = onDragOver !== undefined
  const hearsMoves = onDragMove !== undefined
  useEffect(() => manager?.monitor.addEventListener('dragend', (event) => ended(event)), [manager])
  useEffect(() => {
    if (!hearsOver) return
    return manager?.monitor.addEventListener('dragover', (event) => over(event))
  }, [manager, hearsOver])
  useEffect(() => {
    if (!hearsMoves) return
    const stops = [
      manager?.monitor.addEventListener('dragstart', (event) => started(event)),
      manager?.monitor.addEventListener('dragmove', (event) => moved(event)),
    ]
    return () => {
      for (const stop of stops) stop?.()
    }
  }, [manager, hearsMoves])
  return null
}

/** One group of a `SortableList`, picked up by the element `children` gives `handleRef`. */
export function SortableGroup({
  id,
  index,
  disabled,
  as: Tag = 'div',
  label,
  chip = label,
  className,
  host,
  children,
}: {
  id: string
  index: number
  /** Both ways, or one: a group that stays put may still take others beside it. */
  disabled: boolean | { draggable?: boolean; droppable?: boolean }
  as?: 'div' | 'section'
  label?: string
  /** Huli: the name the drag's chip shows under the pointer, where one shows; `label` else. */
  chip?: string
  className?: string
  /** The computer the item lives on, which hovering a row in the Flat arrangement points out. */
  host?: string
  children: (handleRef: (element: Element | null) => void) => ReactNode
}) {
  const type = useContext(ListType)
  const data = useMemo(() => ({ chip }), [chip])
  const { ref, handleRef, isDragging, isDropping } = useSortable({
    id,
    index,
    disabled,
    data,
    type,
    accept: type,
    group: type,
    sensors: tabSensors,
  })
  const lifted = isSortableGroupLifted({ isDragging, isDropping })
  return (
    <Tag
      ref={ref}
      aria-label={label}
      className={className ?? 'kettu-side-sortable'}
      data-row-host={host}
      data-dragging={lifted || undefined}
    >
      {children(handleRef)}
    </Tag>
  )
}
