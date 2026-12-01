// Huli: the folder the test files' own home folders (home.ts) are made in, one per run, removed
// at its end with whatever a file left there, such as the home of a file whose tests were all
// skipped, which runs no `afterAll`.

import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { TestProject } from 'vitest/node'

declare module 'vitest' {
  export interface ProvidedContext {
    testHomes: string
  }
}

export default function setup(project: TestProject): () => void {
  const homes = mkdtempSync(path.join(os.tmpdir(), 'kite-test-homes-'))
  project.provide('testHomes', homes)
  return () => {
    try {
      rmSync(homes, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
    } catch {
      // A process a test left running may still hold a file there; the temp folder keeps it.
    }
  }
}
