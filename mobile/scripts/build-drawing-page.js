// Writes the page that draws a reply's diagrams, with Mermaid in it, as a module of one string:
// src/ui/session/drawing-page.generated.js. metro.config.js runs it, so every build and every dev
// server has it, and it is not committed: it is Mermaid's own bundle and drawing-page.js.

const { existsSync, readFileSync, writeFileSync } = require('node:fs')
const path = require('node:path')

const root = path.join(__dirname, '..')
const target = path.join(root, 'src/ui/session/drawing-page.generated.js')

/** Script text that no character of ends the element it stands in. */
const inline = (script) => script.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--')

/** ASCII only: Hermes keeps such a string in half the memory. */
const ascii = (text) =>
  text.replace(/[^\x00-\x7f]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`)

function page() {
  const mermaid = readFileSync(path.join(root, 'node_modules/mermaid/dist/mermaid.min.js'), 'utf8')
  const draw = readFileSync(path.join(__dirname, 'drawing-page.js'), 'utf8')
  const policy =
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:"
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><style>body{margin:0;width:720px}</style></head><body><script>${ascii(inline(mermaid))}</script><script>${ascii(inline(draw))}</script></body></html>`
}

function build() {
  const text = `module.exports = { DRAWING_PAGE: ${JSON.stringify(page())} }\n`
  // Written only when it changed, so a dev server does not reload for it.
  if (!existsSync(target) || readFileSync(target, 'utf8') !== text) writeFileSync(target, text)
}

module.exports = { build }
if (require.main === module) build()
