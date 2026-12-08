// Shiki's tokenizing of closed code blocks, off the page's thread: a reply of a few dozen blocks
// took 50-100 ms of it. The page sends each language's grammar and each theme the first time a
// block needs it, so this worker bundles no grammar of its own.

import type { LanguageRegistration, ThemeRegistrationAny } from 'shiki'
import { createHighlighterCore, type HighlighterCore } from 'shiki/core'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'
import type { HighlightResult } from '@streamdown/code'
import { tokenize, type Tokenizer } from './code-tokens'

export interface CodeJob {
  id: number
  code: string
  lang: string
  light: string
  dark: string
  /** The language's grammars, the first time it is asked for. */
  langs?: LanguageRegistration[]
  /** Themes not sent before. */
  themes?: ThemeRegistrationAny[]
}

export type CodeJobResult = { id: number; result: HighlightResult } | { id: number; error: string }

const scope = self as unknown as Worker
let highlighter: Promise<HighlighterCore> | null = null
const loadedLangs = new Set<string>()
const loadedThemes = new Set<string>()

async function run(job: CodeJob): Promise<HighlightResult> {
  highlighter ??= createHighlighterCore({
    themes: [],
    langs: [],
    engine: createJavaScriptRegexEngine({ forgiving: true }),
  })
  const shiki = await highlighter
  for (const theme of job.themes ?? []) {
    const name = theme.name ?? 'custom'
    if (loadedThemes.has(name)) continue
    await shiki.loadTheme(theme)
    loadedThemes.add(name)
  }
  if (job.langs && !loadedLangs.has(job.lang)) {
    await shiki.loadLanguage(...job.langs)
    loadedLangs.add(job.lang)
  }
  const result = tokenize(shiki as unknown as Tokenizer, job.code, job.lang, job.light, job.dark)
  // A grammar's state holds the tokenizer's own objects, which a message cannot carry.
  return { ...result, grammarState: undefined }
}

// One job at a time, in the order sent, so a grammar sent with a job is loaded before the next.
let queue = Promise.resolve()
scope.onmessage = (event: MessageEvent<CodeJob>) => {
  const job = event.data
  queue = queue.then(() =>
    run(job).then(
      (result) => scope.postMessage({ id: job.id, result } satisfies CodeJobResult),
      (error: unknown) =>
        scope.postMessage({
          id: job.id,
          error: String((error as Error)?.message ?? error),
        } satisfies CodeJobResult),
    ),
  )
}
