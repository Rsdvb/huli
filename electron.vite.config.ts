import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { cn } from 'cn/vite'
import { pageRuntime } from './tools/build/page-runtime'
import { pdfjsData } from './tools/build/pdfjs-data'
import { ssh2PureJs } from './tools/build/ssh2-pure-js'
import { thirdPartyNotices } from './tools/build/third-party-notices'
import { devBrand } from './tools/huli/dev-brand.mjs'

const sharedAlias = { '@shared': resolve('src/shared') }
const notices = thirdPartyNotices(resolve('.'))
const runtime = (): ReturnType<typeof pageRuntime> =>
  pageRuntime(resolve('src/shared/artifact-runtime/runtime.ts'))
// Huli: Kite's name and artwork in `pnpm dev`; a release build runs tools/huli/rebrand.mjs.
const brand = (): ReturnType<typeof devBrand> => devBrand(resolve('.'))

export default defineConfig({
  main: {
    resolve: { alias: sharedAlias },
    plugins: [ssh2PureJs(), notices(), runtime(), brand()],
    build: {
      rolldownOptions: {
        // V8 keeps a file's text, which main, each host and each worker hold for as long as they
        // run, at one byte a character only when all of it is ASCII, else at two. So the Chinese
        // copy is escaped and the doc comments, some of them not ASCII, are left out. The hosts'
        // `?modulePath` builds inherit this.
        output: { charset: 'ascii', comments: { legal: true, annotation: true, jsdoc: false } },
      },
    },
  },
  preload: {
    resolve: { alias: sharedAlias },
    plugins: [notices()],
    // Each page's preload is one file, since a sandboxed preload can require no chunk of its own.
    build: {
      isolatedEntries: true,
      rolldownOptions: {
        input: {
          index: resolve('src/preload/index.ts'),
          tray: resolve('src/preload/tray.ts'),
          overlay: resolve('src/preload/overlay.ts'),
          'computer-overlay': resolve('src/preload/computer-overlay.ts'),
          // Huli: the mini window's and the screenshot overlay's.
          mini: resolve('src/preload/mini.ts'),
          capture: resolve('src/preload/capture.ts'),
        },
      },
    },
  },
  renderer: {
    resolve: {
      alias: [
        { find: '@shared', replacement: resolve('src/shared') },
        { find: '@renderer', replacement: resolve('src/renderer/src') },
        // The shadcn CLI imports cn from the package; give it the theme-aware instance.
        { find: /^cn$/, replacement: resolve('src/renderer/src/lib/utils.ts') },
      ],
    },
    // Full tables depend only on the theme, so tests can use the committed file as is.
    plugins: [
      react(),
      tailwindcss(),
      cn({ full: true, out: 'src/lib/cn-tables.ts' }),
      notices(),
      runtime(),
      pdfjsData(),
      brand(),
    ],
    build: {
      minify: true,
      rolldownOptions: {
        input: {
          index: resolve('src/renderer/index.html'),
          tray: resolve('src/renderer/tray.html'),
          overlay: resolve('src/renderer/overlay.html'),
          'computer-overlay': resolve('src/renderer/computer-overlay.html'),
          mini: resolve('src/renderer/mini.html'),
          capture: resolve('src/renderer/capture.html'),
        },
        // As main's: a page keeps each script's text, at two bytes a character once one is not ASCII.
        output: { charset: 'ascii' },
      },
    },
  },
})
