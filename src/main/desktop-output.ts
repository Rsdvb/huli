import { basename, dirname, join } from 'node:path'

// Kite loads the app from a CommonJS chunk under out/main/chunks. The entry itself
// lives in out/main. All desktop assets are siblings of main in either case.
export function desktopOutputDir(bundleDir: string): string {
  const main = basename(bundleDir) === 'chunks' ? dirname(bundleDir) : bundleDir
  return dirname(main)
}

export function desktopFile(...parts: string[]): string {
  return join(desktopOutputDir(__dirname), ...parts)
}
