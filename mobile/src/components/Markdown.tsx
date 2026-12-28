// Agents' replies as a phone reads them: comfortable type, headings, lists with hanging indents,
// quotes and alerts, footnotes and folded sections, tables that scroll sideways with their numbers
// on the right (MarkdownTable.tsx), code in cards (MarkdownCode.tsx), formulas (Formula.tsx),
// diagrams and SVG as the pictures they describe (DrawnBlock.tsx), and the cards agents draw
// (cards/). Links and inline code that name
// a file of the session's folder open it, and an `#anchor` link scrolls to its heading
// (MarkdownRuns.tsx). A reply still streaming ends in a caret. A sent prompt's mentions and links
// read as chips.

import { memo, use, useEffect, useId, useMemo, useReducer, useRef, type ReactNode } from 'react'
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import { fenceBareJson } from '@shared/markdown-bare-json'
import { fenceBareMath } from '@shared/markdown-bare-tex'
import { joinCodeNotes, REPLY_CARD_LANGUAGE } from '@shared/reply-cards'
import { REVIEW_BLOCK } from '@shared/review'
import { RevealContext, SeekContext } from '../ui/session/anchors'
import { textKey, useDisclosure } from '../ui/session/disclosure'
import { useFileRefs } from '../ui/session/fileRefs'
import { mathEm } from '../ui/session/formulaFit'
import { G, Icon, type IconSpec } from '../ui/session/icons'
import {
  ITEM_GAP,
  SIZES,
  type Look,
  type MarkdownChips,
  type MarkdownSize,
} from '../ui/session/look'
import {
  keepBlocks,
  parseBlocks,
  streamBlocks,
  type Block,
  type Settled,
} from '../ui/session/markdown'
import { withReferences } from '../ui/session/markdownFile'
import type { AlertKind } from '../ui/session/markdownRegions'
import { useSessionTokens, type SessionTokens } from '../ui/session/palette'
import { drawTex } from '../ui/session/tex'
import { ReplyCardView } from './cards/ReplyCardView'
import { ReviewBlock } from './cards/ReviewBlock'
import { DrawnBlock } from './DrawnBlock'
import { FormulaBlock } from './Formula'
import { CodeBlock } from './MarkdownCode'
import { Heading, Note, Para } from './MarkdownRuns'
import { MarkdownTable } from './MarkdownTable'

/**
 * The end of a reply still being written. It stands still: in the reply's last line, each blink
 * laid the whole paragraph out again twice a second.
 */
function Caret(props: { color: string }) {
  return <Text style={{ color: props.color }}> ▍</Text>
}

const BULLETS = ['•', '◦', '▪']

function Blocks(props: {
  blocks: Block[]
  look: Look
  depth: number
  tail?: ReactNode
  /** What leads the first paragraph, such as a sent prompt's command. */
  head?: ReactNode
  /** The blocks go on from others above, as a later part of a long reply. */
  continues?: boolean
}) {
  const { look, depth } = props
  const gap = SIZES[look.size].gap
  const last = props.blocks.length - 1
  const from = props.continues ? 1 : 0
  return (
    <View style={{ gap }}>
      {props.blocks.map((block, index) => (
        <BlockItem
          key={index}
          block={block}
          index={from + index}
          look={look}
          depth={depth}
          tail={index === last ? props.tail : undefined}
          head={index === 0 ? props.head : undefined}
        />
      ))}
    </View>
  )
}

/**
 * One block, which redraws only when it changed: while a reply streams in, the blocks before the
 * one being written keep their objects (keepBlocks) and are passed by.
 */
