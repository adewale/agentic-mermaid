import type { ConfigDiagnostic, MermaidGraph, RenderOptions } from './types.ts'
import { compositeCssColor, legibleInk, relativeLuminance, toHex, tryParseHex, WCAG_AA_NON_TEXT_CONTRAST, WCAG_AA_TEXT_CONTRAST } from './shared/color-math.ts'
import type { DiagramColors } from './theme.ts'
import { DEFAULTS, resolvedColorValue } from './theme.ts'
import type { MermaidRuntimeConfig, MermaidThemeVariables } from './mermaid-source.ts'
import { safeCssPaint } from './shared/css-color.ts'
import { graphClassNames, takesAuthoredPaint, takesDefaultClass } from './shared/graph-classes.ts'
import { nearestName } from './shared/nearest-name.ts'

const MERMAID_THEME_COLORS: Record<string, DiagramColors> = {
  default: { bg: DEFAULTS.bg, fg: DEFAULTS.fg },
  base: { bg: DEFAULTS.bg, fg: DEFAULTS.fg },
  neutral: { bg: '#ffffff', fg: '#1f2937', line: '#9ca3af', accent: '#6b7280', muted: '#6b7280' },
  dark: {
    bg: '#18181B',
    fg: '#FAFAFA',
  },
  forest: { bg: '#f0fdf4', fg: '#14532d', line: '#4d7c0f', accent: '#15803d', muted: '#65a30d', border: '#86efac' },
}

/** Mermaid themeVariables keys read per DiagramColors channel — the single
 *  source of truth shared by resolveDiagramColors and the aesthetic-defaults
 *  composition in index.ts (user theming must beat style palettes). */
export const CHANNEL_THEME_KEYS = {
  bg: ['background', 'mainBkg'],
  fg: ['primaryTextColor', 'textColor', 'nodeTextColor'],
  line: ['lineColor', 'defaultLinkColor'],
  accent: ['arrowheadColor', 'primaryColor'],
  muted: ['secondaryTextColor', 'tertiaryTextColor'],
  surface: ['primaryColor', 'nodeBkg', 'mainBkg'],
  border: ['primaryBorderColor', 'secondaryBorderColor'],
} as const

/**
 * The internal color waist: every public color dialect is normalized to
 * DiagramColors before layout/render code sees it.
 */
export function resolveDiagramColors(
  options: RenderOptions,
  config: MermaidRuntimeConfig,
  font?: string,
  preserveUnsafeThemePaints = false,
): DiagramColors {
  const theme = resolveThemeColors(config.theme)
  const vars = config.themeVariables
  const themePaint = (...keys: string[]) => {
    const value = readThemeValue(vars, ...keys)
    return preserveUnsafeThemePaints ? value : safeCssPaint(value)
  }

  return {
    bg: options.bg ?? themePaint(...CHANNEL_THEME_KEYS.bg) ?? theme?.bg ?? DEFAULTS.bg,
    fg: options.fg ?? themePaint(...CHANNEL_THEME_KEYS.fg) ?? theme?.fg ?? DEFAULTS.fg,
    line: options.line ?? themePaint(...CHANNEL_THEME_KEYS.line) ?? theme?.line,
    accent: options.accent ?? themePaint(...CHANNEL_THEME_KEYS.accent) ?? theme?.accent,
    muted: options.muted ?? themePaint(...CHANNEL_THEME_KEYS.muted) ?? theme?.muted,
    surface: options.surface ?? themePaint(...CHANNEL_THEME_KEYS.surface) ?? theme?.surface,
    border: options.border ?? themePaint(...CHANNEL_THEME_KEYS.border) ?? theme?.border,
    shadow: options.shadow ?? theme?.shadow,
    font,
    embedFontImport: options.embedFontImport,
  }
}

/** A theme name that is not one of Mermaid's, or not a string at all (config
 * is untyped JSON), names no theme and leaves the default colors. */
export function resolveThemeColors(themeName: unknown): DiagramColors | undefined {
  if (typeof themeName !== 'string' || !themeName) return undefined
  return MERMAID_THEME_COLORS[themeName.toLowerCase()]
}

/** Mermaid's `theme: 'null'` selects no theme: the default colors, by intent. */
const MERMAID_THEME_NAMES = [...Object.keys(MERMAID_THEME_COLORS), 'null']

/** The default colors a misspelled or mistyped `theme` falls back to are
 * silent otherwise, so name the field, the value and the valid themes. */
