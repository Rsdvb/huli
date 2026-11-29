// Huli: what an element picked in annotation mode carries beyond Kettu's reference, as Kite's own
// pick mode read it before the two became one button: the element's key computed styles and, from
// a dev build, where its source is. The element is found again by the reference's selector in an
// isolated world of Kite's own, which the page's scripts never reach; its source is read in the
// page's own world, where the frameworks' records hang on the element, and only read.

import type { WebContents } from 'electron'
import { isPickSource, MAX_PICK_STYLES, type PickSource } from '@shared/page-notes'
import { FIND_SOURCE, sourceOf } from './source-location'

/** How long reading may take, a source map fetched on the way, before the pick goes without. */
const READ_MS = 5_000
const GROUP = 'kite-annotate-extras'
const WORLD = 'kite-annotate-extras'

/**
 * Runs with the element as `this`: the styles that shape it, leaving out the ones at a plain
 * default and the flex and grid ones outside such a container. A string, so the bundler never
 * rewrites it.
 */
const READ_STYLES = `function () {
  const computed = getComputedStyle(this)
  const styles = {}
  const plain = { position: 'static', margin: '0px', padding: '0px', gap: 'normal', 'flex-direction': 'row', 'justify-content': 'normal', 'align-items': 'normal', 'grid-template-columns': 'none', 'background-color': 'rgba(0, 0, 0, 0)', 'background-image': 'none', 'border-radius': '0px', 'box-shadow': 'none', opacity: '1', 'z-index': 'auto', overflow: 'visible' }
  const layout = /flex|grid/.test(computed.display)
  for (const name of ['display', 'position', 'width', 'height', 'margin', 'padding', 'gap', 'flex-direction', 'justify-content', 'align-items', 'grid-template-columns', 'color', 'background-color', 'background-image', 'font-family', 'font-size', 'font-weight', 'line-height', 'border', 'border-radius', 'box-shadow', 'opacity', 'z-index', 'overflow']) {
    const value = computed.getPropertyValue(name)
    if (!value || plain[name] === value) continue
    if (!layout && ['gap', 'flex-direction', 'justify-content', 'align-items', 'grid-template-columns'].includes(name)) continue
    if (name === 'border' && /^0px /.test(value)) continue
    styles[name] = value.slice(0, 200)
  }
  return styles
}`

export interface AnnotationExtras {
  source?: PickSource
  styles?: Record<string, string>
}

interface RemoteObject {
  objectId?: string
}

function send<T>(contents: WebContents, method: string, params?: object): Promise<T> {
  return contents.debugger.sendCommand(method, params) as Promise<T>
}

/** The styles the page answered, checked and cut. */
export function stylesOf(value: unknown): Record<string, string> | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const styles: Record<string, string> = {}
  for (const [name, style] of Object.entries(value).slice(0, MAX_PICK_STYLES)) {
    if (/^[a-z-]{1,40}$/.test(name) && typeof style === 'string') styles[name] = style.slice(0, 200)
  }
  return Object.keys(styles).length > 0 ? styles : undefined
}

/**
 * The styles and source of the element `selector` names in the page, what of them could be read
 * within READ_MS; nothing when the page is gone or the selector names none.
 */
export async function readAnnotationExtras(
  contents: WebContents,
  selector: string,
): Promise<AnnotationExtras> {
  if (contents.isDestroyed() || !contents.debugger.isAttached()) return {}
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<AnnotationExtras>((done) => {
    timer = setTimeout(() => done({}), READ_MS)
  })
  try {
    return await Promise.race([read(contents, selector), timeout])
  } catch {
    return {}
  } finally {
    clearTimeout(timer)
    if (!contents.isDestroyed()) {
      void send(contents, 'Runtime.releaseObjectGroup', { objectGroup: GROUP }).catch(() => {})
    }
  }
}

async function read(contents: WebContents, selector: string): Promise<AnnotationExtras> {
  const tree = await send<{ frameTree?: { frame?: { id?: string } } }>(
    contents,
    'Page.getFrameTree',
  )
  const frameId = tree.frameTree?.frame?.id
  if (!frameId) return {}
  const world = await send<{ executionContextId?: number }>(contents, 'Page.createIsolatedWorld', {
    frameId,
    worldName: WORLD,
    grantUniveralAccess: false,
  })
  if (typeof world.executionContextId !== 'number') return {}
  const found = await send<{ result?: RemoteObject; exceptionDetails?: unknown }>(
    contents,
    'Runtime.evaluate',
    {
      expression: `document.querySelector(${JSON.stringify(selector)})`,
      contextId: world.executionContextId,
      objectGroup: GROUP,
    },
  )
  const objectId = found.exceptionDetails ? undefined : found.result?.objectId
  if (!objectId) return {}
  const read = await send<{ result?: { value?: unknown } }>(contents, 'Runtime.callFunctionOn', {
    objectId,
    functionDeclaration: READ_STYLES,
    returnByValue: true,
  }).catch(() => null)
  const styles = stylesOf(read?.result?.value)
  const source = await readSource(contents, objectId)
  return { ...(styles ? { styles } : {}), ...(source ? { source } : {}) }
}

/** Where the element's source is, read in the page's own world; null when no dev build says. */
async function readSource(contents: WebContents, objectId: string): Promise<PickSource | null> {
  try {
    const { node } = await send<{ node?: { backendNodeId?: number } }>(
      contents,
      'DOM.describeNode',
      { objectId },
    )
    if (typeof node?.backendNodeId !== 'number') return null
    const { object } = await send<{ object: RemoteObject }>(contents, 'DOM.resolveNode', {
      backendNodeId: node.backendNodeId,
      objectGroup: GROUP,
    })
    if (!object.objectId) return null
    const found = await send<{ result?: { value?: unknown } }>(contents, 'Runtime.callFunctionOn', {
      objectId: object.objectId,
      functionDeclaration: FIND_SOURCE,
      returnByValue: true,
    })
    const source = await sourceOf(contents, found.result?.value ?? null)
    return source && isPickSource(source) ? source : null
  } catch {
    return null
  }
}