const BlockItem = memo(function BlockItem(props: {
  block: Block
  index: number
  look: Look
  depth: number
  tail: ReactNode | undefined
  head: ReactNode | undefined
}) {
  const { block, index, look, depth, tail } = props
  const { c } = look.t
  if (index === 0 && props.head && block.kind === 'para') {
    return <Para text={block.text} look={look} tail={tail} head={props.head} />
  }
  switch (block.kind) {
    case 'heading': {
      const big = look.size === 'body'
      const fontSize =
        block.level === 1
          ? big
            ? 21
            : 18
          : block.level === 2
            ? big
              ? 18.5
              : 16.5
            : look.body.fontSize!
      return (
        <Heading
          text={block.text}
          look={look}
          tail={tail}
          style={{
            fontSize,
            lineHeight: Math.round(fontSize * 1.4),
            fontWeight: block.level <= 3 ? '700' : '600',
            marginTop: index > 0 && block.level <= 2 ? 6 : 0,
          }}
        />
      )
    }
    case 'para':
      return <Para text={block.text} look={look} tail={tail} />
    case 'code':
      return (
        <View style={{ gap: 4 }}>
          <Code block={block} look={look} />
          {tail ? <Text style={look.body}>{tail}</Text> : null}
        </View>
      )
    case 'math':
      return (
        <View style={{ gap: 4 }}>
          <FormulaBlock
            tex={block.tex}
            open={block.open}
            em={mathEm(look.body.fontSize!, look.scale)}
            color={look.color}
          />
          {tail ? <Text style={look.body}>{tail}</Text> : null}
        </View>
      )
    case 'details':
      return <Details block={block} look={look} depth={depth} tail={tail} />
    case 'note':
      return (
        <Note label={block.label} look={look}>
          <Blocks
            blocks={block.blocks}
            look={{ ...look, color: c.textSecondary }}
            depth={depth}
            tail={tail}
          />
        </Note>
      )
    case 'rule':
      return (
        <View
          style={{
            height: StyleSheet.hairlineWidth,
            backgroundColor: c.borderStrong,
            marginVertical: 4,
          }}
        />
      )
    case 'quote':
      if (block.alert) {
        return (
          <Alert kind={block.alert} blocks={block.blocks} look={look} depth={depth} tail={tail} />
        )
      }
      return (
        <View style={[styles.quote, { borderLeftColor: c.borderStrong }]}>
          <Blocks
            blocks={block.blocks}
            look={{ ...look, color: c.textSecondary }}
            depth={depth}
            tail={tail}
          />
        </View>
      )
    case 'table':
      return (
        <View style={{ gap: 4 }}>
          <MarkdownTable block={block} look={look} />
          {tail ? <Text style={look.body}>{tail}</Text> : null}
        </View>
      )
    case 'list': {
      const lastNumber = block.start + block.items.length - 1
      const marker = block.ordered
        ? String(lastNumber).length * (look.body.fontSize! * 0.6) + 14
        : block.items.some((item) => item.task !== null)
          ? 23
          : 18
      const itemLast = block.items.length - 1
      return (
        <View style={{ gap: ITEM_GAP[look.size] }}>
          {block.items.map((item, i) => (
            <View key={i} style={styles.item}>
              <View style={{ width: marker }}>
                {item.task !== null ? (
                  <View style={{ height: look.body.lineHeight, justifyContent: 'center' }}>
                    <Icon
                      icon={item.task ? G.done : G.todo}
                      size={16}
                      color={item.task ? c.success : c.textTertiary}
                    />
                  </View>
                ) : (
                  <Text
                    style={[
                      look.body,
                      {
                        color: c.textSecondary,
                        fontVariant: ['tabular-nums'],
                        fontWeight: block.ordered ? '500' : '700',
                      },
                    ]}
                  >
                    {block.ordered
                      ? `${block.start + i}.`
                      : BULLETS[Math.min(depth, BULLETS.length - 1)]}
                  </Text>
                )}
              </View>
              <View style={look.chips ? styles.itemFit : styles.itemFill}>
                <Blocks
                  blocks={item.blocks}
                  look={item.task ? { ...look, color: c.textSecondary } : look}
                  depth={depth + 1}
                  tail={i === itemLast ? tail : undefined}
                />
              </View>
            </View>
          ))}
        </View>
      )
    }
  }
})

/**
 * A code block, or what its language says it is: a card, a review's findings, or the picture a
 * diagram's or an SVG's code describes. A prompt shows what the user wrote.
 */
function Code(props: { block: Extract<Block, { kind: 'code' }>; look: Look }) {
  const { block, look } = props
  if (!look.chips) {
    const lang = block.lang.toLowerCase()
    if (lang === REPLY_CARD_LANGUAGE) {
      return <ReplyCardView meta={block.meta} source={block.text} open={block.open} look={look} />
    }
    if (lang === REVIEW_BLOCK) {
      return <ReviewBlock source={block.text} open={block.open} look={look} />
    }
  }
  const code = <CodeBlock lang={block.lang} meta={block.meta} text={block.text} look={look} />
  const kind = drawnKind(block)
  return kind ? <DrawnBlock kind={kind} source={block.text} open={block.open} code={code} /> : code
}

