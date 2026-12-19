// Run from the repository root with node src/renderer/src/lib/markdown-stream.bench.mjs.
// Compare the actual baseline splitter without checking it out. No DOM, timers or network.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { performance } from 'node:perf_hooks'
import { stdout } from 'node:process'
import { createServer } from 'vite'

const dir = 'src/renderer/src/features/session/markdown'
const path = dir + '/chunks.ts'
const baseline = execFileSync('git', ['show', 'f52290b66:' + path], { encoding: 'utf8' })
const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, watch: null, hmr: false },
  optimizeDeps: { noDiscovery: true },
  plugins: [
    {
      name: 'baseline',
      enforce: 'pre',
      load(id) {
        if (id.endsWith(path + '?baseline')) return baseline
      },
    },
  ],
})
const get = createRequire(import.meta.resolve('streamdown'))
const processor = get('unified')
  .unified()
  .use(get('remark-parse').default)
  .use(get('remark-gfm').default)
  .use(get('remark-rehype').default)

const intro = 'See [guide][doc] and note[^a].\n\n[doc]: https://example.org\n\n[^a]: A note.\n\n'
const paragraph = 'A plain paragraph in a long streaming reply. '.repeat(6) + '\n\n'

function measure(splitter, refs, kib, batch, parse) {
  const length = kib * 1024
  const input = (intro + paragraph.repeat(Math.ceil(length / paragraph.length))).slice(0, length)
  let text = ''
  let previous
  let characters = 0
  let steps = 0
  const rendered = new Map()
  const start = performance.now()
  for (let pos = 0; pos < length; pos += batch) {
    const delta = input.slice(pos, pos + batch)
    text += delta
    const split = splitter.splitIntoChunks(text, true, previous, delta)
    const changed = previous?.settled !== split.settled || previous?.references !== split.references
    for (let i = changed ? 0 : split.settled.length; i <= split.settled.length; i++) {
      const last = i === split.settled.length
      const chunk = splitter.chunkAt(split, i)
      const { prefix, suffix } = refs ? refs.referenceContext(split.references, i, chunk, last) : {}
      const old = rendered.get(i)
      if (
        old &&
        old.chunk === chunk &&
        old.prefix === prefix &&
        old.suffix === suffix &&
        old.last === last
      )
        continue
      rendered.set(i, { chunk, prefix, suffix, last })
      const { source, scope } = refs
        ? refs.renderInput(chunk, prefix, suffix, last)
        : { source: chunk }
      const blocks = scope ? [source] : splitter.parseMarkdownBlocks(source)
      for (const block of blocks) {
        characters += block.length
        if (parse) {
          const root = processor.runSync(processor.parse(block))
          if (scope) refs.localContent(scope)(root)
        }
      }
    }
    previous = split
    steps++
  }
  const ms = performance.now() - start
  assert.equal(previous.settled.join('') + previous.tail, input)
  assert.equal(previous.settled.length > 0, !!refs)
  return { steps, characters, ms: +ms.toFixed(1) }
}

try {
  const old = await vite.ssrLoadModule('/' + path + '?baseline')
  const current = await vite.ssrLoadModule('/' + path)
  const refs = await vite.ssrLoadModule('/' + dir + '/references.ts')
  for (const [batch, parse, rounds] of [
    [256, false, 5],
    [4096, true, 3],
  ]) {
    for (const kib of [8, 100, 500]) {
      for (const [name, splitter, context] of [
        ['baseline', old, null],
        ['current', current, refs],
      ]) {
        const results = Array.from({ length: kib === 8 ? 1 : rounds }, () =>
          measure(splitter, context, kib, batch, parse),
        )
        const median = results.sort((a, b) => a.ms - b.ms)[Math.floor(results.length / 2)]
        if (kib !== 8)
          stdout.write(JSON.stringify({ name, kib, batch, parse, rounds, ...median }) + '\n')
      }
    }
  }
} finally {
  await vite.close()
}
