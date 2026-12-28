// The text of a reply's blocks: its runs, with links, code, formulas and footnote marks, and the
// chips of a sent prompt's mentions.

import { useEffect, useMemo, useRef, type ComponentRef, type ReactNode, type Ref } from 'react'
import { StyleSheet, Text, View, type TextStyle } from 'react-native'
import { headingSlug, inlineText, keepHeading } from '../ui/session/anchors'
import { findChips, type Chip } from '../ui/session/chips'
import { knownFileRef, openFile } from '../ui/session/fileRefs'
import { lineMath, mathEm, standsAlone, type LineMath } from '../ui/session/formulaFit'
import { follow, noteSlug, showNote, type Look } from '../ui/session/look'
import { inline, type Inline } from '../ui/session/markdown'
import { flowed } from '../ui/session/markdownFile'
import { MONO } from '../ui/session/palette'
import { pictureSource, type PictureSource } from '../ui/session/pictureSource'
import { FormulaBlock, InlineFormula } from './Formula'
import { ReplyPicture } from './ReplyPicture'

/**
 * A run with a background, padded and spaced so that a line never ends in a space of its own: iOS
 * draws a space a line ends in out to the line's end, so code that wrapped left an empty block of
 * its tint at the end of the line before. Its spaces are non-breaking, each after a zero-width
 * space where the line may break, and a zero-width space before it lets the line break there too.
 */
function tinted(text: string): string {
  return `\u00A0${text.replace(/ /g, '\u200B\u00A0')}\u00A0`
}
const BREAK = '\u200B'
/** Keeps what it stands between on one line. */
const JOIN = '\u2060'
/** What a line never ends in, and what none starts with. */
const OPENS = /[(（[［「『“‘《〈【{]$/
const CLOSES = /^[)）\]］」』”’》〉】},，.。、;；:：!！?？%]/

const RAISED: Readonly<Record<string, string>> = {
  '0': '⁰',
  '1': '¹',
  '2': '²',
  '3': '³',
  '4': '⁴',
  '5': '⁵',
  '6': '⁶',
  '7': '⁷',
  '8': '⁸',
  '9': '⁹',
  '+': '⁺',
  '-': '⁻',
  '=': '⁼',
  '(': '⁽',
  ')': '⁾',
  n: 'ⁿ',
  i: 'ⁱ',
}
const LOWERED: Readonly<Record<string, string>> = {
  '0': '₀',
  '1': '₁',
  '2': '₂',
  '3': '₃',
  '4': '₄',
  '5': '₅',
  '6': '₆',
  '7': '₇',
  '8': '₈',
  '9': '₉',
  '+': '₊',
  '-': '₋',
  '=': '₌',
  '(': '₍',
  ')': '₎',
  n: 'ₙ',
  i: 'ᵢ',
  x: 'ₓ',
}

/** The text in the characters Unicode has raised or lowered; null when it lacks one of them. */
function shifted(text: string, signs: Readonly<Record<string, string>>): string | null {
  let out = ''
  for (const ch of text) {
    const sign = signs[ch]
    if (!sign) return null
    out += sign
  }
  return out || null
}

/** A chip's words: a file's name and lines, a folder with its slash, a link's host and path. */
function chipWords(chip: Chip): string {
  if (chip.kind === 'link') {
    const path = chip.path.length > 28 ? `${chip.path.slice(0, 27)}…` : chip.path
    return `${chip.host}${path}`
  }
  return chip.lines ? `${chip.label}:${chip.lines}` : chip.label
}

