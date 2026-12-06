import { resolve } from 'node:path'
import type { Plugin } from 'vite'
import { defineConfig } from 'vitest/config'
import { pageRuntime } from './tools/build/page-runtime.ts'
import { sandboxShim } from './tools/build/sandbox-shim.ts'
import { HULI_TESTS, INTEGRATION_TESTS, ISOLATED_UNIT_TESTS } from './tools/testing/projects.mjs'

// Replaces barrel imports from `@hugeicons/core-free-icons` (~42 MB across thousands of ESM files)
// with lightweight icon stubs in Node tests so no test pays a ~900 ms / ~100 MB import tax.
function hugeiconsStub(): Plugin {
  const IMPORT_RE = /^\s*import\s*\{([^}]+)\}\s*from\s*['"]@hugeicons\/core-free-icons['"]\s*;?/gm
  return {
    name: 'kettu:test-hugeicons-stub',
    enforce: 'pre',
    transform(code, id) {
      if (!code.includes('@hugeicons/core-free-icons') || id.includes('node_modules')) return null
      return code.replace(IMPORT_RE, (_match, specifiers: string) => {
        const names = specifiers
          .split(',')
          .map((part) => part.trim())
          .filter(Boolean)
          .map((part) => {
            const parts = part.split(/\s+as\s+/)
            return (parts[1] ?? parts[0]!).trim()
          })
          .filter((name) => !name.startsWith('type '))
        return names.map((name) => `const ${name} = [];`).join(' ')
      })
    },
  }
}

export default defineConfig({
  plugins: [
    hugeiconsStub(),
    pageRuntime(resolve('src/shared/artifact-runtime/runtime.ts')),
    sandboxShim(resolve('src/renderer/src/web/sandbox-shim.ts')),
  ],
  resolve: {
    alias: [
      { find: '@shared', replacement: resolve('src/shared') },
      { find: '@renderer', replacement: resolve('src/renderer/src') },
    ],
  },
  test: {
    environment: 'node',
    // Huli: a home folder of each test file's own, never the owner's.
    globalSetup: ['tools/test/homes.ts'],
    setupFiles: ['tools/test/home.ts'],
    // A poll waits for a connection or a file that comes later under a loaded full run; its 1 s
    // default failed there now and then though the thing came.
    expect: { poll: { timeout: 5_000 } },
    // Cap local concurrency to half the machine's cores so full test runs stay fast without
    // exhausting memory or starving interactive apps on developer laptops.
    maxWorkers: process.env.CI ? undefined : '50%',
    // A full run on Windows starts processes and writes files many times slower than on Linux,
    // so tests that write a few hundred files outlast the defaults there.
    // Huli: there, a worker per core also starts hundreds of short processes in a burst that an
    // antivirus scans one by one, which stutters the owner's machine; a quarter of the cores keeps
    // a full run near its speed without that.
    ...(process.platform === 'win32'
      ? { testTimeout: 20_000, hookTimeout: 30_000, maxWorkers: '25%' }
      : {}),
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['src/**/*.test.ts'],
          exclude: [
            '**/node_modules/**',
            '**/.git/**',
            ...INTEGRATION_TESTS,
            ...ISOLATED_UNIT_TESTS,
            ...HULI_TESTS,
          ],
          // Huli: forks, since tools/test/home.ts moves the home folder through the environment,
          // which a worker thread's os.homedir() never sees.
          pool: 'forks',
          isolate: false,
        },
      },
      {
        extends: true,
        test: {
          name: 'isolated',
          include: ISOLATED_UNIT_TESTS,
          pool: 'forks',
          isolate: true,
        },
      },
      {
        extends: true,
        test: {
          name: 'integration',
          include: INTEGRATION_TESTS,
          pool: 'forks',
          isolate: true,
        },
      },
      // Huli: Kite Cloud's tests, the tools' and mobile/test, which checks the phone's React-free
      // modules and its contract with the host.
      {
        extends: true,
        // mobile/tsconfig.json extends expo's, which CI's test job does not install.
        tsconfig: resolve(__dirname, 'tsconfig.node.json'),
        test: {
          name: 'huli',
          include: HULI_TESTS,
          pool: 'forks',
          isolate: true,
        },
      },
    ],
  },
})
