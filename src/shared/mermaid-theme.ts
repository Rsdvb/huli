// Huli: how a Mermaid diagram looks, on the desktop and on the phone: soft blue nodes on quiet
// neutral surfaces, from a few colors of the theme.

export type MermaidThemeVariableValue = string | boolean
export type MermaidThemeVariables = Record<string, MermaidThemeVariableValue>

/** The theme's colors, as hex or `rgba()`: Mermaid derives shades from them and takes no others. */
export interface MermaidTokens {
  darkMode: boolean
  text: string
  nodeBg: string
  nodeBorder: string
  primaryBg: string
  primaryBorder: string
  primaryInk: string
  clusterBg: string
  edge: string
  labelBg: string
  fontFamily: string
  fontSize: string
}

export const MERMAID_THEME_CSS =
  '.node rect, .node polygon { rx: 10px; ry: 10px; } .cluster rect { rx: 14px; ry: 14px; stroke: none; } .grid .tick line, .grid path { stroke-opacity: 0.28; }'

export const MERMAID_FLOWCHART = { htmlLabels: false, padding: 14 }

/** The variables of Mermaid's `base` theme, for every kind of diagram. */
export function mermaidThemeVariables(tokens: MermaidTokens): MermaidThemeVariables {
  const { text, nodeBg, nodeBorder, primaryBg, primaryBorder, primaryInk } = tokens
  const { clusterBg, edge, labelBg } = tokens
  return {
    darkMode: tokens.darkMode,
    background: labelBg,
    mainBkg: primaryBg,
    primaryColor: primaryBg,
    secondaryColor: nodeBg,
    tertiaryColor: clusterBg,
    primaryBorderColor: primaryBorder,
    secondaryBorderColor: nodeBorder,
    tertiaryBorderColor: nodeBorder,
    nodeBorder: primaryBorder,
    clusterBkg: clusterBg,
    clusterBorder: clusterBg,
    primaryTextColor: primaryInk,
    secondaryTextColor: text,
    tertiaryTextColor: text,
    textColor: text,
    titleColor: text,
    labelColor: text,
    labelBackground: labelBg,
    edgeLabelBackground: labelBg,
    lineColor: edge,
    arrowheadColor: edge,
    noteBkgColor: nodeBg,
    noteTextColor: text,
    noteBorderColor: nodeBorder,
    activationBorderColor: nodeBorder,
    sequenceNumberColor: labelBg,
    altSectionBkgColor: labelBg,
    excludeBkgColor: clusterBg,
    gridColor: nodeBorder,
    doneTaskBkgColor: nodeBg,
    doneTaskBorderColor: nodeBorder,
    taskTextClickableColor: primaryInk,
    rowOdd: nodeBg,
    rowEven: clusterBg,
    attributeBackgroundColorOdd: nodeBg,
    attributeBackgroundColorEven: clusterBg,
    pieStrokeColor: labelBg || nodeBorder,
    pieOuterStrokeColor: nodeBorder,
    branchLabelColor: text,
    emUiFill: nodeBg,
    emUiStroke: nodeBorder,
    emSwimlaneBackgroundOdd: clusterBg,
    emSwimlaneBackgroundStroke: nodeBorder,
    fontFamily: tokens.fontFamily,
    fontSize: tokens.fontSize,
  }
}
