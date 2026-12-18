interface ScrollMetrics {
  contentInset?: { bottom: number }
  contentOffset: { y: number }
  contentSize: { height: number }
  layoutMeasurement: { height: number }
}

// KeyboardAwareLegendList reports the keyboard/dock inset to Legend List even
// on Android, where the native event reports zero for padding-based insets.
export function distanceFromEnd(event: ScrollMetrics, measured?: number): number {
  if (measured !== undefined && Number.isFinite(measured)) return Math.max(0, measured)
  const { contentInset, contentOffset, contentSize, layoutMeasurement } = event
  return Math.max(
    0,
    contentSize.height + (contentInset?.bottom ?? 0) - layoutMeasurement.height - contentOffset.y,
  )
}
