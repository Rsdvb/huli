// Huli: Kite's own case of the overlay page's requests, kept when Kettu trimmed control.test.ts:
// the user's answer to an upload consent is taken only in its exact shape.

import { describe, expect, it } from 'vitest'
import { parseOverlayRequest } from './control'

describe('parseOverlayRequest and upload consent', () => {
  it("takes the overlay page's answer to a consent", () => {
    expect(parseOverlayRequest({ type: 'consent', id: 3, allow: true, extra: 1 })).toEqual({
      type: 'consent',
      id: 3,
      allow: true,
    })
    expect(parseOverlayRequest({ type: 'consent', id: 3, allow: false })).toEqual({
      type: 'consent',
      id: 3,
      allow: false,
    })
  })

  it('refuses a consent answer of any other shape', () => {
    for (const value of [
      { type: 'consent', id: 3 },
      { type: 'consent', id: 3, allow: 'yes' },
      { type: 'consent', id: 0, allow: true },
      { type: 'consent', id: 1.5, allow: true },
      { type: 'consent', id: '3', allow: true },
    ]) {
      expect(parseOverlayRequest(value)).toBeNull()
    }
  })
})