/** Text with its mentions and links as chips, when the Markdown reads a sent prompt. */
function ChipRuns(props: { text: string; look: Look }): ReactNode {
  const { look } = props
  const chips = look.chips!
  const found = findChips(props.text, chips.resolve)
  if (found.length === 0) return props.text
  const { c, s } = look.t
  const out: ReactNode[] = []
  let at = 0
  for (const chip of found) {
    out.push(`${props.text.slice(at, chip.from)}${BREAK}`)
    out.push(
      <Text
        key={chip.from}
        onPress={() => chips.onOpen(chip)}
        accessibilityRole={chip.kind === 'link' ? 'link' : 'button'}
        accessibilityLabel={props.text.slice(chip.from, chip.to)}
        style={{ color: c.tint, backgroundColor: s.inlineCode, fontWeight: '500' }}
      >
        {tinted(
          `${chip.kind === 'link' ? '' : chip.kind === 'folder' ? '▸ ' : '@'}${chipWords(chip)}`,
        )}
      </Text>,
    )
    at = chip.to
  }
  if (at < props.text.length) out.push(props.text.slice(at))
  return out
}

/** The words `node` starts or ends in, where they are plain. */
const wordsOf = (node: Inline | undefined): string => (node?.t === 'text' ? node.v : '')

function Runs(props: {
  nodes: Inline[]
  look: Look
  /** The formulas of the paragraph, drawn. */
  math: LineMath | null
  color: string
}): ReactNode {
  const { look, math, color } = props
  const { c, s } = look.t
  return props.nodes.map((node, i) => {
    switch (node.t) {
      case 'text':
        return look.chips ? <ChipRuns key={i} text={node.v} look={look} /> : node.v
      case 'code': {
        // Code that names a file of the session's folder opens it, as the desktop's file links.
        const ref = knownFileRef(node.v, look.refs)
        if (ref && look.refs) {
          const refs = look.refs
          return [
            BREAK,
            <Text
              key={i}
              onPress={() => openFile(refs.sessionId, ref.path, ref.line)}
              accessibilityRole="link"
              style={{
                fontFamily: MONO,
                fontSize: look.body.fontSize! - 2.5,
                backgroundColor: s.inlineCode,
                color: c.tint,
              }}
            >
              {tinted(node.v)}
            </Text>,
          ]
        }
        return [
          BREAK,
          <Text
            key={i}
            // In Huli's orange on its soft tint, as Kettu sets inline code: plain text on gray read
            // as a block of stripes in a list of names.
            style={{
              fontFamily: MONO,
              fontSize: look.body.fontSize! - 2.5,
              backgroundColor: s.accentSoft,
              color: c.accent,
            }}
          >
            {tinted(node.v)}
          </Text>,
        ]
      }
      case 'math': {
        const drawn = math?.drawn.get(node)
        if (!math || !drawn) {
          return [
            BREAK,
            <Text
              key={i}
              style={{
                fontFamily: MONO,
                fontSize: look.body.fontSize! - 2.5,
                backgroundColor: s.inlineCode,
              }}
            >
              {tinted(node.v)}
            </Text>,
          ]
        }
        const size = look.body.fontSize! * look.scale
        return [
          // iOS gives a line that starts with a view the view's height alone, so text leads it.
          OPENS.test(wordsOf(props.nodes[i - 1])) ? JOIN : BREAK,
          ...drawn.map((piece, at) => (
            <InlineFormula
              key={`${i}.${at}`}
              shape={piece.shape}
              tex={piece.tex}
              em={piece.em}
              size={size}
              line={math.line}
              color={color}
            />
          )),
          CLOSES.test(wordsOf(props.nodes[i + 1])) ? JOIN : '',
        ]
      }
      case 'note':
        return (
          <Text
            key={i}
            style={{ color: c.tint, fontWeight: '500' }}
            onPress={() => showNote(node.v, look)}
            accessibilityRole="link"
            accessibilityLabel={`脚注 ${node.v}`}
          >
            {shifted(node.v, RAISED) ?? `[${node.v}]`}
          </Text>
        )
      case 'sub':
      case 'sup': {
        const sign = shifted(inlineText(node.c), node.t === 'sup' ? RAISED : LOWERED)
        if (sign) return sign
        return (
          <Text key={i} style={{ fontSize: look.body.fontSize! * 0.78 }}>
            <Runs nodes={node.c} look={look} math={math} color={color} />
          </Text>
        )
      }
      case 'under':
        return (
          <Text key={i} style={{ textDecorationLine: 'underline' }}>
            <Runs nodes={node.c} look={look} math={math} color={color} />
          </Text>
        )
      case 'mark':
        return (
          <Text key={i} style={{ backgroundColor: s.warningSoft }}>
            <Runs nodes={node.c} look={look} math={math} color={color} />
          </Text>
        )
      case 'strong':
        return (
          <Text key={i} style={{ fontWeight: '700' }}>
            <Runs nodes={node.c} look={look} math={math} color={color} />
          </Text>
        )
      case 'em':
        return (
          <Text key={i} style={{ fontStyle: 'italic' }}>
            <Runs nodes={node.c} look={look} math={math} color={color} />
          </Text>
        )
      case 'del':
        return (
          <Text key={i} style={{ textDecorationLine: 'line-through', color: c.textSecondary }}>
            <Runs nodes={node.c} look={look} math={math} color={c.textSecondary} />
          </Text>
        )
      case 'link':
        // A bare address in a sent prompt reads as the composer's link chip.
        if (look.chips && node.c.length === 1 && node.c[0]!.t === 'text') {
          const text = node.c[0]!.v
          if (text === node.href) return <ChipRuns key={i} text={text} look={look} />
        }
        return (
          <Text
            key={i}
            style={{ color: c.tint }}
            onPress={() => follow(node.href, look)}
            accessibilityRole="link"
          >
            <Runs nodes={node.c} look={{ ...look, chips: null }} math={math} color={c.tint} />
          </Text>
        )
      case 'image':
        return (
          <Text key={i} style={{ color: c.tint }} onPress={() => follow(node.href, look)}>
            {`［图片${node.alt ? `：${node.alt}` : ''}］`}
          </Text>
        )
    }
  })
}

