// MathJax's drawing of a formula as the few shapes the phone draws: one path for each run of one
// color, and the characters MathJax's fonts lack, such as Chinese ones, as text. A formula is then
// two native views rather than one for each of its glyphs, so a reply full of them still scrolls.

/** MathJax's own tree of an SVG, as far as it is read here. */
export interface SvgNode {
  kind: string
  attributes?: Record<string, unknown>
  children?: readonly SvgNode[]
  /** The words of a text node. */
  value?: string
}

export interface TexLayer {
  d: string
  /** A color the formula sets; null for the text's own. */
  color: string | null
  /** For lines, such as a box's: how wide they are drawn. The path is filled when it is null. */
  stroke: number | null
}

export interface TexText {
  text: string
  x: number
  y: number
  size: number
  color: string | null
}

/** In thousandths of an em, from the start of the baseline, with y down. */
export interface TexShape {
  /** How far it reaches along the baseline, above it and below it. */
  width: number
  height: number
  depth: number
  layers: TexLayer[]
  texts: TexText[]
}

/** An affine map: x' = a x + c y + e, y' = b x + d y + f. */
type Matrix = readonly [a: number, b: number, c: number, d: number, e: number, f: number]

const times = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
]

const NUMBERS = /-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi
const numbersOf = (text: string): number[] => (text.match(NUMBERS) ?? []).map(Number)

function transformOf(value: string): Matrix {
  let m: Matrix = [1, 0, 0, 1, 0, 0]
  for (const [, name, args] of value.matchAll(/(\w+)\(([^)]*)\)/g)) {
    const [p = 0, q, r = 0, s = 0, t = 0, u = 0] = numbersOf(args!)
    if (name === 'translate') m = times(m, [1, 0, 0, 1, p, q ?? 0])
    else if (name === 'scale') m = times(m, [p, 0, 0, q ?? p, 0, 0])
    else if (name === 'matrix') m = times(m, [p, q ?? 0, r, s, t, u])
    else if (name === 'rotate') {
      const angle = (p * Math.PI) / 180
      const turn: Matrix = [
        Math.cos(angle),
        Math.sin(angle),
        -Math.sin(angle),
        Math.cos(angle),
        0,
        0,
      ]
      m = times(m, times([1, 0, 0, 1, q ?? 0, r], times(turn, [1, 0, 0, 1, -(q ?? 0), -r])))
    }
  }
  return m
}

type Command = readonly [name: string, ...at: number[]]

const TAKES: Readonly<Record<string, number>> = { M: 2, L: 2, H: 1, V: 1, Q: 4, T: 2, C: 6, S: 4 }

/** A path's commands with every point written out, as the fonts write theirs: all absolute. */
function commandsOf(d: string): Command[] {
  const out: Command[] = []
  let x = 0
  let y = 0
  for (const [, name, args] of d.matchAll(/([A-Z])([^A-Za-z]*)/g)) {
    if (name === 'Z') {
      out.push(['Z'])
      continue
    }
    const takes = TAKES[name!]
    if (!takes) continue
    const values = numbersOf(args!)
    for (let i = 0; i + takes <= values.length; i += takes) {
      const at = values.slice(i, i + takes)
      if (name === 'H') at.push(y)
      else if (name === 'V') at.unshift(x)
      ;[x, y] = [at.at(-2)!, at.at(-1)!]
      out.push([name === 'H' || name === 'V' ? 'L' : name!, ...at])
    }
  }
  return out
}

const round = (value: number): string => String(Math.round(value))

function written(commands: readonly Command[], m: Matrix): string {
  return commands
    .map(([name, ...at]) => {
      let out = name
      for (let i = 0; i < at.length; i += 2) {
        const [x, y] = [at[i]!, at[i + 1]!]
        const px = round(m[0] * x + m[2] * y + m[4])
        const py = round(m[1] * x + m[3] * y + m[5])
        out += `${i > 0 ? ' ' : ''}${px} ${py}`
      }
      return out
    })
    .join('')
}

interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

/** Drawn the way round the fonts draw theirs: where two shapes of one path overlap, the other way
 *  round would cut a gap in both. */
const box = (left: number, top: number, right: number, bottom: number): Command[] => [
  ['M', left, top],
  ['L', left, bottom],
  ['L', right, bottom],
  ['L', right, top],
  ['Z'],
]

/**
 * The part of a glyph inside `clip`. Only the middle of a tall bracket or a long brace is clipped,
 * a glyph that is a plain bar stretched past its ends, so its box says it all.
 */
