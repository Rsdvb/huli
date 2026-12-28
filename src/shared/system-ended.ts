// Huli: a note the app leaves when the computer shuts down or signs out under it. The next start
// then knows that nobody quit the app, and goes on with what was cut off.

export const SYSTEM_ENDED_FILE = 'system-ended.json'

/** When the system ended the app, as `text` of the note says; null when it says nothing. */
export function systemEndedAt(text: string): number | null {
  try {
    const { at } = JSON.parse(text) as { at?: unknown }
    return typeof at === 'number' && Number.isFinite(at) && at > 0 ? at : null
  } catch {
    return null
  }
}