export function mermaidThemeConfigDiagnostics(root: unknown): ConfigDiagnostic[] {
  if (!root || typeof root !== 'object' || Array.isArray(root) || !Object.hasOwn(root, 'theme')) return []
  const theme = (root as { theme?: unknown }).theme
  if (theme === null || theme === undefined) return []
  if (typeof theme === 'string' && MERMAID_THEME_NAMES.includes(theme.toLowerCase())) return []
  const suggestion = typeof theme === 'string' ? nearestName(theme, MERMAID_THEME_NAMES) : undefined
  return [{
    code: 'INEFFECTIVE_CONFIG',
    field: 'theme',
    message: `Mermaid theme ${JSON.stringify(theme)} names no theme and has no effect; the default colors apply.${suggestion ? ` Did you mean "${suggestion}"?` : ''} Valid themes: ${MERMAID_THEME_NAMES.join(', ')}.`,
  }]
}

export function readThemeValue(vars: MermaidThemeVariables | undefined, ...keys: string[]): string | undefined {
  if (!vars) return undefined

  for (const key of keys) {
    const value = vars[key]
    if (typeof value === 'string' && value.length > 0) return value
  }

  return undefined
}

/**
 * Resolve inline node styles from Mermaid classDef/class/style directives.
 * `classDef default` comes first on a node, then its own classes, then its
 * `style`. A marker that keeps its own paint resolves to none.
 * Every directive that applies to something in the graph was admitted where
 * its family read it (checkAllGraphAuthoredStyles), so the resolver reads
 * them as they are.
 */
export function resolveNodeInlineStyle(
  nodeId: string,
  graph: MermaidGraph,
): Record<string, string> | undefined {
  const node = graph.nodes.get(nodeId)
  if (node && !takesAuthoredPaint(node)) return undefined
  const defaults = node && takesDefaultClass(node) ? graph.classDefs.get('default') : undefined
  const own = resolveGroupInlineStyle(nodeId, graph)
  return defaults ? { ...defaults, ...own } : own
}

/**
 * Resolve a group's inline style: its own classes, then its `style`. It takes
 * `default` only when it is given that class, even when its id also names a
 * node (`sg[Box] --> A` with `subgraph sg`), which the group replaces.
 */
export function resolveGroupInlineStyle(id: string, graph: MermaidGraph): Record<string, string> | undefined {
  const classStyle = resolveClassInlineStyle(id, graph), style = graph.nodeStyles.get(id)
  return style ? { ...classStyle, ...style } : classStyle
}

/**
 * Resolve the classDef paint of the classes assigned to `id`, without its
 * `style` paint: what Mermaid draws on a State composite's body.
 */
export function resolveClassInlineStyle(id: string, graph: MermaidGraph): Record<string, string> | undefined {
  const names = graph.classAssignments.get(id)
  if (!names) return undefined
  let result: Record<string, string> | undefined
  for (const className of graphClassNames(names)) {
    const classDef = graph.classDefs.get(className)
    if (classDef) result = { ...result, ...classDef }
  }
  return result
}

/**
 * Resolve inline edge styles from an authored edge-ID class and linkStyle
 * directives. Link styles retain their existing default/index precedence.
 */
export function resolveEdgeInlineStyle(
  edgeIndex: number,
  graph: MermaidGraph,
): Record<string, string> | undefined {
  const edgeId = graph.edges[edgeIndex]?.id
  let result = edgeId ? resolveClassInlineStyle(edgeId, graph) : undefined

  const defaultStyle = graph.linkStyles.get('default')
  if (defaultStyle) result = result ? { ...result, ...defaultStyle } : { ...defaultStyle }

  const indexStyle = graph.linkStyles.get(edgeIndex)
  if (indexStyle) result = result ? { ...result, ...indexStyle } : { ...indexStyle }

  return result
}

/** Ink for text drawn on an opaque fill: whichever of black and white has the
 * higher WCAG contrast. The better of the two is at least 4.58:1 against any
 * opaque color, so text on a data mark always clears WCAG AA; a brightness
 * threshold picks the weaker ink for mid-tone fills. */
export function contrastTextColor(fill: string): string | undefined {
  if (/^\s*transparent\s*$/i.test(fill)) return undefined
  const luminance = relativeLuminance(fill)
  if (luminance === null) return undefined
  return (luminance + 0.05) / 0.05 >= 1.05 / (luminance + 0.05) ? '#000000' : '#FFFFFF'
}

export function resolveInlineNodeTextColor(
  inlineStyle: Record<string, string> | undefined,
  fallback: string = 'var(--_text)',
): string {
  if (inlineStyle?.color) return inlineStyle.color
  if (inlineStyle?.fill) return contrastTextColor(inlineStyle.fill) ?? fallback
  return fallback
}

/** The theme's own text tones: the only paints toneOnFill moves. */
const THEME_TEXT_TONES: ReadonlySet<string> = new Set(['var(--_text)', 'var(--_text-sec)', 'var(--_text-muted)', 'var(--_text-faint)'])

