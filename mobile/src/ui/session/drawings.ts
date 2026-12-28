// The diagrams and SVG pictures of replies, drawn on the phone itself: a hidden page with Mermaid
// in it (components/DrawingHost.tsx) draws one at a time and hands back its SVG and a PNG of it.
// Rows show the PNG, which costs a list no more than any picture, and the viewer the SVG. What was
// drawn is kept in memory and in the cache folder, so a conversation opened again shows it at once,
// and the page is put away once it had nothing to draw for a while.
//
//   <cache>/huli-drawings/<key>.json    its size and its SVG
//   <cache>/huli-drawings/<key>.png

import { PixelRatio } from 'react-native'
import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto'
import { Directory, File, Paths } from 'expo-file-system'
import { renderWithMermaidFallback } from '@shared/mermaid-fallback'
import { DEFAULT_STANDALONE_MERMAID_FONT_FAMILY } from '@shared/mermaid-font'
import {
  MERMAID_FLOWCHART,
  MERMAID_THEME_CSS,
  mermaidThemeVariables,
  type MermaidTokens,
} from '@shared/mermaid-theme'

export type DrawingKind = 'mermaid' | 'svg'

export interface DrawingRequest {
  kind: DrawingKind
  source: string
  dark: boolean
  /** The width a row has for it, in points. */
  fit: number
}

export interface Drawing {
  /** The picture as a file; null where the phone cannot read it back, so the SVG shows. */
  uri: string | null
  xml: string
  width: number
  height: number
  /** Dark lines on nothing, which need a light sheet on a dark page. */
  paper: boolean
}

/** Raised when what is drawn changes, so nothing kept from before shows. */
const VERSION = 1
/** A wide diagram shrinks this far to fit before it scrolls. */
export const LEAST_ZOOM = 0.7
const FONT_SIZE = 14
const KEPT = 80
const KEEP_FILES_MS = 14 * 24 * 60 * 60 * 1000
/** Text past this is not drawn. */
const MOST_SOURCE = 200_000

const LIGHT: Omit<MermaidTokens, 'fontFamily' | 'fontSize'> = {
  darkMode: false,
  text: '#383838',
  nodeBg: '#ffffff',
  nodeBorder: '#d5dae3',
  primaryBg: '#eef4fe',
  primaryBorder: '#adc9f7',
  primaryInk: '#164999',
  clusterBg: '#f7f8fa',
  edge: '#9ca5b4',
  labelBg: '#ffffff',
}
const DARK: Omit<MermaidTokens, 'fontFamily' | 'fontSize'> = {
  darkMode: true,
  text: '#d0d0d0',
  nodeBg: '#202026',
  nodeBorder: '#34363f',
  primaryBg: '#1b2538',
  primaryBorder: '#324d78',
  primaryInk: '#9bc0fb',
  clusterBg: '#1a1b20',
  edge: '#626977',
  labelBg: '#141416',
}

function configOf(dark: boolean) {
  const font = { fontFamily: DEFAULT_STANDALONE_MERMAID_FONT_FAMILY, fontSize: `${FONT_SIZE}px` }
  return {
    startOnLoad: false,
    // Labels are read as text, and links and scripts in a diagram do nothing.
    securityLevel: 'strict',
    suppressErrorRendering: true,
    theme: 'base',
    fontFamily: font.fontFamily,
    themeVariables: mermaidThemeVariables({ ...(dark ? DARK : LIGHT), ...font }),
    themeCSS: MERMAID_THEME_CSS,
    flowchart: { ...MERMAID_FLOWCHART },
  }
}

// ---- The page, and the drawings waiting for it. ----

interface PageJob {
  id: number
  script: string
  tries: number
  resolve(answer: PageAnswer): void
  reject(error: Error): void
}

interface PageAnswer {
  xml: string
  width: number
  height: number
  paper: boolean
  png: string | null
}

export interface PageState {
  /** Whether the page should be there. */
  wanted: boolean
  /** Changes when a page that failed gives way to a new one. */
  round: number
}

const ANSWER_MS = 20_000
const READY_MS = 30_000
const IDLE_MS = 60_000

let page: PageState = { wanted: false, round: 0 }
let send: ((script: string) => void) | null = null
let current: PageJob | null = null
let timer: ReturnType<typeof setTimeout> | null = null
let ids = 0
const queue: PageJob[] = []
const pageListeners = new Set<() => void>()

function setPage(next: PageState): void {
  page = next
  for (const listener of pageListeners) listener()
}

function wait(run: (() => void) | null, ms = 0): void {
  if (timer) clearTimeout(timer)
  timer = run ? setTimeout(run, ms) : null
}

