import {
  bundledLanguages,
  bundledLanguagesInfo,
  bundledThemes,
  createHighlighter,
  type BundledLanguage,
  type BundledTheme,
  type GrammarState,
  type Highlighter,
  type LanguageRegistration,
  type ThemedToken,
  type ThemeRegistrationAny,
} from 'shiki'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'
import { countCache } from '@renderer/lib/cache-sizes'
import { recordWorkerTask } from '@renderer/lib/perf-spans'
import { tooLargeForHighlight } from '@shared/code-highlight-limit'
import { normalizeCodeLanguage } from '@shared/code-language'
import type {
  CodeHighlighterPlugin,
  CodePluginOptions,
  HighlightOptions,
  HighlightResult,
  ThemeInput,
} from '@streamdown/code'
import { resetEquivalentThemes, tokenize, type Tokenizer } from './code-tokens'
import type { CodeJob, CodeJobResult } from './code-worker'
import CodeWorker from './code-worker?worker'

const CHARS_PER_COST = 64
const MAX_STREAM_PREFIXES = 8

const isWebClient = (): boolean =>
  typeof window !== 'undefined' &&
  (window as { kettu?: { client?: string } }).kettu?.client === 'web'

const ALIASES: Record<string, BundledLanguage> = Object.fromEntries(
  bundledLanguagesInfo.flatMap((info) =>
    (info.aliases ?? []).map((alias) => [alias, info.id as BundledLanguage]),
  ),
)

const SUPPORTED = new Set<string>(Object.keys(bundledLanguages))

function normalizeLanguage(language: string): string {
  return normalizeCodeLanguage(language, ALIASES)
}

function themeName(theme: ThemeInput): string {
  return typeof theme === 'string' ? theme : (theme.name ?? 'custom')
}

function cacheKey(code: string, language: string, light: string, dark: string): string {
  return `${language}:${light}:${dark}\n${code}`
}

function tokenCost(code: string, result: HighlightResult): number {
  let cost = result.tokens.length + Math.ceil(code.length / CHARS_PER_COST)
  for (const line of result.tokens) cost += line.length
  return cost
}

interface CacheEntry {
  cost: number
  result: HighlightResult
}

interface StreamPrefix {
  lang: string
  light: string
  dark: string
  prefix: string
  rows: ThemedToken[][]
  grammarState: GrammarState | undefined
  lastCode: string
  lastResult: HighlightResult
}

const engine = createJavaScriptRegexEngine({ forgiving: true })
let sharedHighlighterPromise: Promise<Highlighter> | null = null
let sharedHighlighter: Highlighter | null = null
const loadedThemes = new Set<string>()
const loadedLangs = new Set<string>(['text', 'plaintext', 'txt'])
const loadingThemes = new Map<string, Promise<void>>()
const loadingLangs = new Map<string, Promise<void>>()

const tokenCache = new Map<string, CacheEntry>()
countCache('codeBlocks', () => tokenCache.size)
let totalCost = 0
const streamPrefixes: StreamPrefix[] = []

function cacheLimits(): { maxEntries: number; maxCost: number } {
  return isWebClient() ? { maxEntries: 120, maxCost: 24_000 } : { maxEntries: 240, maxCost: 60_000 }
}

function getCached(key: string): HighlightResult | undefined {
  const entry = tokenCache.get(key)
  if (!entry) return undefined
  tokenCache.delete(key)
  tokenCache.set(key, entry)
  return entry.result
}

function removeCached(key: string): void {
  const entry = tokenCache.get(key)
  if (!entry) return
  tokenCache.delete(key)
  totalCost -= entry.cost
}

function setCached(key: string, code: string, result: HighlightResult): void {
  removeCached(key)
  const cost = tokenCost(code, result)
  const { maxEntries, maxCost } = cacheLimits()
  if (cost > maxCost) return
  tokenCache.set(key, { cost, result })
  totalCost += cost
  while ((totalCost > maxCost || tokenCache.size > maxEntries) && tokenCache.size > 1) {
    const oldest = tokenCache.keys().next().value
    if (oldest === undefined) break
    removeCached(oldest)
  }
}

function shiftOffsets(lines: ThemedToken[][], delta: number): void {
  if (delta === 0) return
  for (const line of lines) {
    for (const token of line) token.offset += delta
  }
}

function plainResult(code: string): HighlightResult {
  const rawLines = code.split('\n')
  const tokens: ThemedToken[][] = []
  let offset = 0
  for (const line of rawLines) {
    tokens.push(line.length > 0 ? [{ content: line, offset }] : [])
    offset += line.length + 1
  }
  return { tokens, fg: undefined, bg: undefined }
}