interface ParaProps {
  text: string
  look: Look
  style?: TextStyle
  tail?: ReactNode
  head?: ReactNode
  textRef?: Ref<ComponentRef<typeof Text>>
  /** A table's cell or a heading, which is one text whatever it holds. */
  single?: boolean
}

/** Text with its formulas standing in it. */
function Line(props: Omit<ParaProps, 'text' | 'single'> & { nodes: Inline[] }) {
  const { nodes, look, style } = props
  const fontSize = style?.fontSize ?? look.body.fontSize!
  const lineHeight = style?.lineHeight ?? look.body.lineHeight!
  const { scale, width } = look
  const math = useMemo(
    () => lineMath(nodes, { fontSize, lineHeight, scale, width }),
    [nodes, fontSize, lineHeight, scale, width],
  )
  const own = useMemo(
    () => (fontSize === look.body.fontSize ? look : { ...look, body: { ...look.body, fontSize } }),
    [look, fontSize],
  )
  return (
    <Text
      ref={props.textRef}
      style={[look.body, { color: look.color }, style, math && { lineHeight: math.lineHeight }]}
    >
      {props.head}
      <Runs nodes={nodes} look={math ? own : look} math={math} color={look.color} />
      {props.tail}
    </Text>
  )
}

/** What stands on lines of its own though it was written into a paragraph. */
type Alone = { t: 'math'; tex: string } | { t: 'picture'; source: PictureSource; alt: string }

/** The paragraph's text and what stands alone in it, in order; null when it is all text. */
function partsOf(nodes: Inline[], look: Look): (Inline[] | Alone)[] | null {
  if (!nodes.some((node) => node.t === 'math' || node.t === 'image')) return null
  const em = mathEm(look.body.fontSize!, look.scale)
  const parts: (Inline[] | Alone)[] = []
  let line: Inline[] = []
  let split = false
  const flush = () => {
    const words = trimmed(line, parts.length > 0)
    if (words.length > 0) parts.push(words)
    line = []
  }
  for (const node of nodes) {
    let alone: Alone | null = null
    if (node.t === 'math' && standsAlone(node, em, look.width)) alone = { t: 'math', tex: node.v }
    else if (node.t === 'image') {
      const source = pictureSource(node.href, look)
      if (source) alone = { t: 'picture', source, alt: node.alt }
    }
    if (!alone) line.push(node)
    else {
      split = true
      flush()
      parts.push(alone)
    }
  }
  if (!split) return null
  flush()
  return parts
}

