import { describe, expect, it } from 'vitest'
import {
  asksSideInHidden,
  hiddenRemoval,
  promptsHidden,
  removesHiddenSessions,
  wipesHidden,
} from './hidden-sessions'

const both = { closeSession: true, deleteSession: true }

describe('hidden session removal', () => {
  it("deletes Junie's hidden sessions only on the build that was checked", () => {
    expect(hiddenRemoval('junie', both, '26.10.27 (3893.5)')).toBe('delete')
    expect(hiddenRemoval('junie', both, '26.11.13 (4020.10)')).toBeNull()
    expect(hiddenRemoval('junie', both, null)).toBeNull()
    expect(
      hiddenRemoval('junie', { ...both, deleteSession: false }, '26.10.27 (3893.5)'),
    ).toBeNull()
  })

  it('opens none for an agent whose removal was not checked', () => {
    expect(hiddenRemoval('gemini', both, '0.40.0')).toBeNull()
  })

  it("closes agy's hidden sessions from 1.5.9 on, and never lets them be prompted", () => {
    expect(hiddenRemoval('antigravity', both, '1.5.9')).toBe('close-unprompted')
    expect(hiddenRemoval('antigravity', both, '1.5.20')).toBe('close-unprompted')
    expect(hiddenRemoval('antigravity', both, '1.4.3')).toBeNull()
    expect(hiddenRemoval('antigravity', both, null)).toBeNull()
    expect(hiddenRemoval('antigravity', { ...both, closeSession: false }, '1.5.9')).toBeNull()
    expect(promptsHidden('close-unprompted')).toBe(false)
    expect(promptsHidden('close-unprompted', 'side')).toBe(false)
    expect(promptsHidden('delete')).toBe(true)
    expect(promptsHidden('delete', 'titles')).toBe(true)
    expect(promptsHidden(null)).toBe(false)
    expect(wipesHidden('close-unprompted')).toBe(false)
  })

  it("lets agy's side questions alone prompt a hidden session from 1.5.21 on, then wipes it", () => {
    expect(hiddenRemoval('antigravity', both, '1.5.21')).toBe('close-wipe')
    expect(hiddenRemoval('antigravity', both, '1.6.0')).toBe('close-wipe')
    expect(hiddenRemoval('antigravity', { ...both, closeSession: false }, '1.5.21')).toBeNull()
    expect(promptsHidden('close-wipe', 'side')).toBe(true)
    // Lightweight tasks and reports would start an agy process for each reply.
    expect(promptsHidden('close-wipe')).toBe(false)
    expect(promptsHidden('close-wipe', 'titles')).toBe(false)
    expect(promptsHidden('close-wipe', 'options')).toBe(false)
    expect(wipesHidden('close-wipe')).toBe(true)
    expect(removesHiddenSessions('antigravity')).toBe(false)
    expect(asksSideInHidden('antigravity')).toBe(true)
    expect(asksSideInHidden('opencode')).toBe(true)
    expect(asksSideInHidden('deepseek')).toBe(false)
  })
})