function getSharedHighlighter(): Promise<Highlighter> {
  if (!sharedHighlighterPromise) {
    sharedHighlighterPromise = createHighlighter({ themes: [], langs: [], engine }).then((h) => {
      sharedHighlighter = h
      return h
    })
  }
  return sharedHighlighterPromise
}

async function ensureTheme(highlighter: Highlighter, theme: ThemeInput): Promise<void> {
  const name = themeName(theme)
  if (loadedThemes.has(name)) return
  let pending = loadingThemes.get(name)
  if (!pending) {
    pending = highlighter
      .loadTheme(theme as BundledTheme | ThemeRegistrationAny)
      .then(() => {
        loadedThemes.add(name)
      })
      .finally(() => {
        loadingThemes.delete(name)
      })
    loadingThemes.set(name, pending)
  }
  await pending
}

async function ensureLanguage(highlighter: Highlighter, language: string): Promise<void> {
  if (loadedLangs.has(language) || !SUPPORTED.has(language)) return
  let pending = loadingLangs.get(language)
  if (!pending) {
    pending = highlighter
      .loadLanguage(language as BundledLanguage)
      .then(() => {
        loadedLangs.add(language)
      })
      .finally(() => {
        loadingLangs.delete(language)
      })
    loadingLangs.set(language, pending)
  }
  await pending
}

function putStreamPrefix(entry: StreamPrefix): void {
  streamPrefixes.push(entry)
  if (streamPrefixes.length > MAX_STREAM_PREFIXES) {
    streamPrefixes.splice(0, streamPrefixes.length - MAX_STREAM_PREFIXES)
  }
}

function takeMatchingStreamPrefix(
  lang: string,
  light: string,
  dark: string,
  code: string,
): StreamPrefix | undefined {
  let bestPrefixIdx = -1
  let bestPrefixLen = 0
  let bestSingleIdx = -1
  let bestSingleLen = 0
  for (let i = streamPrefixes.length - 1; i >= 0; i--) {
    const entry = streamPrefixes[i]!
    if (entry.lang !== lang || entry.light !== light || entry.dark !== dark) continue
    // 完全命中上一帧流式代码时立即返回，实现零次分词复用。
    if (entry.lastCode === code) {
      return streamPrefixes.splice(i, 1)[0]
    }
    if (entry.prefix.length > 0) {
      if (entry.prefix.length > bestPrefixLen && code.startsWith(entry.prefix)) {
        bestPrefixIdx = i
        bestPrefixLen = entry.prefix.length
      }
    } else if (entry.lastCode.length > bestSingleLen && code.startsWith(entry.lastCode)) {
      bestSingleIdx = i
      bestSingleLen = entry.lastCode.length
    }
  }
  const bestIdx = bestPrefixIdx >= 0 ? bestPrefixIdx : bestSingleIdx
  if (bestIdx < 0) return undefined
  return streamPrefixes.splice(bestIdx, 1)[0]
}

function highlightWith(
  highlighter: Tokenizer,
  code: string,
  language: string,
  light: string,
  dark: string,
  isIncomplete: boolean,
): HighlightResult {
  const lang = loadedLangs.has(language) || language === 'ansi' ? language : 'text'
  // ANSI 依赖跨行转义状态且无 grammarState，跳过流式前缀复用，走整段分词。
  if (lang === 'ansi') {
    return tokenize(highlighter, code, lang, light, dark)
  }
  if (!isIncomplete) {
    const previous = takeMatchingStreamPrefix(lang, light, dark, code)
    if (!previous) {
      return tokenize(highlighter, code, lang, light, dark)
    }
    if (code === previous.lastCode) {
      return previous.lastResult
    }
    if (previous.prefix.length === 0) {
      return tokenize(highlighter, code, lang, light, dark)
    }
    const rest = code.slice(previous.prefix.length)
    const tail = tokenize(highlighter, rest, lang, light, dark, previous.grammarState)
    shiftOffsets(tail.tokens, previous.prefix.length)
    return { ...tail, tokens: previous.rows.concat(tail.tokens) }
  }
  // 仅流式代码块保留增量行前缀，并限制在小型 LRU 槽位内。
  const previous = takeMatchingStreamPrefix(lang, light, dark, code)
  if (previous && code === previous.lastCode) {
    putStreamPrefix(previous)
    return previous.lastResult
  }
  let prefix = previous ? previous.prefix : ''
  let rows = previous ? previous.rows : []
  let grammarState = previous?.grammarState
  const lastNewline = code.lastIndexOf('\n') + 1
  if (lastNewline > prefix.length) {
    const chunk = tokenize(
      highlighter,
      code.slice(prefix.length, lastNewline),
      lang,
      light,
      dark,
      grammarState,
    )
    const completed = chunk.tokens
    completed.pop()
    shiftOffsets(completed, prefix.length)
    rows = rows.concat(completed)
    grammarState = chunk.grammarState
    prefix = code.slice(0, lastNewline)
  }
  const tail = tokenize(highlighter, code.slice(lastNewline), lang, light, dark, grammarState)
  shiftOffsets(tail.tokens, lastNewline)
  const result: HighlightResult = { ...tail, tokens: rows.concat(tail.tokens) }
  putStreamPrefix({
    lang,
    light,
    dark,
    prefix,
    rows,
    grammarState,
    lastCode: code,
    lastResult: result,
  })
  return result
}