/**
 * A theme tone inked for a fill the author did not choose: a node's own fill,
 * or a tint of it. The tones are repaired against the page, and a custom
 * `surface` can put the node fill far from it (black nodes on a white page),
 * so the tone is kept where it reads on the fill at WCAG AA and moved toward
 * black or white just far enough where it does not. The faint tone is
 * decoration (separators), held to the 3:1 of non-text contrast as the theme
 * holds it. Any other paint is returned as it is, and so is a tone or fill
 * that is not concrete: its color is only known at runtime. Callers pass a
 * Style's own text color around this, not through it: the Style chose it for
 * its own fill, and verify reports it when it fails.
 */
export function toneOnFill(tone: string, fill: string, colors: DiagramColors): string {
  if (!THEME_TEXT_TONES.has(tone)) return tone
  // A frozen plain palette cannot change, so each tone on each fill is inked once.
  const prototype = Object.getPrototypeOf(colors)
  if (!Object.isFrozen(colors) || (prototype !== Object.prototype && prototype !== null)) return inkedToneOnFill(tone, fill, colors)
  let inked = INKED_TONES.get(colors)
  if (!inked) INKED_TONES.set(colors, inked = new Map())
  const key = `${tone}\n${fill}`
  let ink = inked.get(key)
  if (ink === undefined) {
    ink = inkedToneOnFill(tone, fill, colors)
    if (inked.size < INKED_TONES_PER_PALETTE) inked.set(key, ink)
  }
  return ink
}

const INKED_TONES = new WeakMap<DiagramColors, Map<string, string>>()
const INKED_TONES_PER_PALETTE = 256

function inkedToneOnFill(tone: string, fill: string, colors: DiagramColors): string {
  const resolvedTone = resolvedColorValue(tone, colors)
  const resolvedFill = resolvedColorValue(fill, colors)
  const composite = resolvedTone && resolvedFill ? compositeCssColor(resolvedFill, resolvedColorValue('var(--bg)', colors) ?? '#ffffff') : null
  if (!composite) return tone
  const minimum = tone === 'var(--_text-faint)' ? WCAG_AA_NON_TEXT_CONTRAST : WCAG_AA_TEXT_CONTRAST
  const ink = legibleInk(resolvedTone!, toHex(...composite), minimum)
  return ink === resolvedTone ? tone : ink
}

/**
 * Ink for text a family draws on a node. The author's `color` wins. On an
 * author-styled shape (`style X fill:…`) each tone the family would use (name,
 * secondary, muted) is kept where it reads on the author's fill at WCAG AA and
 * moved toward black or white just far enough where it does not. On an
 * unstyled one the theme tones are inked for `nodeFill`, the Style's or the
 * theme's node fill (toneOnFill); it is omitted when the Style sets the text
 * color, which then owns the text on its own fills. Either way a dark fill the
 * author chose never swallows theme-colored text.
 */
export function inkOnNodeFill(
  inlineStyle: Record<string, string> | undefined,
  colors: DiagramColors,
  nodeFill?: string,
): (tone: string) => string {
  const color = inlineStyle?.color
  if (color) return () => color
  if (!inlineStyle?.fill) return nodeFill === undefined ? tone => tone : tone => toneOnFill(tone, nodeFill, colors)
  const composite = compositeCssColor(inlineStyle.fill, resolvedColorValue('var(--bg)', colors) ?? '#ffffff')
  if (!composite) return tone => tone
  const fill = toHex(...composite)
  return tone => {
    const resolved = resolvedColorValue(tone, colors)
    return resolved ? legibleInk(resolved, fill) : contrastTextColor(fill) ?? tone
  }
}

/** Reuse resolved ink within one lowering request. Theme resolution is costly;
 * repeated categorical/card fills need not recompute it for every mark. The
 * two policies remain distinct: authored fills adapt any resolvable ink,
 * while ordinary fills adapt only the theme's own text tones. */
export function createFillInkResolver(colors: DiagramColors): (tone: string, fill: string, authoredFill?: boolean) => string {
  const themed = new Map<string, Map<string, string>>(), authored = new Map<string, Map<string, string>>()
  return (tone, fill, authoredFill = false) => {
    const cache = authoredFill ? authored : themed
    let inks = cache.get(fill)
    const retained = inks?.get(tone)
    if (retained !== undefined) return retained
    const ink = authoredFill ? inkOnNodeFill({ fill }, colors, fill)(tone) : toneOnFill(tone, fill, colors)
    if (!inks) cache.set(fill, inks = new Map())
    inks.set(tone, ink)
    return ink
  }
}
