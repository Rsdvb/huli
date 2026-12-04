// The computers unpaired while the app runs. A screen still closing after its computer went writes
// its draft, its thread or its seen marks on unmount; the writers look here first, so nothing of an
// unpaired computer is kept again. Pairing it again takes it off.

const removed = new Set<string>()

export function markRemoved(computer: string): void {
  removed.add(computer)
}

export function markPaired(computer: string): void {
  removed.delete(computer)
}

export function isRemoved(computer: string): boolean {
  return removed.has(computer)
}