// Closed blocks are tokenized in a worker (code-worker.ts); one still being written, which takes
// the prefix it was tokenized with before, and every block once the worker failed, here.
interface Job {
  key: string
  code: string
  lang: string
  themes: [ThemeInput, ThemeInput]
  light: string
  dark: string
  done: ((result: HighlightResult) => void)[]
  enqueuedAt: number
  sentAt: number
}
const jobs = new Map<number, Job>()
const jobByKey = new Map<string, number>()
const sentLangs = new Set<string>()
const sentThemes = new Set<string>()
let worker: Worker | null = null
let workerFailed = false
let nextJob = 1
let sending = Promise.resolve()
// The worker goes a while after its last block, with its grammars and compiled patterns: a few
// replies' languages hold more than 10 MB of it. The next block starts it again.
const WORKER_IDLE_MS = 60_000
let idleTimer: ReturnType<typeof setTimeout> | null = null

function stopWorkerWhenIdle(): void {
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = null
  if (jobs.size > 0 || !worker) return
  idleTimer = setTimeout(() => {
    idleTimer = null
    if (jobs.size > 0 || !worker) return
    worker.terminate()
    worker = null
    sentLangs.clear()
    sentThemes.clear()
  }, WORKER_IDLE_MS)
}

function startWorker(): Worker {
  const started = new CodeWorker()
  started.onmessage = (event: MessageEvent<CodeJobResult>) => settle(event.data)
  started.onerror = (event) => {
    console.warn(`[CodePlugin] The highlighting worker failed: ${event.message}`)
    workerFailed = true
    worker = null
    started.terminate()
    for (const id of [...jobs.keys()]) runHere(id)
  }
  return started
}

async function grammarsOf(lang: string): Promise<LanguageRegistration[] | undefined> {
  const load = bundledLanguages[lang as BundledLanguage]
  if (!load) return undefined
  return (await load()).default as LanguageRegistration[]
}

async function themeOf(theme: ThemeInput): Promise<ThemeRegistrationAny> {
  if (typeof theme !== 'string') return theme as ThemeRegistrationAny
  return (await bundledThemes[theme as BundledTheme]()).default
}

async function send(id: number): Promise<void> {
  const job = jobs.get(id)
  if (!job) return
  const langs = sentLangs.has(job.lang) ? undefined : await grammarsOf(job.lang)
  const themes: ThemeRegistrationAny[] = []
  if (!sentThemes.has(job.light)) themes.push(await themeOf(job.themes[0]))
  if (job.dark !== job.light && !sentThemes.has(job.dark)) themes.push(await themeOf(job.themes[1]))
  if (workerFailed) return runHere(id)
  worker ??= startWorker()
  const message: CodeJob = { id, code: job.code, lang: job.lang, light: job.light, dark: job.dark }
  if (langs) message.langs = langs
  if (themes.length > 0) message.themes = themes
  job.sentAt = performance.now()
  worker.postMessage(message)
  sentLangs.add(job.lang)
  sentThemes.add(job.light)
  sentThemes.add(job.dark)
}

function offload(
  job: Omit<Job, 'done' | 'enqueuedAt' | 'sentAt'>,
  done?: (result: HighlightResult) => void,
): void {
  const waiting = jobByKey.get(job.key)
  if (waiting !== undefined) {
    if (done) jobs.get(waiting)?.done.push(done)
    return
  }
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = null
  const id = nextJob++
  const enqueuedAt = performance.now()
  jobs.set(id, { ...job, done: done ? [done] : [], enqueuedAt, sentAt: enqueuedAt })
  jobByKey.set(job.key, id)
  // In order, so a grammar goes with the first job that needs it.
  sending = sending.then(() =>
    send(id).catch((error: unknown) => {
      console.warn('[CodePlugin] Could not send a block to the worker:', error)
      runHere(id)
    }),
  )
}

function finish(id: number): Job | undefined {
  const job = jobs.get(id)
  if (!job) return undefined
  jobs.delete(id)
  if (jobByKey.get(job.key) === id) jobByKey.delete(job.key)
  return job
}

