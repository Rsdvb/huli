import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import { ssh2PureJs } from '../build/ssh2-pure-js'

// The adapter runs under Node outside app.asar, without npm resolution.
export default defineConfig({
  ssr: { noExternal: true },
  plugins: [ssh2PureJs()],
  build: {
    ssr: true,
    outDir: fileURLToPath(new URL('../../resources/kite-isolation/', import.meta.url)),
    emptyOutDir: false,
    minify: false,
    rolldownOptions: {
      input: fileURLToPath(new URL('./guest-ssh.mjs', import.meta.url)),
      external: [/^node:/],
      output: { format: 'es', entryFileNames: 'guest-ssh.mjs' },
    },
  },
})
