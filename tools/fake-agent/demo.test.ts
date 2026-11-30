import { describe, expect, it } from 'vitest'
import { DEMO_PROJECT_FILES } from './demo-project.ts'
import { DEMO_STORIES } from './demo.ts'
import { chooseScenario } from './options.ts'

describe('Huli: the fake agent on the review demo computer', () => {
  it('plays its scripted turn for every prompt, commands and flags included', () => {
    const demo = { FAKE_AGENT_DEMO: '1' }
    for (const prompt of [
      'Add a greeting for returning users',
      '/write notes.md anything',
      '/scenario long-stream --size 900m',
      '/tool-storm --count 100000000',
      '/browser',
      '/terminal',
    ]) {
      const choice = chooseScenario(prompt, demo)
      expect(choice.scenario).toBe('demo-turn')
      expect(choice.text).toBe(prompt)
      expect(choice.options.count).toBe(500)
      expect(choice.options.size).toBe(200 * 1024)
    }
  })

  it('takes commands as before elsewhere', () => {
    expect(chooseScenario('/write notes.md hi', {}).scenario).toBe('write')
    expect(chooseScenario('hello', {}).scenario).toBe('basic-turn')
  })
})

describe("Huli: the demo agent's stories", () => {
  it('read and edit the demo project as the daemon seeds it', () => {
    for (const story of DEMO_STORIES) {
      expect(DEMO_PROJECT_FILES[story.read.path]).toBe(story.read.text)
      expect(DEMO_PROJECT_FILES[story.edit.path]).toBe(story.edit.before)
      expect(story.edit.after).not.toBe(story.edit.before)
    }
  })
})