function settle(message: CodeJobResult): void {
  if ('error' in message) {
    console.warn(`[CodePlugin] The worker could not highlight a block: ${message.error}`)
    runHere(message.id)
    stopWorkerWhenIdle()
    return
  }
  const job = finish(message.id)
  stopWorkerWhenIdle()
  if (!job) return
  recordWorkerTask(
    'highlight',
    Math.max(0, job.sentAt - job.enqueuedAt),
    Math.max(0, performance.now() - job.sentAt),
  )
  setCached(job.key, job.code, message.result)
  for (const done of job.done) done(message.result)
}

/** Highlights a job on the page's thread, as every block was before the worker. */
function runHere(id: number): void {
  const job = finish(id)
  if (!job) return
  void getSharedHighlighter()
    .then(async (highlighter) => {
      await Promise.all([
        ensureTheme(highlighter, job.themes[0]),
        ensureTheme(highlighter, job.themes[1]),
        ensureLanguage(highlighter, job.lang),
      ])
      let result = getCached(job.key)
      if (!result) {
        result = highlightWith(
          asTokenizer(highlighter),
          job.code,
          job.lang,
          job.light,
          job.dark,
          false,
        )
        setCached(job.key, job.code, result)
      }
      for (const done of job.done) done(result)
    })
    .catch((error: unknown) => {
      console.error('[CodePlugin] Failed to highlight code:', error)
    })
}

const asTokenizer = (highlighter: Highlighter): Tokenizer => highlighter as unknown as Tokenizer

/**
 * Shared single-instance Shiki code plugin for Streamdown.
 * Unlike `@streamdown/code`, which creates one Shiki highlighter per language/theme pair and keeps
 * up to 5,000 blocks / 300,000 tokens plus unbounded prefix caches, this shares one highlighter
 * across all languages and bounds both caches.
 */
export function createCodePlugin(options: CodePluginOptions = {}): CodeHighlighterPlugin {
  const defaultThemes: [ThemeInput, ThemeInput] = options.themes ?? ['github-light', 'github-dark']
  return {
    name: 'shiki',
    type: 'code-highlighter',
    supportsLanguage(language: BundledLanguage) {
      return SUPPORTED.has(normalizeLanguage(language))
    },
    getSupportedLanguages() {
      return Array.from(SUPPORTED) as BundledLanguage[]
    },
    getThemes() {
      return defaultThemes
    },
    highlight(
      { code, language, themes, isIncomplete = false }: HighlightOptions,
      callback?: (result: HighlightResult) => void,
    ): HighlightResult | null {
      if (tooLargeForHighlight(code)) return plainResult(code)
      const normalized = normalizeLanguage(language)
      const lang = SUPPORTED.has(normalized) ? normalized : 'text'
      const light = themeName(themes[0])
      const dark = themeName(themes[1])
      const key = cacheKey(code, lang, light, dark)
      const cached = getCached(key)
      if (cached) {
        recordWorkerTask('highlight', 0, 0, true)
        return cached
      }

      if (!isIncomplete && !workerFailed && typeof Worker !== 'undefined') {
        offload({ key, code, lang, themes: [themes[0], themes[1]], light, dark }, callback)
        return null
      }

      if (
        sharedHighlighter &&
        loadedThemes.has(light) &&
        loadedThemes.has(dark) &&
        loadedLangs.has(lang)
      ) {
        const result = highlightWith(
          asTokenizer(sharedHighlighter),
          code,
          lang,
          light,
          dark,
          isIncomplete,
        )
        if (!isIncomplete) setCached(key, code, result)
        return result
      }

      void getSharedHighlighter()
        .then(async (highlighter) => {
          await Promise.all([
            ensureTheme(highlighter, themes[0]),
            ensureTheme(highlighter, themes[1]),
            ensureLanguage(highlighter, lang),
          ])
          let result = getCached(key)
          if (!result) {
            result = highlightWith(asTokenizer(highlighter), code, lang, light, dark, isIncomplete)
            if (!isIncomplete) setCached(key, code, result)
          }
          callback?.(result)
        })
        .catch((error: unknown) => {
          console.error('[CodePlugin] Failed to highlight code:', error)
        })
      return null
    },
  }
}

/** 仅用于测试的缓存与内部状态检查辅助对象。 */
export const _codePluginCacheForTests = {
  size: () => tokenCache.size,
  cost: () => totalCost,
  streamPrefixCount: () => streamPrefixes.length,
  getHighlighter: () => sharedHighlighter,
  highlightWith,
  clear: () => {
    tokenCache.clear()
    totalCost = 0
    streamPrefixes.length = 0
    resetEquivalentThemes()
  },
}