/** What DrawingHost shows and tells. */
export const drawingPage = {
  state: (): PageState => page,
  subscribe(listener: () => void): () => void {
    pageListeners.add(listener)
    return () => pageListeners.delete(listener)
  },
  /** The page answered, through `inject` for what it is asked next. */
  message(text: string, inject: (script: string) => void): void {
    let answer: { ready?: true; id?: number; error?: string } & Partial<PageAnswer>
    try {
      answer = JSON.parse(text) as typeof answer
    } catch {
      return
    }
    if (answer.ready) {
      send = inject
      return next()
    }
    const job = current
    if (!job || answer.id !== job.id) return
    current = null
    const { xml, width, height, paper, png } = answer
    if (typeof xml === 'string' && width! > 0 && height! > 0) {
      job.resolve({ xml, width: width!, height: height!, paper: paper === true, png: png ?? null })
    } else job.reject(new Error(answer.error || 'Nothing was drawn'))
    next()
  },
  /** The page ended or stopped answering: a new one takes its place while there is work. */
  lost(): void {
    send = null
    const job = current
    current = null
    if (job) {
      // The first may have ended with the page's process, as when the app was in the background.
      if (job.tries++ === 0) queue.unshift(job)
      else job.reject(new Error('The page did not answer'))
    }
    wait(null)
    setPage({ wanted: queue.length > 0, round: page.round + 1 })
    if (queue.length > 0) wait(giveUp, READY_MS)
  },
}

/** No page ever came: everything waiting fails rather than waits on. */
function giveUp(): void {
  send = null
  setPage({ wanted: false, round: page.round + 1 })
  for (const job of queue.splice(0)) job.reject(new Error('The page did not load'))
}

function next(): void {
  if (!send || current) return
  const job = queue.shift()
  if (!job) {
    wait(() => {
      send = null
      setPage({ wanted: false, round: page.round })
    }, IDLE_MS)
    return
  }
  current = job
  wait(drawingPage.lost, ANSWER_MS)
  send(job.script)
}

function onPage(request: DrawingRequest, source: string): Promise<PageAnswer> {
  return new Promise((resolve, reject) => {
    const id = ++ids
    const job = {
      id,
      source,
      fit: request.fit,
      least: LEAST_ZOOM,
      ratio: Math.min(3, PixelRatio.get()),
      ...(request.kind === 'mermaid' ? { config: configOf(request.dark) } : {}),
    }
    const text = JSON.stringify(job)
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029')
    queue.push({ id, script: `draw(${text});true`, tries: 0, resolve, reject })
    if (send) return next()
    if (page.wanted) return
    wait(giveUp, READY_MS)
    setPage({ wanted: true, round: page.round })
  })
}

// ---- What was drawn, kept. ----

const drawn = new Map<string, Drawing>()
const drawing = new Map<string, Promise<Drawing>>()
let swept = false

const idOf = (request: DrawingRequest): string =>
  `${VERSION}\0${request.kind}\0${request.dark && request.kind === 'mermaid'}\0${request.source}`

function remember(id: string, picture: Drawing): Drawing {
  drawn.delete(id)
  drawn.set(id, picture)
  if (drawn.size > KEPT) drawn.delete(drawn.keys().next().value!)
  return picture
}

/** The picture when it was drawn already, to show in the first frame. */
export function drawnAlready(request: DrawingRequest): Drawing | null {
  return drawn.get(idOf(request)) ?? null
}

/** Draws the source, or finds it drawn; rejects with why it cannot be. */
export function draw(request: DrawingRequest): Promise<Drawing> {
  const id = idOf(request)
  const known = drawn.get(id)
  if (known) return Promise.resolve(remember(id, known))
  const under = drawing.get(id)
  if (under) return under
  const made = make(request, id).finally(() => drawing.delete(id))
  drawing.set(id, made)
  return made
}

async function make(request: DrawingRequest, id: string): Promise<Drawing> {
  if (request.source.length > MOST_SOURCE) throw new Error('Too long to draw')
  const key = (await digestStringAsync(CryptoDigestAlgorithm.SHA256, id)).slice(0, 32)
  const before = readKept(key)
  if (before) return remember(id, before)
  const answer =
    request.kind === 'svg'
      ? await onPage(request, request.source)
      : (
          await renderWithMermaidFallback({
            code: request.source,
            allocateId: () => key,
            render: (_, source) => onPage(request, source),
          })
        ).value
  return remember(id, await keep(key, answer))
}

const folder = () => new Directory(Paths.cache, 'huli-drawings')

function readKept(key: string): Drawing | null {
  try {
    const meta = new File(folder(), `${key}.json`)
    if (!meta.exists) return null
    const { png, ...picture } = JSON.parse(meta.textSync()) as Omit<Drawing, 'uri'> & {
      png: boolean
    }
    if (!png) return { ...picture, uri: null }
    const file = new File(folder(), `${key}.png`)
    return file.exists ? { ...picture, uri: file.uri } : null
  } catch {
    return null
  }
}

async function keep(key: string, answer: PageAnswer): Promise<Drawing> {
  const { png, ...picture } = answer
  try {
    folder().create({ intermediates: true, idempotent: true })
    sweep()
    let uri: string | null = null
    if (png) {
      const file = new File(folder(), `${key}.png`)
      file.create({ overwrite: true })
      await file.write(png, { encoding: 'base64' })
      uri = file.uri
    }
    const meta = new File(folder(), `${key}.json`)
    meta.create({ overwrite: true })
    await meta.write(JSON.stringify({ ...picture, png: png !== null }))
    return { ...picture, uri }
  } catch {
    // No room, say: shown this time without a copy.
    return { ...picture, uri: png ? `data:image/png;base64,${png}` : null }
  }
}

/** Once a run, drops what was drawn long ago. */
function sweep(): void {
  if (swept) return
  swept = true
  for (const file of folder().list()) {
    if (!(file instanceof File)) continue
    const changed = file.lastModified
    if (changed !== null && Date.now() - changed > KEEP_FILES_MS) file.delete()
  }
}
