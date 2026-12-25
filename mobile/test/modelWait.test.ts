import { expect, it } from 'vitest'
import { modelWaitText } from '../src/modelWait'

it('distinguishes first output, pauses after output and explicit retries on the phone', () => {
  expect(modelWaitText(undefined)).toBe('等待模型响应')
  expect(modelWaitText({ since: 1 })).toBe('等待模型响应')
  expect(modelWaitText({ since: 1, responded: true })).toBe('正在准备下一步')
  expect(modelWaitText({ since: 1, attempt: 2 })).toBe('等待模型响应 · 第 2 次重试')
  expect(modelWaitText({ since: 1, attempt: 2, maxAttempts: 4, responded: true })).toBe(
    '等待模型响应 · 第 2/4 次重试',
  )
})
