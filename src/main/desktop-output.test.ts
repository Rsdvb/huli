import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { desktopOutputDir } from './desktop-output'

describe('desktop output paths', () => {
  it.each(['main', 'main/chunks'])('finds all desktop assets from out/%s', (dir) => {
    const out = join('Program Files', '纸鸢', 'resources', 'app.asar', 'out')
    const root = desktopOutputDir(join(out, dir))
    for (const preload of [
      'index.js',
      'tray.js',
      'mini.js',
      'capture.js',
      'overlay.js',
      'computer-overlay.js',
    ]) {
      expect(join(root, 'preload', preload)).toBe(join(out, 'preload', preload))
    }
    for (const page of [
      'index.html',
      'tray.html',
      'mini.html',
      'capture.html',
      'overlay.html',
      'computer-overlay.html',
    ]) {
      expect(join(root, 'renderer', page)).toBe(join(out, 'renderer', page))
    }
    expect(join(root, 'web')).toBe(join(out, 'web'))
    expect(join(root, 'viewers')).toBe(join(out, 'viewers'))
  })
})
