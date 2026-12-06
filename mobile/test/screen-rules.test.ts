// The phone's screen rules, apart from React and the device: when a failed thread read is tried
// again.

import { describe, expect, it } from 'vitest'
import { RETRY_FIRST, RETRY_MOST, readRetryWait } from '../src/threadRetry'

describe('a thread read that failed', () => {
  it('is tried again, waiting longer each time up to the most', () => {
    const lost = { code: 'host_restarted' }
    expect(readRetryWait(lost, 0)).toBe(RETRY_FIRST)
    expect(readRetryWait(lost, 1)).toBe(RETRY_FIRST * 2)
    expect(readRetryWait(new TypeError('Network request failed'), 3)).toBe(RETRY_FIRST * 8)
    expect(readRetryWait(lost, 20)).toBe(RETRY_MOST)
  })

  it('is not tried again for a session the computer does not have', () => {
    expect(readRetryWait({ code: 'not_found', message: 'Unknown session' }, 0)).toBeNull()
    expect(readRetryWait({ code: 'not_found' }, 5)).toBeNull()
  })
})