function drawnKind(block: Extract<Block, { kind: 'code' }>): 'mermaid' | 'svg' | null {
  const lang = block.lang.toLowerCase()
  if (lang === 'mermaid' || lang === 'mmd') return 'mermaid'
  if (lang === 'svg') return 'svg'
  // Agents write an SVG under the languages it is written in, too.
  const markup = lang === 'xml' || lang === 'html'
  return markup && /^\s*(?:<\?xml[^>]*>\s*)?<svg[\s>][\s\S]*<\/svg>\s*$/i.test(block.text)
    ? 'svg'
    : null
}

const ALERTS: Record<
  AlertKind,
  { title: string; icon: IconSpec; color(t: SessionTokens): string }
> = {
  note: { title: '备注', icon: G.info, color: ({ c }) => c.tint },
  tip: { title: '提示', icon: G.artifact, color: ({ c }) => c.success },
  important: { title: '重要', icon: G.comment, color: ({ s }) => s.merged },
  warning: { title: '警告', icon: G.warning, color: ({ c }) => c.warning },
  caution: { title: '小心', icon: G.error, color: ({ c }) => c.danger },
}

/** One of GitHub's alerts: a quote with a title that says what kind of note it is. */
function Alert(props: {
  kind: AlertKind
  blocks: Block[]
  look: Look
  depth: number
  tail: ReactNode
}) {
  const { title, icon, color } = ALERTS[props.kind]
  const tint = color(props.look.t)
  return (
    <View style={[styles.quote, styles.alert, { borderLeftColor: tint }]}>
      <View style={styles.alertTitle}>
        <Icon icon={icon} size={15} color={tint} />
        <Text style={[styles.alertWord, { color: tint }]}>{title}</Text>
      </View>
      <Blocks blocks={props.blocks} look={props.look} depth={props.depth} tail={props.tail} />
    </View>
  )
}

