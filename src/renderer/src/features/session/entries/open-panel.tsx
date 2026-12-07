import { useEffect, useState, type ComponentProps } from 'react'
import { Collapsible, CollapsibleContent } from '@renderer/components/ui/collapsible'

type PanelProps = Omit<ComponentProps<'div'>, 'hidden'> & {
  open: boolean
  [data: `data-${string}`]: string | undefined
}

/**
 * A controlled collapsible's panel that starts open, drawn as a plain block until it is first
 * closed. Base UI's panel reads its computed style when it mounts, and inside a thread item that
 * `content-visibility` skips that forced the style and layout of the whole item: the changes card
 * of each of the 120 turns of an older page cost 4 ms that way, 0.5 s as the page loaded. At the
 * first close the panel takes over, mounted open, and closes the frame after with its transition.
 */
export function OpenPanel({ open, children, ...props }: PanelProps) {
  const [armed, setArmed] = useState(!open)
  // Whether the panel has been drawn open once, so that the first close can animate.
  const [settled, setSettled] = useState(!open)
  if (!armed && !open) setArmed(true)
  useEffect(() => {
    if (!armed || settled) return
    const frame = requestAnimationFrame(() => setSettled(true))
    return () => cancelAnimationFrame(frame)
  }, [armed, settled])
  if (!armed) return <div {...props}>{children}</div>
  return (
    <Collapsible open={settled ? open : true}>
      <CollapsibleContent {...props} keepMounted={false}>
        {children}
      </CollapsibleContent>
    </Collapsible>
  )
}
