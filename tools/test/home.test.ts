// Huli: tests run in a home folder of their own, which every way of reading it gives.

import os from 'node:os'
import path from 'node:path'
import { describe, expect, inject, it } from 'vitest'

describe('the test home', () => {
  it('is a fresh folder in the temp folder, whatever reads it', () => {
    const home = os.homedir()
    expect(path.dirname(home)).toBe(inject('testHomes'))
    expect(path.dirname(path.dirname(home))).toBe(os.tmpdir())
    expect(path.basename(home)).toMatch(/^home-/)
    expect(process.env.HOME).toBe(home)
    expect(process.env.USERPROFILE).toBe(home)
    expect(process.env.CLAUDE_CONFIG_DIR).toBeUndefined()
    expect(process.env.CODEX_HOME).toBeUndefined()
  })

  it.runIf(process.platform === 'win32')('holds the app data folders on Windows', () => {
    const home = os.homedir()
    expect(process.env.APPDATA).toBe(path.join(home, 'AppData', 'Roaming'))
    expect(process.env.LOCALAPPDATA).toBe(path.join(home, 'AppData', 'Local'))
    expect(`${process.env.HOMEDRIVE}${process.env.HOMEPATH}`).toBe(home)
  })
})