/** A `<details>` section, folded under its summary. */
function Details(props: {
  block: Extract<Block, { kind: 'details' }>
  look: Look
  depth: number
  tail: ReactNode
}) {
  const { block, look } = props
  const { c } = look.t
  const [open, setOpen] = useDisclosure(
    `details:${look.scope}:${textKey(block.summary)}`,
    block.open,
  )
  return (
    <View style={styles.details}>
      <Pressable
        onPress={() => setOpen((was) => !was)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        style={styles.summary}
      >
        <View style={[styles.turn, { height: look.body.lineHeight }]}>
          <Icon icon={open ? G.down : G.right} size={12} color={c.textSecondary} />
        </View>
        <View style={styles.itemFill}>
          <Para text={block.summary || '详情'} look={look} style={styles.summaryText} />
        </View>
      </Pressable>
      {open ? (
        <View style={styles.inside}>
          <Blocks blocks={block.blocks} look={look} depth={props.depth} tail={props.tail} />
        </View>
      ) : props.tail ? (
        <Text style={look.body}>{props.tail}</Text>
      ) : null}
    </View>
  )
}

/** How often at most a reply being written is read into blocks again. */
const STREAM_PARSE_EVERY = 100
/** Finished texts read into blocks, kept for when their rows mount again; the oldest go first. */
const PARSED_KEPT = 200
const parsedTexts = new Map<string, Block[]>()

function parseKept(source: string): Block[] {
  const known = parsedTexts.get(source)
  if (known) {
    parsedTexts.delete(source)
    parsedTexts.set(source, known)
    return known
  }
  let text = withReferences(joinCodeNotes(source))
  text = fenceBareJson(text) ?? text
  // A paragraph of TeX without its `$$`, when the phone can draw it.
  if (text.includes('\\')) text = fenceBareMath(text, false, (tex) => drawTex(tex, true) !== null)
  const blocks = parseBlocks(text)
  parsedTexts.set(source, blocks)
  if (parsedTexts.size > PARSED_KEPT) parsedTexts.delete(parsedTexts.keys().next().value!)
  return blocks
}

/** `text`, but while `every` is set no more often than that: the latest arrives after the wait. */
function useThrottled(text: string, every: number): string {
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  const shown = useRef({ text, at: 0 })
  const now = Date.now()
  if (shown.current.text !== text && (every === 0 || now - shown.current.at >= every)) {
    shown.current = { text, at: now }
  }
  const behind = shown.current.text !== text
  useEffect(() => {
    if (!behind) return
    const timer = setTimeout(redraw, Math.max(0, shown.current.at + every - Date.now()))
    return () => clearTimeout(timer)
  })
  return shown.current.text
}

/**
 * A text's blocks. A finished one is read once and kept; a streaming one is read at most every
 * STREAM_PARSE_EVERY, and the blocks it had already keep their objects, so only the one being
 * written redraws.
 */
function useBlocks(markdown: string, streaming: boolean): Block[] {
  const shown = useThrottled(markdown, streaming ? STREAM_PARSE_EVERY : 0)
  const before = useRef<Block[]>([])
  const settled = useRef<Settled | null>(null)
  return useMemo(() => {
    const blocks = keepBlocks(
      before.current,
      streaming ? streamBlocks(shown, settled) : parseKept(shown),
    )
    if (!streaming) settled.current = null
    before.current = blocks
    return blocks
  }, [shown, streaming])
}

/** A reply is no wider than this on a large screen, and leaves this much of a phone's. */
const WIDEST = 700
const MARGINS = 40

export const Markdown = memo(function Markdown(props: {
  markdown: string
  /** Still being written: a caret stands at its end. */
  streaming?: boolean
  size?: MarkdownSize
  color?: string
  /** Shows a paragraph that is one picture as the picture, where this finds its address. */
  image?: (href: string) => string | null
  /** Opens a link instead of the browser. */
  onLink?: (href: string) => void
  /** A sent prompt's mentions and links, read as chips. */
  chips?: MarkdownChips
  /** What leads the text, such as a sent prompt's command. */
  head?: ReactNode
  /** The text goes on from a part above it, as a later part of a long reply does. */
  continues?: boolean
  /** What the text is part of, such as a long reply drawn in parts, for its `#anchor` links. */
  anchors?: string
  /** The text of a file, whose lines run together to its paragraphs' ends. */
  flow?: boolean
}) {
  const t = useSessionTokens()
  const refs = useFileRefs()
  const reveal = use(RevealContext)
  const seek = use(SeekContext)
  const own = useId()
  const scope = props.anchors ?? own
  const size = props.size ?? 'body'
  const color = props.color ?? t.c.text
  const parsed = useBlocks(props.markdown, !!props.streaming)
  const { fontScale: scale, width: screen } = useWindowDimensions()
  const look = useMemo<Look>(
    () => ({
      t,
      color,
      size,
      body: { fontSize: SIZES[size].fontSize, lineHeight: SIZES[size].lineHeight, color },
      scale,
      width: Math.min(screen, WIDEST) - MARGINS,
      image: props.image,
      link: props.onLink,
      refs,
      chips: props.chips ?? null,
      scope,
      reveal,
      seek,
      flow: !!props.flow,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      t.c,
      t.s,
      color,
      size,
      scale,
      screen,
      props.image,
      props.onLink,
      refs,
      props.chips,
      scope,
      reveal,
      seek,
      props.flow,
    ],
  )
  const tail = useMemo(
    () => (props.streaming ? <Caret color={t.c.accent} /> : undefined),
    [props.streaming, t.c.accent],
  )
  if (parsed.length === 0) {
    return tail || props.head ? (
      <Text style={look.body}>
        {props.head}
        {tail}
      </Text>
    ) : null
  }
  if (props.head && parsed[0]!.kind !== 'para') {
    return (
      <View style={{ gap: SIZES[size].gap }}>
        <Text style={look.body}>{props.head}</Text>
        <Blocks blocks={parsed} look={look} depth={0} tail={tail} />
      </View>
    )
  }
  return (
    <Blocks
      blocks={parsed}
      look={look}
      depth={0}
      tail={tail}
      head={props.head}
      {...(props.continues ? { continues: true } : {})}
    />
  )
})

const styles = StyleSheet.create({
  quote: { borderLeftWidth: 3, paddingLeft: 12, borderRadius: 1 },
  alert: { gap: 6 },
  alertTitle: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  alertWord: { fontSize: 14, fontWeight: '600' },
  details: { gap: 8 },
  summary: { flexDirection: 'row' },
  summaryText: { fontWeight: '600' },
  turn: { width: 20, justifyContent: 'center' },
  inside: { paddingLeft: 20 },
  item: { flexDirection: 'row' },
  itemFill: { flex: 1, minWidth: 0 },
  // A sent prompt's bubble is as wide as its text. From a basis of 0 a list counted for nothing
  // there: the bubble took the width of its other lines, and the list wrapped past its end.
  itemFit: { flexGrow: 1, flexShrink: 1, flexBasis: 'auto', minWidth: 0 },
})