function clipped(commands: readonly Command[], own: Matrix, clip: Box): Command[] {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const [, ...at] of commands) {
    for (let i = 0; i < at.length; i += 2) {
      const x = own[0] * at[i]! + own[2] * at[i + 1]! + own[4]
      const y = own[1] * at[i]! + own[3] * at[i + 1]! + own[5]
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
    }
  }
  left = Math.max(left, clip.left)
  right = Math.min(right, clip.right)
  top = Math.max(top, clip.top)
  bottom = Math.min(bottom, clip.bottom)
  return right > left && bottom > top ? box(left, top, right, bottom) : []
}

interface Pen {
  fill: string | null
  stroke: string | null
  /** Where the parts of a clipped glyph are cut, in the coordinates `clipFrom` stands for. */
  clip: Box | null
  clipFrom: Matrix
}

/** Full-width characters, each just an em wide, so a run of them needs one view. */
const FULL_WIDTH = /^[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uff60]+$/

/** The drawing's shapes; null for a tree that holds no drawing. */
export function texShape(root: SvgNode): TexShape | null {
  const svg = root.kind === 'svg' ? root : root.children?.find((child) => child.kind === 'svg')
  if (!svg) return null
  const view = numbersOf(String(svg.attributes?.viewBox ?? ''))
  if (view.length !== 4 || view.some((value) => !Number.isFinite(value))) return null
  const [left, top, width, height] = view as [number, number, number, number]
  const shape: TexShape = {
    width,
    height: Math.max(0, -top),
    depth: Math.max(0, top + height),
    layers: [],
    texts: [],
  }

  const draw = (d: string, color: string | null, stroke: number | null) => {
    if (!d) return
    const last = shape.layers.at(-1)
    if (last && last.color === color && last.stroke === stroke) last.d += d
    else shape.layers.push({ d, color, stroke })
  }
  const colorOf = (value: unknown, from: string | null): string | null =>
    typeof value !== 'string' ? from : value === 'currentColor' ? null : value

  const visit = (node: SvgNode, outer: Matrix, pen: Pen) => {
    const at = node.attributes ?? {}
    const number = (name: string) => Number.parseFloat(String(at[name] ?? 0)) || 0
    const m = at.transform ? times(outer, transformOf(String(at.transform))) : outer
    const here: Pen = {
      ...pen,
      fill: colorOf(at.fill, pen.fill),
      stroke: colorOf(at.stroke, pen.stroke),
    }
    const lines = (commands: Command[]) => {
      const outlined = at.fill === 'none' || node.kind === 'line'
      const size = Math.hypot(m[0], m[1])
      const width = Math.round((number('stroke-width') || 60) * size)
      draw(written(commands, m), outlined ? here.stroke : here.fill, outlined ? width : null)
    }
    switch (node.kind) {
      case 'path': {
        const commands = commandsOf(String(at.d ?? ''))
        if (!here.clip) {
          if (at.fill === 'none') return lines(commands)
          draw(written(commands, m), here.fill, null)
          return
        }
        const own = at.transform ? transformOf(String(at.transform)) : IDENTITY
        draw(written(clipped(commands, own, here.clip), here.clipFrom), here.fill, null)
        return
      }
      case 'rect': {
        const [x, y] = [number('x'), number('y')]
        return lines(box(x, y, x + number('width'), y + number('height')))
      }
      case 'line':
        return lines([
          ['M', number('x1'), number('y1')],
          ['L', number('x2'), number('y2')],
        ])
      case 'polygon': {
        const points = numbersOf(String(at.points ?? ''))
        const commands: Command[] = []
        for (let i = 0; i + 1 < points.length; i += 2) {
          commands.push([i === 0 ? 'M' : 'L', points[i]!, points[i + 1]!])
        }
        return lines([...commands, ['Z']])
      }
      case 'ellipse': {
        const [cx, cy, rx, ry] = [number('cx'), number('cy'), number('rx'), number('ry')]
        const [kx, ky] = [rx * 0.5523, ry * 0.5523]
        return lines([
          ['M', cx - rx, cy],
          ['C', cx - rx, cy - ky, cx - kx, cy - ry, cx, cy - ry],
          ['C', cx + kx, cy - ry, cx + rx, cy - ky, cx + rx, cy],
          ['C', cx + rx, cy + ky, cx + kx, cy + ry, cx, cy + ry],
          ['C', cx - kx, cy + ry, cx - rx, cy + ky, cx - rx, cy],
          ['Z'],
        ])
      }
      case 'text': {
        const words = (node.children ?? []).map((child) => child.value ?? '').join('')
        if (!words) return
        const text: TexText = {
          text: words,
          x: Math.round(m[4]),
          y: Math.round(m[5]),
          size: Math.round((number('font-size') || 1000) * Math.hypot(m[0], m[1])),
          color: here.fill,
        }
        const last = shape.texts.at(-1)
        if (
          last &&
          last.y === text.y &&
          last.size === text.size &&
          last.color === text.color &&
          FULL_WIDTH.test(last.text + text.text) &&
          Math.abs(last.x + last.text.length * last.size - text.x) <= 2 * last.text.length
        ) {
          last.text += text.text
        } else shape.texts.push(text)
        return
      }
      case 'svg': {
        // The middle of a stretched glyph, in a window of its own.
        const [x = 0, y = 0, w = 0, h = 0] = numbersOf(String(at.viewBox ?? ''))
        const inside = times(m, [1, 0, 0, 1, number('x') - x, number('y') - y])
        const clip = { left: x, top: y, right: x + w, bottom: y + h }
        node.children?.forEach((child) => visit(child, inside, { ...here, clip, clipFrom: inside }))
        return
      }
      default:
        node.children?.forEach((child) => visit(child, m, here))
    }
  }
  const start: Matrix = [1, 0, 0, 1, -left, 0]
  const pen: Pen = { fill: null, stroke: null, clip: null, clipFrom: IDENTITY }
  svg.children?.forEach((child) => visit(child, start, pen))
  return shape
}

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0]