/** A line's runs without the space around them, or the mark that ended the formula above them. */
function trimmed(nodes: Inline[], after: boolean): Inline[] {
  const out = [...nodes]
  const first = out[0]
  if (first?.t === 'text') {
    const v = after ? first.v.replace(/^\s*[,，.。;；]?\s*/, '') : first.v.trimStart()
    if (v) out[0] = { t: 'text', v }
    else out.shift()
  }
  const last = out.at(-1)
  if (last?.t === 'text') {
    const v = last.v.trimEnd()
    if (v) out[out.length - 1] = { t: 'text', v }
    else out.pop()
  }
  return out
}

/**
 * A paragraph. A formula or a picture that needs the reply's width stands on lines of its own
 * between what is written before it and after it.
 */
export function Para(props: ParaProps) {
  const { look, single, ...line } = props
  const text = look.flow ? flowed(props.text) : props.text
  const nodes = useMemo(() => inline(text), [text])
  const parts = useMemo(() => (single ? null : partsOf(nodes, look)), [single, nodes, look])
  if (!parts) return <Line {...line} look={look} nodes={nodes} />
  const last = parts.length - 1
  return (
    <View style={styles.parts}>
      {props.head && !Array.isArray(parts[0]) ? <Text style={look.body}>{props.head}</Text> : null}
      {parts.map((part, i) => {
        if (Array.isArray(part)) {
          return (
            <Line
              key={i}
              nodes={part}
              look={look}
              {...(props.style ? { style: props.style } : {})}
              {...(i === 0 ? { head: props.head } : {})}
              {...(i === last ? { tail: props.tail } : {})}
            />
          )
        }
        return part.t === 'math' ? (
          <FormulaBlock
            key={i}
            tex={part.tex}
            em={mathEm(look.body.fontSize!, look.scale)}
            color={look.color}
          />
        ) : (
          <ReplyPicture key={i} source={part.source} alt={part.alt} />
        )
      })}
      {props.tail && !Array.isArray(parts[last]) ? (
        <Text style={look.body}>{props.tail}</Text>
      ) : null}
    </View>
  )
}

/** A heading, kept while mounted for the `#anchor` links of the same text to go to. */
export function Heading(props: { text: string; look: Look; style: TextStyle; tail?: ReactNode }) {
  const ref = useRef<ComponentRef<typeof Text>>(null)
  const slug = useMemo(() => headingSlug(inlineText(inline(props.text))), [props.text])
  const { scope } = props.look
  useEffect(() => {
    const target = ref.current
    if (!slug || !target) return
    return keepHeading(scope, slug, target)
  }, [scope, slug])
  return <Para {...props} textRef={ref} single />
}

/** What a footnote says, after its mark. */
export function Note(props: { label: string; look: Look; children: ReactNode }) {
  const { c } = props.look.t
  const ref = useRef<ComponentRef<typeof View>>(null)
  const { label } = props
  const { scope } = props.look
  useEffect(() => {
    if (ref.current) return keepHeading(scope, noteSlug(label), ref.current)
  }, [scope, label])
  return (
    <View ref={ref} collapsable={false} style={styles.note}>
      <Text style={[props.look.body, { color: c.tint }]}>
        {shifted(label, RAISED) ?? `[${label}]`}
      </Text>
      <View style={styles.said}>{props.children}</View>
    </View>
  )
}

const styles = StyleSheet.create({
  parts: { gap: 10 },
  note: { flexDirection: 'row', gap: 6 },
  said: { flex: 1, minWidth: 0 },
})
