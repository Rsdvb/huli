import { fenceBareMathIncremental, type BareMathState } from '@shared/markdown-bare-tex'
import { maskTableMathPipesIncremental, type TableMathState } from '@shared/markdown-table-math'
import { fenceInlineSvg } from './inline-svg'
import { fenceBracketMath } from './maths'

export interface PreprocessStageState {
  input: string
  live: boolean
  output: string
  active: boolean
}

/**
 * Combined preprocessing state for `fenceInlineSvg`, `fenceBracketMath`,
 * `fenceBareMath`, and `maskTableMathPipes`.
 */
export interface PreprocessedMarkdown {
  markdown: string
  live: boolean
  output: string
  svg: PreprocessStageState
  math: PreprocessStageState
  bareMath: BareMathState
  tableMath: TableMathState
}

/**
 * Runs inline SVG fencing, bracket math fencing, conservative bare-TeX block fencing, and GFM
 * table math-pipe masking while `markdown` grows during streaming.
 */
export function preprocessMarkdown(
  markdown: string,
  live: boolean,
  previous?: PreprocessedMarkdown,
  trustedAppend = false,
  validateBareTex?: (tex: string) => boolean,
): PreprocessedMarkdown {
  if (
    previous &&
    previous.markdown === markdown &&
    previous.live === live &&
    previous.bareMath.validate === validateBareTex
  ) {
    return previous
  }
  const svgOut = fenceInlineSvg(markdown, live)
  const svg: PreprocessStageState = {
    input: markdown,
    live,
    output: svgOut,
    active: svgOut !== markdown,
  }
  const svgAppended = trustedAppend && !svg.active && !previous?.svg.active
  const mathOut = fenceBracketMath(svg.output, live)
  const math: PreprocessStageState = {
    input: svg.output,
    live,
    output: mathOut,
    active: mathOut !== svg.output,
  }
  const mathAppended = svgAppended && !math.active && !previous?.math.active
  const bareMath = fenceBareMathIncremental(
    math.output,
    live,
    previous?.bareMath,
    mathAppended,
    validateBareTex,
  )
  const bareAppended = mathAppended && !bareMath.active && !previous?.bareMath.active
  const tableMath = maskTableMathPipesIncremental(
    bareMath.output,
    live,
    previous?.tableMath,
    bareAppended,
  )
  return { markdown, live, output: tableMath.output, svg, math, bareMath, tableMath }
}