const RELATIONS =
  /^\\(?:leq?|geq?|neq?|approx|equiv|sim(?:eq)?|cong|propto|to|(?:long)?(?:right|left)arrow|(?:Long)?(?:Right|Left)arrow|Leftrightarrow|implies|iff|mapsto|in|notin|subset(?:eq)?|supset(?:eq)?|coloneqq|ll|gg)(?![A-Za-z])/
const OPERATORS = /^\\(?:pm|mp|cup|cap|wedge|vee|oplus)(?![A-Za-z])/
/** A piece shorter than this is not worth a line of its own. */
const PIECE = 10

/**
 * A formula's TeX cut after its relations and its sums' signs, where TeX would break a line, so a
 * long one written into a sentence wraps with it. One that cannot be cut safely stays whole.
 */
export function texPieces(tex: string): string[] {
  if (
    tex.length < PIECE * 2 ||
    /\\(?:begin|over|atop|choose|displaystyle|textstyle|color)\b/.test(tex)
  )
    return [tex]
  const pieces: string[] = []
  let depth = 0
  let from = 0
  // A sign after another, or at the start, is a sign of its own and nothing breaks after it.
  let operand = false
  for (let i = 0; i < tex.length; i++) {
    const rest = tex.slice(i, i + 24)
    const ch = tex[i]!
    if (/^\\(?:left|bigl?|Bigl?|biggl?|Biggl?)(?![A-Za-z])/.test(rest))
      depth += ch === '\\' && rest.startsWith('\\left') ? 1 : 0
    else if (/^\\right(?![A-Za-z])/.test(rest)) depth--
    const relation = RELATIONS.exec(rest)?.[0] ?? (/^[=<>]/.test(ch) ? ch : null)
    const operator = OPERATORS.exec(rest)?.[0] ?? (/^[+-]/.test(ch) ? ch : null)
    const sign = relation ?? operator
    if (sign && depth === 0 && operand) {
      const end = i + sign.length
      if (end - from >= PIECE && tex.length - end >= 3 && !/^\s*[_^]/.test(tex.slice(end))) {
        // An empty group after the sign keeps the space it stands in.
        pieces.push(`${tex.slice(from, end)}{}`)
        from = end
      }
      operand = false
      i = end - 1
      continue
    }
    if (ch === '{' || ch === '(' || ch === '[') depth++
    else if (ch === '}' || ch === ')' || ch === ']') depth--
    else if (ch === '\\') {
      const command = /^\\(?:[A-Za-z]+|.)/.exec(tex.slice(i))![0]
      i += command.length - 1
    }
    if (depth < 0) return [tex]
    if (!/\s/.test(ch)) operand = true
  }
  if (depth !== 0) return [tex]
  pieces.push(tex.slice(from))
  return pieces
}
