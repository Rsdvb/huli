import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { desktopOutputDir } from './desktop-output'

describe('desktop output paths', () => {
  it.each(['main', 'main/chunks'])('finds the same files from out/%s', (dir) => {
    const out = join('Program Files', '纸鸢', 'resources', 'app.asar', 'out')
    const root = desktopOutputDir(join(out, dir))
    expect(join(root, 'renderer', 'index.html')).toBe(join(out, 'renderer', 'index.html'))
    expect(join(root, 'preload', 'index.js')).toBe(join(out, 'preload', 'index.js'))
  })
})
