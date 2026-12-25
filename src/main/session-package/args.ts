export function moveSessionArg(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(value)) {
    throw new Error('Not a session id')
  }
  return value
}

/**
 * Huli: a project to move a session into within its own computer, as its host writes it, or none;
 * the host checks it is one of its projects.
 */
export function moveProjectArg(value: unknown): string | null {
  if (value === null) return null
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > 4096 ||
    value.includes('\0')
  ) {
    throw new Error('Not a project folder')
  }
  return value
}

export function chatArg(operation: unknown, value: unknown): ['save' | 'open', string] {
  if (operation === 'save') return [operation, moveSessionArg(value)]
  if (operation === 'open' && value !== null) return [operation, moveProjectArg(value)!]
  throw new Error('Invalid chat file request')
}
