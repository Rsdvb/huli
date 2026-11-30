// Huli: what the review demo computer starts from and goes back to every night (tools/huli/README.md,
// Review demo computer): a tiny project whose files the demo stories in demo.ts read and edit, which
// a test keeps in step, and the prompts of the sessions that already show some work when a reviewer
// first connects. The daemon writes the project and plays the prompts (src/daemon/demo.ts).

/** The demo project's name, as the project list shows it. */
export const DEMO_PROJECT_NAME = 'kite-demo-app'

export const DEMO_PROJECT_FILES: Record<string, string> = {
  'README.md': `# Kite demo app

A tiny TypeScript project for trying Kite.
`,
  'package.json': `{
  "name": "kite-demo-app",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "build": "tsc",
    "test": "node --test test/"
  },
  "devDependencies": {
    "typescript": "^5.9.0"
  }
}
`,
  'tsconfig.json': `{
  "compilerOptions": {
    "strict": true,
    "outDir": "dist"
  }
}
`,
  'src/greeting.ts': `export function greet(name: string): string {
  return \`Hello, \${name}!\`
}
`,
  'src/date.ts': `export function formatDate(date: Date): string {
  return \`\${date.getFullYear()}-\${date.getMonth()}-\${date.getDate()}\`
}
`,
  'test/greeting.test.ts': `import assert from 'node:assert/strict'
import { test } from 'node:test'
import { greet } from '../src/greeting.ts'

test('greets a new user', () => {
  assert.equal(greet('Ada'), 'Hello, Ada!')
})
`,
}

/** The first message of each session the demo starts with, oldest first. */
export const DEMO_SEED_PROMPTS = [
  'Add the scripts a newcomer needs to the README.',
  'Add a friendly greeting for returning users.',
]
