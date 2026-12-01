// Huli: every test file runs in a process with a home folder of its own, made fresh before the
// file's modules load and removed after it (homes.ts removes what is left at the end of the run),
// so that no test reads or writes the owner's real agent data (`~/.claude`, `~/.codex`,
// `~/.gemini`, `%APPDATA%`, `%LOCALAPPDATA%`) or settings. `os.homedir()` reads `USERPROFILE` on
// Windows and `HOME` elsewhere.

import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, inject } from 'vitest'

// Variables that move an agent's or an app's own folder, which would lead back to the owner's.
const MOVED = [
  'CLAUDE_CONFIG_DIR',
  'CODEX_HOME',
  'DSH_HOME',
  'CODEBUDDY_CONFIG_DIR',
  'GEMINI_CLI_HOME',
  'KITE_CLAUDE_DESKTOP_DATA',
  'KETTU_USER_DATA',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
  'XDG_STATE_HOME',
  'XDG_CACHE_HOME',
]

const home = mkdtempSync(path.join(inject('testHomes'), 'home-'))
process.env.HOME = home
process.env.USERPROFILE = home
for (const name of MOVED) delete process.env[name]
if (process.platform === 'win32') {
  const drive = path.parse(home).root.replace(/[\\/]+$/, '')
  process.env.HOMEDRIVE = drive
  process.env.HOMEPATH = home.slice(drive.length)
  process.env.APPDATA = path.join(home, 'AppData', 'Roaming')
  process.env.LOCALAPPDATA = path.join(home, 'AppData', 'Local')
  mkdirSync(process.env.APPDATA, { recursive: true })
  mkdirSync(process.env.LOCALAPPDATA, { recursive: true })
}
if (os.homedir() !== home) {
  throw new Error(`The test home is not the home folder: ${os.homedir()} is`)
}

afterAll(() => {
  try {
    rmSync(home, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  } catch {
    // A process a test left running may still hold a file there; the run's end removes it.
  }
})
