import { parseArtifactLink } from '@shared/artifact-links'
import {
  isValidElement,
  memo,
  startTransition,
  useContext,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from 'react'
import type { CodeHighlighterPlugin, HighlightResult } from '@streamdown/code'
import { lazyPart } from '@renderer/components/lazy-part'
import { PartBoundary } from '@renderer/components/part-boundary'
import { createCodePlugin } from './code-plugin'
import { Tick02Icon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { defaultComponents, Streamdown, type Components, type ExtraProps } from 'streamdown'
import { useTranslation } from 'react-i18next'
import { githubIssueUrl } from '@shared/git'
import { parseInlineCodeWebUrl } from '@shared/inline-code-url'
import { fenceBareJson } from '@shared/markdown-bare-json'
import {
  BoundedTextLruCache,
  MARKDOWN_BLOCKS_CACHE_CHARS,
  MARKDOWN_BLOCKS_CACHE_ENTRIES,
} from '@shared/markdown-cache'
import { resolveMarkdownContainCutoff, syncMarkdownChunkAttributes } from '@shared/markdown-chunks'
import type { IconGapProps } from '@shared/markdown-icon-link-gap'
import { remoteImageLabel } from '@shared/markdown-image-label'
import { isWebImage, WEB_IMAGE_ATTR } from '@shared/markdown-web-images'
import { shouldPreserveFileLinkLabel } from '@shared/reply-file-link'
import type { TextStep } from '@shared/thread'
import { isBareThreadRefLabel, parseInlineThreadRef, parseThreadRefLink } from '@shared/thread-refs'
import {
  INITIAL_PROGRESSIVE_MARKDOWN_CHUNKS,
  nextProgressiveChunkCount,
} from '@shared/thought-disclosure'
import { Kbd } from '@renderer/components/ui/kbd'
import { AgentFileLink, FileLink, OutsideFileLink } from '@renderer/features/files/file-link'
import {
  FileRefPendingEffect,
  FileRefsSnapshotContext,
  mightBeOutsideOrAgentPath,
  PreviewFileContext,
  ProjectPathContext,
  resolveFileRefInSnapshot,
  UNPROVIDED_FILE_REFS,
  useAgentFileRef,
  useFileRef,
  useOutsideFile,
  type FileRef,
} from '@renderer/features/files/file-refs'
import { PreviewImage } from '@renderer/features/files/preview-image'
import { useProjectRepository } from '@renderer/features/git/gh-reference-data'
import { ConfirmedLink } from '@renderer/features/session/link-confirm'
import { EntryIdContext, SessionIdContext } from '@renderer/features/session/media/grants'
import { LocalMedia, MediaRows } from '@renderer/features/session/media/local-media'
import { MediaGrid } from '@renderer/features/session/media/media-grid'
import { useNearView } from '@renderer/features/session/media/near-view'
import {
  NamedMedia,
  NamedMediaContext,
  namedMedia,
  type MediaClaim,
} from '@renderer/features/session/media/named'
import { WebImage } from '@renderer/features/session/media/web-image'
import { holdCutOffElement } from '@renderer/features/session/reading-position'
import { HAN } from '@renderer/lib/han'
import { cn } from '@renderer/lib/utils'
import { markdownHeight } from '@renderer/features/session/thread-items'
import { Blockquote } from './alert'
import { parseMarkdownBlocks, splitIntoChunks } from './chunks'
import { codeThemeInput, useCodeThemes, type CodeThemes } from './code-themes'
import { InlineImage } from './inline-image'
import { TOO_LARGE_IMAGE } from './inline-images'
import { localImageTarget, parseImageDimension, pictureRun, spacedImages } from './local-images'
import { ArtifactLink } from './artifact-link'
import { INCOMPLETE_LINK, localTarget, unopenedTarget } from './local-links'
import { bareReferenceNumber } from './github-refs'
import { localContent, referenceContext, renderInput, type References } from './references'
import {
  loadDisplayTexValidator,
  loadedDisplayTexValidator,
  type DisplayTexValidator,
} from './tex-loader'
import { rehypePlugins } from './rehype'
import {
  cjkPlugin,
  liveRemarkDocumentPlugins,
  liveRemarkPlugins,
  remarkDocumentPlugins,
  remarkPlugins,
} from './remark'
import { BlockCode } from './code-frame'
import { MarkdownTable } from './markdown-table'
import {
  isRendered,
  KeepInPlace,
  saveParts,
  savedParts,
  slotOf,
  useRenderedChunks,
  type SavedParts,
  type Slot,
  type View,
} from './in-parts'
import { SessionRef } from './session-ref'
import { InsideLink, InTable, LiveContext, WritingContext } from './live'
import { LongId, CellCode } from './long-id'
import { LONG_ID_TAG } from './table-ids'
import type { MarkdownProps } from './index'
import { sameByNode } from './same-node'

// KaTeX, its styles and fonts load with the first formula, not with every reply.
const InlineMath = lazyPart(() => import('./math').then((m) => ({ default: m.InlineMath })))

/** Code as it is, one plain token a line: what Streamdown shows before Shiki has loaded. */
function plainTokens(code: string): HighlightResult {
  return {
    bg: 'transparent',
    fg: 'inherit',
    tokens: code
      .split('\n')
      .map((content) => [
        { content, color: 'inherit', bgColor: 'transparent', htmlStyle: {}, offset: 0 },
      ]),
  }
}

/**
 * Shiki for a closed block only: one still being written shows its code plain until its fence
 * closes, and is highlighted once then. Highlighting it on every chunk tokenized it again and
 * set the colors of all its spans anew, which restyled every one of them.
 */
function highlightClosed(shiki: CodeHighlighterPlugin): CodeHighlighterPlugin {
  return {
    ...shiki,
    highlight: (options, done) =>
      options.isIncomplete ? plainTokens(options.code) : shiki.highlight(options, done),
  }
}

// Fenced blocks go through BlockCode, which picks maths, SVG, diagrams or code by language.
function createPlugins({ light, dark }: CodeThemes) {
  return {
    code: highlightClosed(
      createCodePlugin({ themes: [codeThemeInput(light), codeThemeInput(dark)] }),
    ),
    cjk: cjkPlugin,
  }
}

type Plugins = ReturnType<typeof createPlugins>

// One set per pair of code themes, shared by every chunk: Streamdown's context depends on it, and
// a new object would re-render every code block. Keep only the latest couple of theme pairs.
const MAX_THEME_PLUGIN_SETS = 2
const pluginsByThemes = new Map<string, Plugins>()

function pluginsFor(themes: CodeThemes): Plugins {
  const key = `${themes.light} ${themes.dark}`
  let plugins = pluginsByThemes.get(key)
  if (plugins) {
    pluginsByThemes.delete(key)
    pluginsByThemes.set(key, plugins)
    return plugins
  }
  plugins = createPlugins(themes)
  pluginsByThemes.set(key, plugins)
  if (pluginsByThemes.size > MAX_THEME_PLUGIN_SETS) {
    pluginsByThemes.delete(pluginsByThemes.keys().next().value!)
  }
  return plugins
}

const DefaultImage = defaultComponents.img
const DefaultParagraph = defaultComponents.p
const DefaultListItem = defaultComponents.li

function isWebLink(href: string): boolean {
  const protocol = URL.parse(href)?.protocol
  return protocol === 'http:' || protocol === 'https:'
}

function hasCodeElement(node: ExtraProps['node']): boolean {
  if (!node?.children) return false
  for (const child of node.children) {
    if (child.type === 'element' && (child.tagName === 'code' || hasCodeElement(child))) {
      return true
    }
  }
  return false
}

function iconGapProps(props: IconGapProps): IconGapProps {
  return {
    'data-icon-gap-start': props['data-icon-gap-start'] === '' ? '' : undefined,
    'data-icon-gap-end': props['data-icon-gap-end'] === '' ? '' : undefined,
  }
}

/** A `#12` in a reply: an issue or pull request of the project's own GitHub repository. */
function BareReference({
  number,
  children,
  'data-icon-gap-start': iconGapStart,
  'data-icon-gap-end': iconGapEnd,
}: { number: number; children: ReactNode } & IconGapProps) {
  const repo = useProjectRepository()
  if (!repo) return children
  return (
    <ConfirmedLink
      url={githubIssueUrl(repo.owner, repo.repo, number)}
      data-icon-gap-start={iconGapStart}
      data-icon-gap-end={iconGapEnd}
    >
      {children}
    </ConfirmedLink>
  )
}

/** A link to a session or request this window does not list: its words, and why it opens nothing. */
function UnlistedRef({ children }: { children: ReactNode }) {
  const { t } = useTranslation('session')
  return (
    <span title={t('threadRef.gone')} className="text-secondary">
      <InsideLink value>{children}</InsideLink>
    </span>
  )
}

function renderLinkBody(
  props: ComponentProps<'a'> & ExtraProps & IconGapProps,
  raw: string,
  gap: IconGapProps,
  local: string | null,
  href: string,
  file: (FileRef & { projectPath: string }) | null,
  own: ReturnType<typeof useAgentFileRef>,
  outside: ReturnType<typeof useOutsideFile>,
) {
  const labelText = textOf(props.children)
  if (file) {
    const customLabel = shouldPreserveFileLinkLabel(labelText, {
      path: file.path,
      rawHref: href,
    }) ? (
      <InsideLink value>{props.children}</InsideLink>
    ) : undefined
    return <FileLink file={file} label={customLabel} {...gap} />
  }
  if (own) {
    const customLabel = shouldPreserveFileLinkLabel(labelText, {
      path: own.path,
      rawHref: local ?? raw,
    }) ? (
      <InsideLink value>{props.children}</InsideLink>
    ) : undefined
    return <AgentFileLink file={own} label={customLabel} {...gap} />
  }
  if (outside) {
    const customLabel = shouldPreserveFileLinkLabel(labelText, {
      path: outside.path,
      rawHref: href,
    }) ? (
      <InsideLink value>{props.children}</InsideLink>
    ) : undefined
    return <OutsideFileLink file={outside} label={customLabel} {...gap} />
  }
  // Any other local path has nowhere to go, and main opens nothing but web links.
  if (local !== null) {
    return (
      <span title={local}>
        <InsideLink value>{props.children}</InsideLink>
      </span>
    )
  }
  const unopened = unopenedTarget(raw)
  const artifact = unopened !== null ? parseArtifactLink(unopened) : null
  if (artifact) {
    return (
      <ArtifactLink location={artifact} {...gap}>
        {props.children}
      </ArtifactLink>
    )
  }
  const threadRef = unopened !== null ? parseThreadRefLink(unopened) : null
  if (threadRef) {
    const bare = isBareThreadRefLabel(labelText, threadRef)
    return (
      <SessionRef
        target={threadRef}
        label={bare ? undefined : props.children}
        fallback={<UnlistedRef>{labelText.trim() ? props.children : threadRef.id}</UnlistedRef>}
        {...gap}
      />
    )
  }
  if (unopened !== null) {
    return (
      <span title={unopened}>
        <InsideLink value>{props.children}</InsideLink>
      </span>
    )
  }
  // A link still streaming in, drawn as a link that opens nothing.
  if (raw === INCOMPLETE_LINK) {
    return (
      <span className="thread-link">
        <InsideLink value>{props.children}</InsideLink>
      </span>
    )
  }
  const bare = bareReferenceNumber(raw)
  if (bare !== null) {
    return (
      <BareReference number={bare} {...gap}>
        {props.children}
      </BareReference>
    )
  }
  if (!isWebLink(raw)) {
    return (
      <span title={raw}>
        <InsideLink value>{props.children}</InsideLink>
      </span>
    )
  }
  return (
    <ConfirmedLink url={raw} preserveText={hasCodeElement(props.node)} {...gap}>
      {props.children}
    </ConfirmedLink>
  )
}

function LocalLinkFallback({
  props,
  raw,
  gap,
  local,
  href,
}: {
  props: ComponentProps<'a'> & ExtraProps & IconGapProps
  raw: string
  gap: IconGapProps
  local: string
  href: string
}) {
  const own = useAgentFileRef(local)
  const outside = useOutsideFile(own ? null : local, true)
  return renderLinkBody(props, raw, gap, local, href, null, own, outside)
}

function StandaloneLink(props: ComponentProps<'a'> & ExtraProps & IconGapProps) {
  const raw = typeof props.href === 'string' ? props.href : ''
  const gap = iconGapProps(props)
  const local = localTarget(raw)
  const href = local ?? raw
  const file = useFileRef(href, true)
  if (!file && local !== null && mightBeOutsideOrAgentPath(local)) {
    return <LocalLinkFallback props={props} raw={raw} gap={gap} local={local} href={href} />
  }
  return renderLinkBody(props, raw, gap, local, href, file, null, null)
}

/** A link: a project file, or a web link with its site's icon. */
export function Link(props: ComponentProps<'a'> & ExtraProps & IconGapProps) {
  const snapshot = useContext(FileRefsSnapshotContext)
  if (snapshot === UNPROVIDED_FILE_REFS) {
    return <StandaloneLink {...props} />
  }
  const raw = typeof props.href === 'string' ? props.href : ''
  const gap = iconGapProps(props)
  const local = localTarget(raw)
  const href = local ?? raw
  const lookup = resolveFileRefInSnapshot(href, true, snapshot)
  const pending = lookup.unindexedInlineRoots !== '' || lookup.pendingLinkChecks !== ''
  const body =
    !lookup.ref && local !== null && mightBeOutsideOrAgentPath(local) ? (
      <LocalLinkFallback props={props} raw={raw} gap={gap} local={local} href={href} />
    ) : (
      renderLinkBody(props, raw, gap, local, href, lookup.ref, null, null)
    )
  if (!pending) return body
  return (
    <>
      <FileRefPendingEffect
        unindexedInlineRoots={lookup.unindexedInlineRoots}
        pendingLinkChecks={lookup.pendingLinkChecks}
      />
      {body}
    </>
  )
}

/**
 * An image: a local file from the media scheme, in the Files pane's preview a project file found
 * from the previewed file's folder, a remote one as a box to load it from, or among words as a link
 * named by its alt text, since the CSP loads nothing remote, one written into the text (inline-images.ts), or a `blob:` picture as
 * it comes. Anything else, such as `//host/x.png`, would resolve against the page, so it stays text.
 */
function MarkdownImage(props: ComponentProps<'img'> & ExtraProps) {
  const preview = useContext(PreviewFileContext)
  const session = useContext(SessionIdContext)
  const src = typeof props.src === 'string' ? props.src : ''
  const local = localImageTarget(src)
  const width = parseImageDimension(props.width)
  const height = parseImageDimension(props.height)
  const heightPx = height?.unit === 'px' ? height : null
  if (local !== null && preview) {
    return (
      <PreviewImage
        key={local}
        file={preview}
        written={local}
        alt={props.alt ?? ''}
        width={width}
        height={heightPx}
      />
    )
  }
  if (local !== null) {
    return (
      <LocalMedia
        key={local}
        path={local}
        origin="image"
        alt={props.alt ?? ''}
        imageWidth={width}
        imageHeight={heightPx?.value}
      />
    )
  }
  const remote = remoteImageLabel(src, props.alt)
  if (remote !== null) {
    if (session !== null && WEB_IMAGE_ATTR in props) {
      return (
        <WebImage
          key={src}
          sessionId={session}
          url={src}
          alt={props.alt?.trim() ?? ''}
          maxWidth={width}
          maxHeight={heightPx?.value}
        />
      )
    }
    // No card of its page, since reading one asks the site for the picture.
    return (
      <ConfirmedLink url={src} preview={false}>
        {remote}
      </ConfirmedLink>
    )
  }
  if (src === TOO_LARGE_IMAGE || src.startsWith('data:')) {
    return (
      <InlineImage
        key={src}
        src={src === TOO_LARGE_IMAGE ? null : src}
        alt={props.alt ?? ''}
        title={props.title}
        width={width}
        height={heightPx}
      />
    )
  }
  if (/^blob:/i.test(src)) return <DefaultImage {...props} />
  return <span title={src}>{props.alt}</span>
}

// An explicit path on one line, the only inline code with spaces that can name a file.
const SPACED_PATH = /^(?:\/|~[\\/]|[a-z]:[\\/]|file:)[^\r\n]*$/i

function canBeInlineCodeRef(text: string): boolean {
  const trimmed = text.trim()
  if (
    trimmed === '' ||
    trimmed.includes('\0') ||
    trimmed.startsWith('#') ||
    trimmed.startsWith('//')
  ) {
    return false
  }
  return !/\s/.test(trimmed) || SPACED_PATH.test(trimmed)
}

function PlainCode({ raw, className }: { raw: string; className?: string }) {
  const inTable = useContext(InTable)
  return (
    <code className={className} data-streamdown="inline-code">
      {inTable ? <CellCode text={raw} /> : raw}
    </code>
  )
}

function renderPlainInlineCode(raw: string, className?: string) {
  const webUrl = parseInlineCodeWebUrl(raw)
  if (webUrl !== null) {
    return (
      <ConfirmedLink url={webUrl} preserveText>
        {raw.trim()}
      </ConfirmedLink>
    )
  }
  const code = <PlainCode raw={raw} className={className} />
  const threadRef = parseInlineThreadRef(raw)
  return threadRef ? <SessionRef target={threadRef} fallback={code} /> : code
}

function OutsideInlineCodeRef({ raw, className }: { raw: string; className?: string }) {
  const outside = useOutsideFile(raw)
  if (outside) return <OutsideFileLink file={outside} />
  return renderPlainInlineCode(raw, className)
}

function StandaloneInlineCodeRef({ raw, className }: { raw: string; className?: string }) {
  const file = useFileRef(raw)
  if (file) return <FileLink file={file} />
  if (mightBeOutsideOrAgentPath(raw)) {
    return <OutsideInlineCodeRef raw={raw} className={className} />
  }
  return renderPlainInlineCode(raw, className)
}

function InlineCodeRef({ raw, className }: { raw: string; className?: string }) {
  const snapshot = useContext(FileRefsSnapshotContext)
  if (snapshot === UNPROVIDED_FILE_REFS) {
    return <StandaloneInlineCodeRef raw={raw} className={className} />
  }
  const lookup = resolveFileRefInSnapshot(raw, false, snapshot)
  const pending = lookup.unindexedInlineRoots !== '' || lookup.pendingLinkChecks !== ''
  const body = lookup.ref ? (
    <FileLink file={lookup.ref} />
  ) : mightBeOutsideOrAgentPath(raw) ? (
    <OutsideInlineCodeRef raw={raw} className={className} />
  ) : (
    renderPlainInlineCode(raw, className)
  )
  if (!pending) return body
  return (
    <>
      <FileRefPendingEffect
        unindexedInlineRoots={lookup.unindexedInlineRoots}
        pendingLinkChecks={lookup.pendingLinkChecks}
      />
      {body}
    </>
  )
}

/**
 * Inline code: a formula, a project file chip, a full-span web URL, the id of a session or request
 * this window lists, or plain code (plain inside links).
 */
export function InlineCode({ className, children }: ComponentProps<'code'> & ExtraProps) {
  const insideLink = useContext(InsideLink)
  const math = !!className?.includes('language-math')
  if (math) {
    const tex = textOf(children)
    return (
      <PartBoundary fallback={<code data-streamdown="inline-code">{tex}</code>}>
        <InlineMath tex={tex} />
      </PartBoundary>
    )
  }
  if (!insideLink && typeof children === 'string' && canBeInlineCodeRef(children)) {
    return <InlineCodeRef raw={children} className={className} />
  }
  return (
    <code className={className} data-streamdown="inline-code">
      {children}
    </code>
  )
}

/**
 * The media files a block's file references name, shown under it, each once per message and only
 * under the first block that names it.
 */
function MediaUnder({ node }: ExtraProps) {
  const named = useContext(NamedMediaContext)
  const projectPath = useContext(ProjectPathContext)
  const sessionId = useContext(SessionIdContext)
  if (!projectPath || !sessionId || !named) return null
  const paths = namedMedia(node, projectPath)
  if (paths.length === 0) return null
  return <MediaUnderClaim named={named} keyStr={paths.join('\0')} />
}

function MediaUnderClaim({ named, keyStr }: { named: NamedMedia; keyStr: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [claim, setClaim] = useState<MediaClaim<Element> | null>(null)
  useSyncExternalStore(named.subscribe, named.getVersion)
  useLayoutEffect(() => {
    const at = ref.current
    if (!at || keyStr === '') return
    const next = { at, paths: keyStr.split('\0') }
    setClaim(next)
    return named.claim(next)
  }, [named, keyStr])
  const shown = claim ? named.shown(claim) : []
  const near = useNearView(ref, shown.length > 0)
  return (
    // Empty, a box of no height, until the host finds a file it names (globals.css).
    <div ref={ref} data-media-block="" className="flex flex-col items-start gap-3">
      <MediaRows paths={shown} near={near} />
    </div>
  )
}

function Paragraph(props: ComponentProps<'p'> & ExtraProps) {
  const projectPath = useContext(ProjectPathContext)
  const sessionId = useContext(SessionIdContext)
  // Outside a session the pictures cannot be read, so they stay their alt text.
  const pictures = projectPath && sessionId ? pictureRun(props.node, projectPath) : null
  if (pictures) {
    return (
      <div data-media-block="">
        <MediaGrid paths={pictures} images />
      </div>
    )
  }
  const { node, ...rest } = props
  return (
    <>
      {/* Streamdown's own leaves out the paragraph around a single image, and one on the web may
          be a line of text: the link to it, and why it did not load. */}
      {node?.children.some(isWebImage) ? <p {...rest} /> : <DefaultParagraph {...props} />}
      <MediaUnder node={node} />
    </>
  )
}

function ListItem({ children, ...props }: ComponentProps<'li'> & ExtraProps) {
  const taskChecked = props.node?.children?.some(
    (child) =>
      child.type === 'element' &&
      child.tagName === 'input' &&
      child.properties?.type === 'checkbox' &&
      Boolean(child.properties?.checked),
  )
  return (
    <DefaultListItem {...props} data-task-checked={taskChecked ? 'true' : undefined}>
      {children}
      <MediaUnder node={props.node} />
    </DefaultListItem>
  )
}

function Table(props: ComponentProps<'table'> & ExtraProps) {
  return (
    <>
      <MarkdownTable {...props} />
      <MediaUnder node={props.node} />
    </>
  )
}

/** A task list's box: checked or not as the agent wrote it, and never something to click. */
function TaskCheckbox({ type, checked }: ComponentProps<'input'> & ExtraProps) {
  if (type !== 'checkbox') return null
  return (
    <span data-task-box="" role="checkbox" aria-checked={!!checked} aria-disabled>
      {checked && <HugeiconsIcon icon={Tick02Icon} strokeWidth={1.9} aria-hidden />}
    </span>
  )
}

function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children)
  return ''
}

function Emphasis({ children, className }: ComponentProps<'em'> & ExtraProps) {
  return (
    <em className={className} data-cjk-emphasis={HAN.test(textOf(children)) ? '' : undefined}>
      {children}
    </em>
  )
}

/** A key from `<kbd>`, as the interface draws its shortcuts, sized to the prose. */
function Key({ children }: ComponentProps<'kbd'> & ExtraProps) {
  return (
    <Kbd className="pointer-events-auto h-auto min-h-[1.5em] min-w-[1.5em] px-[0.45em] text-[0.8667em] select-text">
      {children}
    </Kbd>
  )
}

function MarkedLongId({ children }: Record<string, unknown>) {
  return <LongId id={textOf(children as ReactNode)} />
}

// What can stand finished in a block that is still written draws again only when it says something
// new.
const components: Components = {
  a: memo(Link, sameByNode),
  img: memo(MarkdownImage, sameByNode),
  p: memo(Paragraph, sameByNode),
  li: memo(ListItem, sameByNode),
  tr: memo(defaultComponents.tr, sameByNode),
  th: memo(defaultComponents.th, sameByNode),
  td: memo(defaultComponents.td, sameByNode),
  table: Table,
  blockquote: Blockquote,
  code: BlockCode,
  inlineCode: InlineCode,
  input: TaskCheckbox,
  em: Emphasis,
  kbd: Key,
  [LONG_ID_TAG]: MarkedLongId,
}

// The link component opens links itself (web-link.tsx), so Streamdown's own check stays off.
const linkSafety = { enabled: false }

// The blocks and tables draw their own actions (code-frame.tsx, markdown-table.tsx).
const controls = false

// A `$$` still open is left open, so it shows as its source and KaTeX draws it once it closes
// (maths.ts, openMath), instead of being closed for KaTeX at every chunk.
const repair = { katex: false }
const singleBlock = (markdown: string): string[] => [markdown]

// Display math blocks increment a message-wide CSS `equation` counter; `content-visibility: auto`
// implies `contain: style`, which scopes counters to the chunk, so chunks with display math stay
// uncontained to preserve sequential equation numbering.
const DISPLAY_MATH_RE = /\$\$|(?:`{3,}|~{3,})\s*math\b/

/**
 * How often, at most, a text being written renders what came: each render of the tail parses its
 * open block again and restyles and lays it out, and rendering at every chunk of a fast stream kept
 * Blink's heap growing by about 300 MB over a 300 KB reply.
 */
const WRITING_RENDER_MS = 50

interface Text {
  markdown: string
  step: TextStep | undefined
}

/** What has come since the text shown: the newest text, and one step to it from the one shown. */
interface Waiting {
  markdown: string
  id: number | null
  /** The id of the text shown. */
  from: number | null
  /** What was appended to the text shown, or null when it changed otherwise. */
  appended: string | null
  /** When the text shown was last replaced. */
  at: number
  timer: ReturnType<typeof setTimeout> | undefined
}

/**
 * The text a message renders: while it is written, what came at most every WRITING_RENDER_MS,
 * the newest always following within that time; the rest of the time, and as soon as the writing
 * ends, the text as it is. The step given to useChunks goes from the text shown, so it still reads
 * only what was appended.
 */
function useWritingCadence(markdown: string, step: TextStep | undefined, writing: boolean): Text {
  const [shown, setShown] = useState<Text>(() => ({ markdown, step }))
  if (!writing && (shown.markdown !== markdown || shown.step?.id !== step?.id)) {
    setShown({ markdown, step })
  }
  const waiting = useRef<Waiting>({
    markdown,
    id: step?.id ?? null,
    from: step?.id ?? null,
    appended: '',
    at: 0,
    timer: undefined,
  })
  useLayoutEffect(() => {
    const queue = waiting.current
    if (!writing) {
      clearTimeout(queue.timer)
      Object.assign(queue, { markdown, id: step?.id ?? null, appended: '', timer: undefined })
      queue.from = queue.id
      return
    }
    if (markdown === queue.markdown) return
    const id = step?.id ?? null
    const follows = step !== undefined && step.after !== null && step.after === queue.id
    queue.appended = follows && queue.appended !== null ? queue.appended + step.appended : null
    queue.markdown = markdown
    queue.id = id
    if (queue.timer !== undefined) return
    const show = (): void => {
      queue.timer = undefined
      queue.at = performance.now()
      const next: TextStep | undefined =
        queue.id === null
          ? undefined
          : {
              id: queue.id,
              after: queue.appended === null ? null : queue.from,
              appended: queue.appended ?? '',
            }
      setShown({ markdown: queue.markdown, step: next })
      queue.from = queue.id
      queue.appended = ''
    }
    const wait = queue.at + WRITING_RENDER_MS - performance.now()
    if (wait <= 0) show()
    else queue.timer = setTimeout(show, wait)
  })
  useEffect(() => {
    const queue = waiting.current
    return () => clearTimeout(queue.timer)
  }, [])
  return writing ? shown : { markdown, step }
}

/**
 * A finished text that is nothing but JSON as a code block, else null. One that finishes while
 * shown changes in a second pass before the paint, for its place in the thread to be read first.
 */
function useBareJson(
  markdown: string,
  finished: boolean,
  root: RefObject<HTMLElement | null>,
): string | null {
  const fenced = useMemo(() => (finished ? fenceBareJson(markdown) : null), [markdown, finished])
  const isJson = fenced !== null
  const [shown, setShown] = useState(isJson)
  const putBack = useRef<(() => void) | null>(null)
  if (shown && !isJson) setShown(false)
  useLayoutEffect(() => {
    if (!isJson) return
    if (!shown) {
      putBack.current = root.current && holdCutOffElement(root.current)
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the place is read from the DOM
      setShown(true)
      return
    }
    putBack.current?.()
    putBack.current = null
  }, [isJson, shown, root])
  return shown ? fenced : null
}

// Bounded caches for a finished text's blocks, so entering a session again skips parsing them.
const settledBlocksCache = new BoundedTextLruCache<string[]>({
  maxEntries: MARKDOWN_BLOCKS_CACHE_ENTRIES,
  maxChars: MARKDOWN_BLOCKS_CACHE_CHARS,
})
const settledSpacedImagesCache = new BoundedTextLruCache<string>({
  maxEntries: MARKDOWN_BLOCKS_CACHE_ENTRIES,
  maxChars: MARKDOWN_BLOCKS_CACHE_CHARS,
})

const parseSettledMarkdownBlocks = (text: string): string[] =>
  settledBlocksCache.getOrCompute(text, parseMarkdownBlocks)

/**
 * The text's chunks, kept from the previous render while the text only grows. A long message's are
 * kept while it is not shown too, with the places its chunks were laid out at (in-parts.ts).
 * `plain` leaves the text as written: no fences for a bare `<svg>` or formula in it.
 */
function useChunks(
  markdown: string,
  live: boolean,
  key: string | null,
  step: TextStep | undefined,
  plain: boolean,
): SavedParts {
  const [validator, setValidator] = useState<DisplayTexValidator | null>(loadedDisplayTexValidator)
  const activeValidator = validator ?? undefined
  const textId = step?.id ?? null
  const [split, setSplit] = useState<SavedParts & { textId: number | null }>(() => {
    const kept = savedParts(key, markdown)
    return {
      ...splitIntoChunks(markdown, live, kept ?? undefined, undefined, activeValidator, plain),
      slots: kept?.slots ?? new Map(),
      textId,
    }
  })
  let current = split
  // The same string, as an entry changed otherwise keeps it, compares without reading it.
  if (
    split.markdown === markdown &&
    split.live === live &&
    split.plain === plain &&
    split.validateBareTex === activeValidator
  ) {
    if (split.textId !== textId) {
      current = { ...split, textId }
      setSplit(current)
    }
  } else {
    const appended =
      split.validateBareTex === activeValidator &&
      step &&
      step.after !== null &&
      step.after === split.textId
    current = {
      ...splitIntoChunks(
        markdown,
        live,
        split,
        appended ? step.appended : undefined,
        activeValidator,
        plain,
      ),
      slots: split.validateBareTex === activeValidator ? split.slots : new Map(),
      textId,
    }
    setSplit(current)
  }
  const needsValidator = Boolean(current.needsBareTexValidator) && validator === null
  useEffect(() => {
    if (!needsValidator) return
    let mounted = true
    void loadDisplayTexValidator()
      .then((loaded) => {
        if (mounted) setValidator(() => loaded)
      })
      .catch(() => {})
    return () => {
      mounted = false
    }
  }, [needsValidator])
  return current
}

/** Holds the place of a chunk not rendered: as it was last laid out, else at about its height. */
const ChunkPlaceholder = memo(function ChunkPlaceholder({
  markdown,
  slot,
}: {
  markdown: string
  slot: Slot | null
}) {
  const estimate = useMemo(() => (slot ? 0 : markdownHeight(markdown)), [markdown, slot])
  const style = slot
    ? { height: slot.height, marginTop: slot.before, marginBottom: slot.after }
    : { height: estimate }
  return (
    <div
      aria-hidden
      className="markdown-chunk"
      data-part-placeholder=""
      data-chunk-away=""
      style={style}
    />
  )
})

/**
 * While the message is written, marks its last block, the last child of the last chunk that is
 * not an empty media block, for the last-block rules in globals.css, which find it by position
 * only once it is written: a position rule tested while it streams restyled the whole subtrees of
 * the blocks before each block added.
 */
function useLastBlockMark(root: RefObject<HTMLElement | null>, live: boolean): void {
  const marked = useRef<Element | null>(null)
  useLayoutEffect(() => {
    let last = live ? (root.current?.lastElementChild?.lastElementChild ?? null) : null
    while (last?.hasAttribute('data-media-block') && !last.hasChildNodes()) {
      last = last.previousElementSibling
    }
    if (last === marked.current) return
    marked.current?.removeAttribute('data-last-block')
    last?.setAttribute('data-last-block', '')
    marked.current = last
  })
}

type ChunkOptions = Pick<MarkdownProps, 'components' | 'remarkPlugins' | 'hardBreaks'>

/** The chunk at `index`, rendered or holding its place. */
function chunkElement(
  index: number,
  markdown: string,
  rendered: boolean,
  refs: References,
  last: boolean,
  view: View,
  live: boolean,
  jsonMode: boolean,
  { components, remarkPlugins, hardBreaks }: ChunkOptions,
): ReactElement {
  const key = jsonMode ? `json-${index}` : index
  // By position: when the tail settles, the chunk in its place keeps its rendered blocks.
  return rendered ? (
    <Chunk
      key={key}
      {...referenceContext(refs, index, markdown, last)}
      last={last}
      markdown={markdown}
      live={live}
      components={components}
      remarkPlugins={remarkPlugins}
      hardBreaks={hardBreaks}
    />
  ) : (
    <ChunkPlaceholder key={key} markdown={markdown} slot={slotOf(view, index, markdown.length)} />
  )
}

/**
 * Agent prose. Raw HTML goes through the sanitizer, and an inline `<svg>` is first written as an
 * `svg` code block (`inline-svg.ts`) and a `\[...\]` on lines of its own as a `$$` block
 * (`maths.ts`). A long text renders in chunks (`chunks.ts`), so a streamed update re-renders, lays
 * out and paints the live tail instead of the whole message, and only its chunks near the view
 * render (`in-parts.ts`). The settled chunks' elements are kept while only the tail changes, so an
 * update renders the tail alone. Streaming mode splits each chunk into memoized blocks, and the
 * mode never changes: static mode renders one tree, so switching when a message finishes would
 * rebuild all of it. Finishing only turns off incomplete-markdown repair.
 */
function MarkdownImpl({
  markdown,
  step,
  streaming = false,
  className,
  components: customComponents,
  remarkPlugins: customRemarkPlugins,
  hardBreaks = true,
  rawHtml = true,
  bareJson = false,
  progressive = false,
}: MarkdownProps) {
  // Finishing re-renders every code block and table to enable their controls; deferring it lets
  // React split that work across frames instead of blocking one.
  const live = useDeferredValue(streaming)
  // A message's, so a long one keeps its chunks and their places while it is not shown.
  const sessionId = useContext(SessionIdContext)
  const entryId = useContext(EntryIdContext)
  const root = useRef<HTMLDivElement>(null)
  const text = useWritingCadence(markdown, step, streaming)
  const json = useBareJson(text.markdown, bareJson && !streaming && !live, root)
  const key =
    json === null && sessionId !== null && entryId !== null ? `${sessionId}\0${entryId}` : null
  const activeMarkdown = json ?? text.markdown
  const split = useChunks(
    activeMarkdown,
    live,
    key,
    json === null ? text.step : undefined,
    !rawHtml,
  )
  const { settled, tail, slots, references } = split
  const count = settled.length + 1
  const progressiveEnabled = progressive !== false
  const shouldProgressivelyMount =
    progressiveEnabled && !live && count > INITIAL_PROGRESSIVE_MARKDOWN_CHUNKS
  const [progressiveState, setProgressiveState] = useState<{
    source: string
    mounted: number
  }>(() => ({
    source: activeMarkdown,
    mounted: shouldProgressivelyMount
      ? INITIAL_PROGRESSIVE_MARKDOWN_CHUNKS
      : Number.POSITIVE_INFINITY,
  }))
  if (shouldProgressivelyMount && progressiveState.source !== activeMarkdown) {
    setProgressiveState({
      source: activeMarkdown,
      mounted: INITIAL_PROGRESSIVE_MARKDOWN_CHUNKS,
    })
  }
  const mountedChunks = !shouldProgressivelyMount
    ? count
    : progressiveState.source === activeMarkdown
      ? Math.min(count, progressiveState.mounted)
      : INITIAL_PROGRESSIVE_MARKDOWN_CHUNKS
  useEffect(() => {
    if (progressive !== true || !shouldProgressivelyMount || mountedChunks >= count) return
    let cancelled = false
    const frame = requestAnimationFrame(() => {
      if (cancelled) return
      startTransition(() => {
        setProgressiveState((prev) => {
          const base =
            prev.source === activeMarkdown ? prev.mounted : INITIAL_PROGRESSIVE_MARKDOWN_CHUNKS
          const next = nextProgressiveChunkCount(base, count)
          return prev.source === activeMarkdown && next === prev.mounted
            ? prev
            : { source: activeMarkdown, mounted: next }
        })
      })
    })
    return () => {
      cancelled = true
      cancelAnimationFrame(frame)
    }
  }, [progressive, shouldProgressivelyMount, mountedChunks, count, activeMarkdown])
  const view = useRenderedChunks(split, streaming, root, slots)
  useLastBlockMark(root, streaming)
  const containCutoff = resolveMarkdownContainCutoff(mountedChunks, live)
  useLayoutEffect(() => {
    const el = root.current
    if (!el) return
    syncMarkdownChunkAttributes(el.children, containCutoff)
  }, [containCutoff, mountedChunks, view])
  useEffect(() => {
    if (count > 1) saveParts(key, split)
  }, [key, split, count])
  const projectPath = useContext(ProjectPathContext)
  const [named] = useState(() => new NamedMedia(undefined, projectPath))
  useLayoutEffect(() => {
    named.setWorkspaceRoot(projectPath)
  }, [named, projectPath])
  const options = useMemo(
    () => ({
      components: customComponents,
      remarkPlugins: customRemarkPlugins,
      hardBreaks,
    }),
    [customComponents, customRemarkPlugins, hardBreaks],
  )
  const jsonMode = json !== null
  const settledLimit = Math.min(settled.length, mountedChunks)
  const settledElements = useMemo(
    () =>
      settled
        .slice(0, settledLimit)
        .map((chunk, i) =>
          chunkElement(
            i,
            chunk,
            isRendered(view, i, count, streaming),
            references,
            false,
            view,
            live,
            jsonMode,
            options,
          ),
        ),
    [settled, settledLimit, references, view, count, streaming, live, jsonMode, options],
  )
  const last = settled.length
  const showTail = mountedChunks > last
  const tailElement = showTail
    ? chunkElement(
        last,
        tail,
        isRendered(view, last, count, streaming),
        references,
        true,
        view,
        live,
        jsonMode,
        options,
      )
    : null
  return (
    <div
      ref={root}
      className={cn('markdown', !streaming && 'markdown-written', className)}
      data-bare-json={jsonMode ? '' : undefined}
    >
      <WritingContext value={live}>
        <NamedMediaContext value={named}>
          <KeepInPlace root={root} view={view}>
            {count === 1
              ? tailElement
                ? [tailElement]
                : []
              : tailElement
                ? [...settledElements, tailElement]
                : settledElements}
          </KeepInPlace>
        </NamedMediaContext>
      </WritingContext>
    </div>
  )
}

/**
 * A chunk of the text. Huli: streamed words show as they arrive, without affectUI's fade: each
 * word's fade ran on the main thread for 420 ms, so with words arriving all the time a streaming
 * reply restyled and repainted at the display's rate, not at the stream's.
 */
const Chunk = memo(function Chunk({
  markdown,
  prefix,
  suffix,
  last,
  live,
  components: customComponents,
  remarkPlugins: customRemarkPlugins,
  hardBreaks = true,
}: Pick<MarkdownProps, 'components' | 'remarkPlugins' | 'hardBreaks'> & {
  markdown: string
  prefix: string
  suffix: string
  last: boolean
  live: boolean
}) {
  const mergedComponents = useMemo(
    () => (customComponents ? { ...components, ...customComponents } : components),
    [customComponents],
  )
  const settledPlugins = hardBreaks ? remarkPlugins : remarkDocumentPlugins
  const livePlugins = hardBreaks ? liveRemarkPlugins : liveRemarkDocumentPlugins
  const baseRemarkPlugins = live ? livePlugins : settledPlugins
  const mergedRemarkPlugins = useMemo(
    () =>
      customRemarkPlugins ? [...baseRemarkPlugins, ...customRemarkPlugins] : baseRemarkPlugins,
    [baseRemarkPlugins, customRemarkPlugins],
  )
  const { source, scope } = useMemo(
    () =>
      renderInput(
        live
          ? spacedImages(markdown)
          : settledSpacedImagesCache.getOrCompute(markdown, spacedImages),
        prefix,
        suffix,
        last,
      ),
    [markdown, prefix, suffix, last, live],
  )
  const hasDisplayMath = useMemo(() => DISPLAY_MATH_RE.test(markdown), [markdown])
  const scopedPlugins = useMemo<typeof rehypePlugins>(
    () => (scope ? [[localContent, scope], ...rehypePlugins] : rehypePlugins),
    [scope],
  )
  const themes = useCodeThemes()
  const plugins = useMemo(() => pluginsFor(themes), [themes])
  return (
    <LiveContext value={live}>
      {/* The last-block rules in globals.css name the chunks by this class and data-chunk-last. */}
      <Streamdown
        key={scope ? (last ? 'footer' : 'body') : 'plain'}
        className="markdown-chunk"
        data-has-display-math={hasDisplayMath ? '' : undefined}
        mode="streaming"
        parseIncompleteMarkdown={live && !suffix}
        parseMarkdownIntoBlocksFn={
          scope ? singleBlock : live ? parseMarkdownBlocks : parseSettledMarkdownBlocks
        }
        remend={repair}
        isAnimating={live}
        animated={false}
        skipHtml
        plugins={plugins}
        remarkPlugins={mergedRemarkPlugins}
        rehypePlugins={scopedPlugins}
        components={mergedComponents}
        linkSafety={linkSafety}
        controls={controls}
        codeBlockMaxHeight={0}
        tableMaxHeight={0}
        lineNumbers={false}
      >
        {source}
      </Streamdown>
    </LiveContext>
  )
})

export default memo(MarkdownImpl)
