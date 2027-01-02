import { WeightedLru } from './experimental/weighted-lru.ts'
import { formatSvgNumber, formatSvgNumericAttribute } from './shared/svg-number.ts'
import { estimatedResidency } from './experimental/cache-residency.ts'
// ============================================================================
// Theme system — CSS custom property-based theming for mermaid SVG diagrams.
//
// Architecture:
//   - Two required variables: --bg (background) and --fg (foreground)
//   - Five optional enrichment variables: --line, --accent, --muted, --surface, --border
//   - Unset optionals fall back to color-mix() derivations from bg + fg
//   - All derived values computed in a <style> block inside the SVG
//
// This means the SVG is a function of its CSS variables. The caller provides
// colors, and the SVG adapts. No light/dark mode detection needed.
// ============================================================================

// ============================================================================
// Types
// ============================================================================

import { decodeXML } from 'entities'
import { escapeAttr, escapeXml } from './multiline-utils.ts'
import { splitCss } from './scene/resolved-css.ts'
import { decodedSvgAttributeValue, scanSvgStartTags, projectSvgCss, transformSvgAttributes, transformSvgCssValues, type SvgCssProjection } from './svg-structure.ts'

/**
 * Diagram color configuration.
 *
 * Required: bg + fg give you a clean mono diagram.
 * Optional: line, accent, muted, surface, border bring in richer color
 * from Shiki themes or custom palettes. Each falls back to a color-mix()
 * derivation from bg + fg if not set.
 */
import { parseHex, toHex, mixHex, isHexColor, luma255, contrastRatio, ensureContrast, tryParseCssColor, WCAG_AA_NON_TEXT_CONTRAST, WCAG_AA_TEXT_CONTRAST } from './shared/color-math.ts'
import { requireSafeCssFontFamily } from './shared/css-font.ts'
import { requireSafeCssPaint, safeCssPaint } from './shared/css-color.ts'
import { xmlCarriableText } from './shared/text-controls.ts'

export interface DiagramColors {
  /** Background color → CSS variable --bg */
  bg: string
  /** Foreground / primary text color → CSS variable --fg */
  fg: string

  // -- Optional enrichment (each falls back to color-mix from bg+fg) --

  /** Edge/connector color → CSS variable --line */
  line?: string
  /** Arrow heads, highlights, special nodes → CSS variable --accent */
  accent?: string
  /** Secondary text, edge labels → CSS variable --muted */
  muted?: string
  /** Node/box fill tint → CSS variable --surface */
  surface?: string
  /** Base node/group stroke color → --border; automatic outlines repair contrast. */
  border?: string

  // -- Optional visual effects --

  /** Optional explicit drop shadows on node shapes. Default: false */
  shadow?: boolean

  // -- Font (threaded for the --font CSS variable on the SVG root) --

  /**
   * Font family for all text. Emitted on the SVG root as `--font`, so the family
   * stays overridable post-render via inline style. Default: 'Inter'.
   *
   * Accepts a plain family name ('Inter'), a CSS variable reference
   * ('var(--brand-font)'), or a multi-family stack ('Inter, system-ui').
   * Only plain names get a Google Fonts `@import`; var() references and
   * stacks are emitted as-is (unquoted) and never fetched.
   */
  font?: string

  /**
   * Whether to embed the Google Fonts `@import` line in the SVG `<style>` block.
   * Default: `false`. Set `true` explicitly when a fetching font import is
   * appropriate for the target document.
   *
   * PNG paths keep this disabled to render offline.
   * The CSS variable `--font` is always emitted on the SVG root regardless,
   * so the family stays overridable post-render even when the @import is gone.
   */
  embedFontImport?: boolean
}

// ============================================================================
// Defaults
// ============================================================================

/** Default bg/fg when no colors are provided (zinc light) */
export const DEFAULTS: Readonly<{ bg: string; fg: string }> = {
  bg: '#FFFFFF',
  fg: '#27272A',
} as const

// ============================================================================
// color-mix() weights for derived CSS variables
//
// When an optional enrichment variable is NOT set, we compute the derived
// value by mixing --fg into --bg at these percentages. This produces a
// coherent mono hierarchy on any bg/fg combination.
// ============================================================================

export const MIX = {
  /** Primary text: near-full fg */
  text:         100, // just use --fg directly
  /** Secondary text (group headers): fg mixed at 78% — WCAG AA on text */
  textSec:      78,
  /** Muted text (edge labels, member types): fg mixed at 66% so diagram
   *  text clears WCAG AA (4.5:1) on the default themes; ≥3:1 on low-contrast
   *  palettes whose base fg/bg cannot mathematically support an AA muted tier. */
  textMuted:    66,
  /** Faint text (visibility markers, separators): fg mixed at 54% — ≥3:1 */
  textFaint:    54,
  /** Edge/connector lines: fg mixed at 50% for clear visibility */
  line:         50,
  /** Arrow head fill: fg mixed at 85% for clear visibility */
  arrow:        85,
  /** Node fill tint: fg mixed at 3% */
  nodeFill:     3,
  /** Node/group stroke: fg mixed at 20% */
  nodeStroke:   20,
  /** Group header band tint: fg mixed at 5% */
  groupHeader:  5,
  /** Inner divider strokes: fg mixed at 12% */
  innerStroke:  12,
  /** Key badge background opacity (ER diagrams) */
  keyBadge:     10,
} as const

// ============================================================================
// Shiki theme extraction
//
// Extracts DiagramColors from a Shiki ThemeRegistrationResolved object.
// This provides out-of-the-box compatibility with any VS Code / TextMate theme.
// ============================================================================

/**
 * Minimal subset of Shiki's ThemeRegistrationResolved that we need.
 * We don't import from shiki to avoid a hard dependency.
 */
interface ShikiThemeLike {
  type?: string
  colors?: Record<string, string>
  tokenColors?: Array<{
    scope?: string | string[]
    settings?: { foreground?: string }
  }>
}

/**
 * Extract diagram colors from a Shiki theme object.
 * Works with any VS Code / TextMate theme loaded by Shiki.
 *
 * Maps editor UI colors to diagram roles:
 *   editor.background         → bg
 *   editor.foreground         → fg
 *   editorLineNumber.fg       → line (optional)
 *   focusBorder / keyword     → accent (optional)
 *   comment token             → muted (optional)
 *   editor.selectionBackground→ surface (optional)
 *   editorWidget.border       → border (optional)
 *
 * @example
 * ```ts
 * import { getSingletonHighlighter } from 'shiki'
 * import { fromShikiTheme } from 'agentic-mermaid'
 *
 * const hl = await getSingletonHighlighter({ themes: ['tokyo-night'] })
 * const colors = fromShikiTheme(hl.getTheme('tokyo-night'))
 * const svg = renderMermaidSVG(code, colors)
 * ```
 */
export function fromShikiTheme(theme: ShikiThemeLike): DiagramColors {
  const c = theme.colors ?? {}
  const dark = theme.type === 'dark'

  // Helper: find a token color by scope name
  const tokenColor = (scope: string): string | undefined =>
    theme.tokenColors?.find(t =>
      Array.isArray(t.scope) ? t.scope.includes(scope) : t.scope === scope
    )?.settings?.foreground

  return {
    bg: c['editor.background'] ?? (dark ? '#1e1e1e' : '#ffffff'),
    fg: c['editor.foreground'] ?? (dark ? '#d4d4d4' : '#333333'),
    line:    c['editorLineNumber.foreground'] ?? undefined,
    accent:  c['focusBorder'] ?? tokenColor('keyword') ?? undefined,
    muted:   tokenColor('comment') ?? c['editorLineNumber.foreground'] ?? undefined,
    surface: c['editor.selectionBackground'] ?? undefined,
    border:  c['editorWidget.border'] ?? undefined,
  }
}

// ============================================================================
// SVG style block — the CSS variable derivation system
//
// Generates the <style> content that maps user-facing variables (--bg, --fg,
// --line, etc.) to internal derived variables (--_text, --_line, etc.) using
// color-mix() fallbacks.
// ============================================================================

/**
 * SVG <filter> definition for subtle drop shadows on node shapes.
 * Returns the filter element to include inside <defs>, or empty string
 * when shadows are not enabled.
 *
 * The shadow uses a fixed dark color at very low opacity so it works
 * on any light background. Dark themes should use a lighter base.
 */
export function buildShadowDefs(colors: DiagramColors): string {
  if (!colors.shadow) return ''

  // Detect dark theme by checking if bg luminance is low.
  // Use a lighter shadow base for dark backgrounds so it's visible.
  const isDark = isColorDark(colors.bg)
  const floodColor = isDark ? '#ffffff' : '#000000'
  const floodOpacity = isDark ? '0.12' : '0.08'

  return (
    `  <filter id="bm-shadow" x="-12%" y="-10%" width="128%" height="136%">` +
    `\n    <feDropShadow dx="0" dy="1.5" stdDeviation="2.5" flood-color="${floodColor}" flood-opacity="${floodOpacity}" />` +
    `\n  </filter>`
  )
}

/**
 * Rough luminance check for hex colors.
 * Returns true if the color appears dark (luminance < 0.4).
 */
function isColorDark(color: string): boolean {
  const hex = color.replace('#', '')
  if (hex.length < 6) return false
  const [r, g, b] = parseHex(color)
  return luma255(r, g, b) / 255 < 0.4
}

/**
 * Build the CSS variable derivation rules for the SVG <style> block.
 *
 * When an optional variable (--line, --accent, etc.) is set on the SVG or
 * a parent element, it's used directly. When unset, the fallback computes
 * a blended value from --fg and --bg using color-mix().
 */
/**
 * True when `font` is a single plain family name (e.g. 'Inter', 'IBM Plex
 * Sans') — the only shape that can be turned into a Google Fonts @import URL
 * and safely single-quoted in CSS. var() references, multi-family stacks,
 * and already-quoted names don't qualify: URL-encoding those produces a
 * nonsense @import (e.g. family=var(--brand-font)) and quoting them produces
 * an invalid family literal (issue: CSS-variable fonts).
 */
function isPlainFontFamily(font: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9 _-]*$/.test(font)
}

/** Family substituted when a raster target cannot resolve a var() font. */
const RASTER_FONT_FALLBACK = "'Inter'"

/**
 * Resolve one `var(--font, <fallback>)` fallback to a family list usable by
 * a static rasterizer. Plain literals ('Inter', Inter, system-ui) pass
 * through unchanged; a var() reference (e.g. `var(--brand-font)`) points at
 * a host-page custom property that doesn't exist under resvg, so it resolves
 * to its own concrete fallback when present, else the default family.
 */
function resolveRasterFontFamily(fallback: string): string {
  const inner = fallback.includes('var(') ? /^var\(\s*--[\w-]+\s*,\s*([^()]+)\)$/.exec(fallback)?.[1]?.trim() || RASTER_FONT_FALLBACK : fallback
  return splitCss(inner, ',').join(',')
}

/**
 * Inline the `--font` CSS variable for static rasterizers. The renderer emits
 * `font-family: var(--font, <fallback>)` (see the declaration in
 * buildStyleBlock) so browsers can live-swap the family — but resvg/librsvg
 * have no CSS custom-property support, so the declaration never matches and
 * every face silently falls back. The fallback carries the resolved family
 * (or a var() reference, resolved via resolveRasterFontFamily); substituting
 * it is raster-only and leaves SVG output byte-identical. Both PNG paths
 * (napi and wasm) share this one workaround.
 */
/** The family stack of `.mono` text (ER attributes). */
const MONO_FONT_STACK = "'JetBrains Mono', 'SF Mono', 'Fira Code', ui-monospace, monospace"
/** The rasterizer has none of MONO_FONT_STACK's named faces and does not map
 * the generic `monospace` for styled text, so it would fit a proportional face
 * to each text's textLength and stretch it. Raster copies name the bundled
 * monospace face before the generics. */
const RASTER_MONO_FONT_STACK = "'JetBrains Mono','SF Mono','Fira Code','Share Tech Mono',ui-monospace,monospace"

export function inlineFontVarForRaster(svg: string): string {
  const inlined = transformSvgCssValues(svg.replace(`.mono { font-family: ${MONO_FONT_STACK}; }`, `.mono { font-family: ${RASTER_MONO_FONT_STACK}; }`), inlineFontVarInCss)
  // Pinned resvg treats a space before a quoted fallback as part of its name.
  // Normalize only owned family values; quoted commas and spaces stay intact.
  return transformSvgAttributes(inlined, (attribute, tag) => {
    if (attribute.name !== 'font-family') return undefined
    const family = decodedSvgAttributeValue(tag, 'font-family')!
    const compact = splitCss(family, ',').join(',')
    return compact === family ? undefined : escapeAttr(compact)
  })
}

function inlineFontVarInCss(svg: string): string {
  const marker = 'var(--font,'
  let out = ''
  let i = 0
  while (true) {
    const at = svg.indexOf(marker, i)
    if (at === -1) return out + svg.slice(i)
    out += svg.slice(i, at)
    // Scan to the matching close paren — the fallback may itself nest a
    // var() reference, so a fixed regex can't find the boundary.
    let depth = 1
    let j = at + marker.length
    while (j < svg.length && depth > 0) {
      if (svg[j] === '(') depth++
      else if (svg[j] === ')') depth--
      j++
    }
    out += resolveRasterFontFamily(svg.slice(at + marker.length, j - 1).trim())
    i = j
  }
}

export function buildStyleBlock(font: string, hasMonoFont: boolean, shadow?: boolean, embedFontImport: boolean = false): string {
  font = requireSafeCssFontFamily(font)
  // Font imports are opt-in. The family import is additionally suppressed for
  // var() references and multi-family
  // stacks — URL-encoding those yields a nonsense Google Fonts request.
  const fontImport = (url: string): string => `@import url('${escapeXml(url, undefined, 'text')}');`
  const fontImports = embedFontImport
    ? [
        ...(isPlainFontFamily(font)
          ? [fontImport(`https://fonts.googleapis.com/css2?family=${encodeURIComponent(font)}:wght@400;500;600;700&display=swap`)]
          : []),
        ...(hasMonoFont
          ? [fontImport('https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500&display=swap')]
          : []),
      ]
    : []

  // Derived CSS variables: use override if set, else mix from bg+fg.
  // The --_ prefix signals "private/derived" — not meant for external override.
  const derivedVars = `
    /* Derived from --bg and --fg (overridable via --line, --accent, etc.) */
    --_text:          var(--fg);
    --_text-sec:      var(--muted, color-mix(in srgb, var(--fg) ${MIX.textSec}%, var(--bg)));
    --_text-muted:    var(--muted, color-mix(in srgb, var(--fg) ${MIX.textMuted}%, var(--bg)));
    --_text-faint:    color-mix(in srgb, var(--fg) ${MIX.textFaint}%, var(--bg));
    --_line:          var(--line, color-mix(in srgb, var(--fg) ${MIX.line}%, var(--bg)));
    --_arrow:         var(--accent, color-mix(in srgb, var(--fg) ${MIX.arrow}%, var(--bg)));
    --_node-fill:     var(--surface, color-mix(in srgb, var(--fg) ${MIX.nodeFill}%, var(--bg)));
    --_node-stroke:   var(--border, color-mix(in srgb, var(--fg) ${MIX.nodeStroke}%, var(--bg)));
    --_group-fill:    var(--bg);
    --_group-hdr:     color-mix(in srgb, var(--fg) ${MIX.groupHeader}%, var(--bg));
    --_inner-stroke:  color-mix(in srgb, var(--fg) ${MIX.innerStroke}%, var(--bg));
    --_key-badge:     color-mix(in srgb, var(--fg) ${MIX.keyBadge}%, var(--bg));`

  // Shadow CSS — applies drop shadow to node/box groups when enabled
  const shadowRules = shadow
    ? '\n  .node, .class-node, .entity, .actor[data-type="participant"], .note, .block, .timeline-event, .journey-task, .sankey-node { filter: url(#bm-shadow); }'
    : ''

  // Text inherits the default from the root so explicit role fonts and their
  // descendants retain normal SVG cascade precedence. Consumers can retheme
  // inheriting text with `style="--font:Roboto"` on that root.
  // Plain names are single-quoted (current wire format); var() references and
  // multi-family stacks pass through unquoted — quoting those would make the
  // fallback a bogus single family literally named e.g. "var(--brand-font)".
  const fontFallback = isPlainFontFamily(font) ? `'${font}'` : font
  const fontFamilyDecl = `  svg { font-family: var(--font, ${fontFallback}), system-ui, sans-serif; }`

  // Only emit @import lines when there are any (embedFontImport=false, or the
  // family import was suppressed for a non-plain font and no mono face is
  // needed). We still emit the style block (for derived vars, etc.) and the
  // font-family declaration; only the network-fetched @import disappears.
  const styleHead = fontImports.length > 0
    ? [`  ${fontImports.join('\n  ')}`, fontFamilyDecl]
    : [fontFamilyDecl]

  return [
    '<style>',
    ...styleHead,
    ...(hasMonoFont ? [`  .mono { font-family: ${MONO_FONT_STACK}; }`] : []),
    `  svg {${derivedVars}`,
    `  }${shadowRules}`,
    '</style>',
  ].join('\n')
}

/** Root overrides. `maxWidth` is Mermaid's `useMaxWidth` cap; a family that
 * writes it declares the same number on its `documentOpen` mark, the evidence
 * direct-drawing paint certification compares with the emitted root. */
export interface SvgOpenTagOverrides {
  width?: string
  height?: string
  style?: string
  maxWidth?: number
  attrs?: Record<string, string | undefined>
}

/**
 * Build the SVG opening tag with CSS variables set as inline styles.
 * Only includes optional variables that are actually provided — unset ones
 * will fall back to the color-mix() derivations in the <style> block.
 *
 * @param transparent - If true, omits the background style for transparent SVGs
 */
/** Common root's CSS, before placement in its typed style attribute. */
export function svgRootStyle(colors: DiagramColors, transparent?: boolean): string {
  // The safe spelling is single-quoted, so it cannot close the style attribute.
  const font = colors.font === undefined ? undefined : requireSafeCssFontFamily(colors.font)
  for (const field of ['bg', 'fg', 'line', 'accent', 'muted', 'surface', 'border'] as const) {
    const value = colors[field]
    if (value !== undefined) requireSafeCssPaint(value, field)
  }
  // Build the style string with only the provided color variables.
  // `--font` is emitted alongside the colors so consumers can swap the family
  // post-render via `style="--font:Roboto"` on the SVG root.
  const vars = [
    `--bg:${colors.bg}`,
    `--fg:${colors.fg}`,
    colors.line    ? `--line:${colors.line}` : '',
    colors.accent  ? `--accent:${colors.accent}` : '',
    colors.muted   ? `--muted:${colors.muted}` : '',
    colors.surface ? `--surface:${colors.surface}` : '',
    colors.border  ? `--border:${colors.border}` : '',
    font           ? `--font:${font}` : '',
  ].filter(Boolean).join(';')

  const bgStyle = transparent ? '' : ';background:var(--bg)'
  return `${vars}${bgStyle}`
}

/** The original root attribute program. Typed consumers can retain actual
 * operands and character charges without constructing a discarded root tag.
 * This does not admit caller attributes or alter the legacy override surface. */
function visitSvgOpenTagAttributes(
  width: number,
  height: number,
  colors: DiagramColors,
  transparent: boolean | undefined,
  extra: Record<string, string> | SvgOpenTagOverrides | undefined,
  write: (name: string, value: string) => void,
  rootStyle: string | undefined,
): void {
  const commonStyle = rootStyle ?? svgRootStyle(colors, transparent)
  const overrides = isSvgOpenTagOverrides(extra) ? extra : undefined
  const attrs = overrides?.attrs ?? (extra as Record<string, string> | undefined) ?? {}
  const maxWidth = overrides?.maxWidth === undefined ? '' : `;max-width:${formatSvgNumber(overrides.maxWidth)}px`
  const style = `${commonStyle}${overrides?.style ? `;${overrides.style}` : ''}${maxWidth}`
  // Preserve the old eager extra-value conversion before the fixed numeric
  // operands are formatted, including its failure/evaluation order.
  const extraAttrs = Object.entries(attrs).filter(([, value]) => value !== undefined).map(([key, value]) => [key, `${value}`] as const)
  write('xmlns', 'http://www.w3.org/2000/svg')
  write('viewBox', `0 0 ${formatSvgNumber(width)} ${formatSvgNumber(height)}`)
  write('width', formatSvgNumericAttribute('width', String(overrides?.width ?? width)))
  write('height', formatSvgNumericAttribute('height', String(overrides?.height ?? height)))
  write('style', style)
  for (const [key, value] of extraAttrs) write(key, value)
}
/** The same literal pieces write and account for an original root attribute. */
function visitSvgRootAttributeParts(name: string, value: string, write: (part: string) => void): void {
  write(' '); write(name); write('="'); write(value); write('"')
}

/** Visit only this existing common-root template's actual literal/value
 * pieces. An observer can retain its source attributes while the same pass
 * writes them or accounts their characters without making a spare SVG tag.
 * `rootStyle` is svgRootStyle's answer for these colors when the caller
 * already holds it (the default shell's). */
export function visitSvgOpenTagParts(
  width: number, height: number, colors: DiagramColors, transparent: boolean | undefined,
  extra: Record<string, string> | SvgOpenTagOverrides | undefined,
  write: (part: string) => void, attribute?: (name: string, value: string) => void, rootStyle?: string,
): void {
  write('<svg')
  visitSvgOpenTagAttributes(width, height, colors, transparent, extra, (name, value) => {
    attribute?.(name, value)
    visitSvgRootAttributeParts(name, value, write)
  }, rootStyle)
  write('>')
}

export function svgOpenTag(
  width: number,
  height: number,
  colors: DiagramColors,
  transparent?: boolean,
  extra?: Record<string, string> | SvgOpenTagOverrides,
): string {
  let output = ''
  visitSvgOpenTagParts(width, height, colors, transparent, extra, part => { output += part })
  return output
}

// ============================================================================
// Color resolution — pre-compute concrete hex values for non-browser renderers
//
// The CSS variable system (var(--_xxx), color-mix()) works in browsers but
// fails in non-browser SVG renderers like resvg. These functions resolve all
// derived colors to hex and inline them into the SVG string, making it render
// correctly everywhere.
// ============================================================================

/**
 * All derived diagram colors resolved to concrete hex values.
 * Mirrors the CSS variable derivation system in buildStyleBlock().
 */
export interface ResolvedColors {
  bg: string
  fg: string
  text: string
  textSec: string
  textMuted: string
  textFaint: string
  line: string
  arrow: string
  nodeFill: string
  nodeStroke: string
  groupFill: string
  groupHdr: string
  innerStroke: string
  keyBadge: string
}

/**
 * Resolve all derived colors from a DiagramColors to concrete hex values.
 * Starts from the CSS color-mix() derivations in buildStyleBlock(), then repairs
 * concrete text, connector and outline tones against their known backgrounds.
 * Families ink text against these tones one label at a time, so they are kept
 * with the palette's record.
 */
export function resolveColors(colors: DiagramColors): ResolvedColors {
  const palette = paletteByValue(colors)
  if (!palette) return deriveResolvedColors(colors)
  return palette.resolved ??= deriveResolvedColors(palette.colors)
}

function deriveResolvedColors(colors: DiagramColors): ResolvedColors {
  return Object.freeze(deriveColors(concretePalette(colors) ?? colors))
}

/** Preserve the existing hex path (including alpha hex), and admit other
 * opaque CSS literals without changing the caller's authored palette. */
function concretePalette(colors: DiagramColors): DiagramColors | undefined {
  if (isHexColor(colors.bg) && isHexColor(colors.fg)) return colors
  const bg = tryParseCssColor(colors.bg), fg = tryParseCssColor(colors.fg)
  if (!bg || !fg || bg[3] !== 1 || fg[3] !== 1) return undefined
  return { ...colors, bg: toHex(bg[0], bg[1], bg[2]), fg: toHex(fg[0], fg[1], fg[2]) }
}

function deriveColors(colors: DiagramColors): ResolvedColors {
  const { bg, fg } = colors
  const nodeFill = colors.surface ?? mixHex(fg, bg, MIX.nodeFill)
  const groupHdr = mixHex(fg, bg, MIX.groupHeader)
  const keyBadge = mixHex(fg, bg, MIX.keyBadge)
  // Every text tone is drawn on every one of these surfaces somewhere (member
  // types on node bodies, group titles on header bands, key names on badges),
  // so each tone must read at WCAG AA on all of them, not only on the page.
  // The faint tone is for decoration only (separators), which needs the 3:1
  // of non-text contrast; text a reader must read never uses it. A custom
  // surface far from the page (black nodes on a white page) leaves no tone
  // that reads on both, and a compromise between them reads on neither; the
  // tones are then repaired against the page and its tints alone, and text on
  // a node is inked against the node's fill (inkOnNodeFill, toneOnFill).
  const everySurface = textTones(colors, [bg, nodeFill, groupHdr, keyBadge])
  const { text, textSec, textMuted, textFaint } = everySurface.legible ? everySurface : textTones(colors, [bg, groupHdr, keyBadge])
  return {
    bg,
    fg,
    text,
    textSec,
    textMuted,
    textFaint,
    line: ensureContrast(colors.line ?? mixHex(fg, bg, MIX.line), bg, 3, text),
    arrow: ensureContrast(colors.accent ?? mixHex(fg, bg, MIX.arrow), bg, 3, text),
    nodeFill,
    nodeStroke: legibleOutline(colors.border ?? mixHex(fg, bg, MIX.nodeStroke), bg, text),
    groupFill: bg,
    groupHdr,
    innerStroke: mixHex(fg, bg, MIX.innerStroke),
    keyBadge,
  }
}

/** Automatic outlines share the palette's opaque page as their known backdrop.
 * Exact authored/role strokes bypass this token. Unknown CSS and alpha retain
 * their values because their eventual compositing surface is not known here. */
function legibleOutline(candidate: string, background: string, fallback: string): string {
  const ink = tryParseCssColor(candidate), surface = tryParseCssColor(background)
  if (!ink || !surface || ink[3] !== 1 || surface[3] !== 1) return candidate
  const concreteInk = toHex(ink[0], ink[1], ink[2]), concreteSurface = toHex(surface[0], surface[1], surface[2])
  if ((contrastRatio(concreteInk, concreteSurface) ?? Infinity) >= WCAG_AA_NON_TEXT_CONTRAST) return candidate
  const preferred = tryParseCssColor(fallback)
  return ensureContrast(concreteInk, concreteSurface, WCAG_AA_NON_TEXT_CONTRAST,
    preferred?.[3] === 1 ? toHex(preferred[0], preferred[1], preferred[2]) : undefined)
}

/** The text tones repaired against `surfaces`, and whether every tone then
 * reaches its minimum on every one of them. A contrast that cannot be measured
 * (a palette that is not concrete) is not counted as a failure. */
function textTones(colors: DiagramColors, surfaces: readonly string[]) {
  const { bg, fg } = colors
  const text = legibleOnEvery(fg, surfaces)
  const textSec = legibleOnEvery(colors.muted ?? mixHex(fg, bg, MIX.textSec), surfaces, text)
  const textMuted = legibleOnEvery(colors.muted ?? mixHex(fg, bg, MIX.textMuted), surfaces, text)
  const textFaint = legibleOnEvery(mixHex(fg, bg, MIX.textFaint), surfaces, text, WCAG_AA_NON_TEXT_CONTRAST)
  const reads = (tone: string, minimum: number) => surfaces.every(surface => (contrastRatio(tone, surface) ?? Infinity) >= minimum)
  const legible = [text, textSec, textMuted].every(tone => reads(tone, WCAG_AA_TEXT_CONTRAST)) && reads(textFaint, WCAG_AA_NON_TEXT_CONTRAST)
  return { text, textSec, textMuted, textFaint, legible }
}

/** `candidate`, darkened or lightened just enough to reach `minimum` (WCAG AA
 * for text by default) on every surface. The surfaces are tints of one page,
 * so repairing against each in turn converges; a second pass covers a repair
 * that moved off an earlier one. */
function legibleOnEvery(candidate: string, surfaces: readonly string[], fallback?: string, minimum = WCAG_AA_TEXT_CONTRAST): string {
  let ink = candidate
  for (let pass = 0; pass < 2; pass++) {
    for (const surface of surfaces) ink = ensureContrast(ink, surface, minimum, fallback)
  }
  return ink
}

/** The concrete value of every diagram color variable (`--bg`, `--_text`, …),
 * keyed by name without the leading dashes, or undefined when the palette is
 * not concrete (live CSS theming cannot be resolved ahead of the host). */
export function diagramColorVariables(colors: DiagramColors): Map<string, string> | undefined {
  return concretePalette(colors) ? concreteColorVariables(colors, resolveColors(colors)) : undefined
}

function concreteColorVariables(colors: DiagramColors, rc: ResolvedColors): Map<string, string> {
  const vars = new Map<string, string>()
  // User-facing variables
  vars.set('bg', rc.bg)
  vars.set('fg', rc.fg)
  if (colors.line && isHexColor(colors.line)) vars.set('line', colors.line)
  if (colors.accent && isHexColor(colors.accent)) vars.set('accent', colors.accent)
  if (colors.muted && isHexColor(colors.muted)) vars.set('muted', colors.muted)
  if (colors.surface && isHexColor(colors.surface)) vars.set('surface', colors.surface)
  if (colors.border && isHexColor(colors.border)) vars.set('border', colors.border)
  // Derived internal variables
  vars.set('_text', rc.text)
  vars.set('_text-sec', rc.textSec)
  vars.set('_text-muted', rc.textMuted)
  vars.set('_text-faint', rc.textFaint)
  vars.set('_line', rc.line)
  vars.set('_arrow', rc.arrow)
  vars.set('_node-fill', rc.nodeFill)
  vars.set('_node-stroke', rc.nodeStroke)
  vars.set('_group-fill', rc.groupFill)
  vars.set('_group-hdr', rc.groupHdr)
  vars.set('_inner-stroke', rc.innerStroke)
  vars.set('_key-badge', rc.keyBadge)
  return vars
}

/** One paint (`#hex`, `var(--name)` or `var(--name, #hex)`) as concrete hex,
 * or undefined when it names something the palette cannot resolve. */
export function resolvedColorValue(value: string, colors: DiagramColors): string | undefined {
  if (isHexColor(value)) return value
  const reference = value.match(/^var\(\s*--([\w-]+)\s*(?:,\s*(#[0-9a-fA-F]{3,8})\s*)?\)$/)
  if (!reference) return undefined
  const palette = paletteByValue(colors)
  return (palette ? palette.variables : diagramColorVariables(colors))?.get(reference[1]!) ?? reference[2]
}

/** Whether a fill hides what is painted under it: a color that resolves to
 * full alpha. `none`, a translucent color and a paint the palette cannot
 * resolve (a mix, live CSS theming) are not known to hide anything. */
export function opaqueFillValue(value: string | undefined, colors: DiagramColors): boolean {
  if (value === undefined) return false
  const rgba = tryParseCssColor(resolvedColorValue(value, colors) ?? value)
  return rgba !== null && rgba[3] === 1
}

// Color resolution is a pure function of the palette's color fields and the
// CSS paint definitions in scope. Both are read by value on every call, so a
// palette object that changes between calls resolves with its current fields;
// equal inputs share one prepared resolution and its resolved values, within
// a render and across renders.
const PALETTE_FIELDS = ['bg', 'fg', 'line', 'accent', 'muted', 'surface', 'border', 'font'] as const
const MAX_KEY_UNITS = 256 * 1024
// Each resolution retains at most this many UTF-16 units of resolved values.
const MEMO_UNITS = 16 * 1024
const MEMO_WEIGHT = MEMO_UNITS * 2 + 4096
type PaletteByValue = {
  key: string
  colors: DiagramColors
  /** Derived on first use where the palette is not concrete. */
  resolved: ResolvedColors | undefined
  variables: ReadonlyMap<string, string> | undefined
}
const palettes = new WeightedLru<string, PaletteByValue>(32, 256 * 1024)
const frozenPalettes = new WeakMap<object, PaletteByValue>()
const resolutions = new WeightedLru<string, ColorResolution | null>(8, 8 * (MEMO_WEIGHT * 2) + 2 * MAX_KEY_UNITS)
const colorPhases = new WeightedLru<string, (value: string) => string>(8, 8 * MEMO_WEIGHT + 2 * MAX_KEY_UNITS)
const contextDefinitions = new WeightedLru<string, readonly (readonly [string, string])[]>(32, 512 * 1024)

/** The palette's color fields, read once, when reading them observes nothing
 * else: a plain object of data properties with string or absent fields.
 * Accessors, inherited fields and other values resolve afresh on each call.
 * A frozen palette cannot change, so its first reading is kept with it. */
function paletteByValue(colors: DiagramColors): PaletteByValue | undefined {
  const frozen = frozenPalettes.get(colors)
  if (frozen && PALETTE_FIELDS.every(name => Object.hasOwn(colors, name) || !(name in colors))) return frozen
  const prototype = Object.getPrototypeOf(colors)
  if (prototype !== Object.prototype && prototype !== null) return undefined
  for (const name of Reflect.ownKeys(colors)) if (!('value' in Object.getOwnPropertyDescriptor(colors, name)!)) return undefined
  const fields: (string | undefined)[] = []
  // Each field is self-delimiting: absent, or its length and its text.
  let key = ''
  for (const name of PALETTE_FIELDS) {
    if (!Object.hasOwn(colors, name)) { if (name in colors) return undefined; fields.push(undefined); key += '-'; continue }
    const value = colors[name]
    if (value !== undefined && typeof value !== 'string') return undefined
    fields.push(value)
    key += paletteFieldKey(value)
  }
  let palette = palettes.get(key)
  if (!palette) {
    const [bg, fg, line, accent, muted, surface, border, font] = fields as [string, string, ...(string | undefined)[]]
    const snapshot: DiagramColors = { bg, fg, line, accent, muted, surface, border, font }
    const resolved = concretePalette(snapshot) ? deriveResolvedColors(snapshot) : undefined
    palette = { key, colors: snapshot, resolved, variables: resolved && concreteColorVariables(snapshot, resolved) }
    palettes.set(key, palette, key.length * 6 + 6144)
  }
  if (Object.isFrozen(colors)) frozenPalettes.set(colors, palette)
  return palette
}

/** One palette field in a palette's key: absent, or its length and its text. */
function paletteFieldKey(value: string | undefined): string { return value === undefined ? '-' : `${value.length}:${value}` }

/** A bounded string memo: past its budget it starts afresh. */
function textMemo<V extends string | undefined>(compute: (value: string) => V): (value: string) => V {
  const values = new Map<string, V>()
  let units = 0
  return value => {
    const known = values.get(value)
    if (known !== undefined || values.has(value)) return known as V
    const result = compute(value)
    units += value.length + (result?.length ?? 0)
    if (units > MEMO_UNITS) { values.clear(); units = value.length + (result?.length ?? 0) }
    values.set(value, result)
    return result
  }
}

/** Read each owned CSS context separately: a final root declaration need not
 * end with a semicolon. Family aliases may contain exact non-hex paints or
 * live references, including intentionally absent outlines. */
function cssPaintDefinitions(contexts: Iterable<string>): Map<string, string> {
  const definitions = new Map<string, string>()
  for (const css of contexts) for (const [name, value] of contextPaintDefinitions(css)) definitions.set(name, value)
  return definitions
}

/** The paint definitions of one CSS context, in source order. */
function contextPaintDefinitions(css: string): readonly (readonly [string, string])[] {
  const known = contextDefinitions.get(css)
  if (known) return known
  const found = new Map<string, string>()
  appendCssPaintDefinitions(css, found)
  const definitions = [...found]
  if (css.length <= MAX_KEY_UNITS) contextDefinitions.set(css, definitions, css.length * 2 + estimatedResidency(definitions, 1024 * 1024))
  return definitions
}

function appendCssPaintDefinitions(css: string, definitions: Map<string, string>): void {
  for (const match of css.matchAll(/--([\w-]+)\s*:\s*([^;{}]+)/g)) {
    const value = match[2]!.trim()
    if (value === 'none' || value.toLowerCase() === 'currentcolor' || tryParseCssColor(value) || (value.startsWith('var(') && safeCssPaint(value))) definitions.set(match[1]!, value)
  }
}

/**
 * Resolve all CSS var() and color-mix() expressions in an SVG string to
 * concrete hex color values. This makes the SVG render correctly in
 * non-browser renderers (resvg, librsvg, etc.) that don't support CSS
 * custom properties or color-mix().
 *
 * Operates via iterative string replacement:
 *   1. Replace var(--name) with known resolved values
 *   2. Replace var(--name, fallback) — use value if known, else fallback
 *   3. Resolve color-mix(in srgb, #hex P%, #hex) to computed hex
 *   4. Extract CSS variable definitions from <style> and resolve remaining refs
 *   5. Repeat until stable
 *
 * When bg/fg cannot be resolved (e.g. CSS variables for live theming), the SVG
 * is returned as-is since the eventual host supplies their values.
 */
export function inlineResolvedColors(svg: string, colors: DiagramColors): string {
  // Some family renderers define concrete custom properties on the SVG root
  // before using them in style-block fallbacks. Learn those up front so
  // var(--family-token, fallback) prefers the authored token over fallback.
  const palette = paletteByValue(colors)
  if (palette && !palette.variables) return svg
  const projection = projectSvgCss(svg)
  const resolution = colorResolution(palette?.colors ?? colors, cssPaintDefinitions(projection.styleContexts.map(range => svg.slice(range.start, range.end))), palette)
  return resolution ? resolveSvgColors(svg, resolution, projection) : svg
}

/** Resolve one Scene paint with the same CSS and XML rules as an SVG fill.
 * Keep the escaped attribute representation through substitution: an authored
 * character reference or whitespace must not acquire a different fallback.
 * No SVG context exists here, so there are no family variable definitions.
 * Resolution rewrites only var() and color-mix() calls: any other value is
 * final, and the writer writes it as given. */
export function resolveInlineColorAttribute(value: string, colors: DiagramColors): string | undefined {
  if (!value.includes('(')) return value
  const resolution = colorResolution(colors)
  return resolution ? resolution.attribute(value) : decodeXML(escapeAttr(value))
}

/** Common document/paint values. Actual common contexts use the original
 * complete color phase; standalone callers retain their context-free policy.
 * Callers supply typed source-owned CSS values, not markup to inspect.
 */
export function createCommonPaletteCssResolver(colors: DiagramColors, styleContexts: readonly string[]): {
  css: (value: string) => string
  attribute: (value: string) => string
}
export function createCommonPaletteCssResolver(colors: DiagramColors, styleContexts?: readonly string[]): {
  css: (value: string) => string
  attribute: (value: string) => string | undefined
}
export function createCommonPaletteCssResolver(colors: DiagramColors, styleContexts?: readonly string[]): {
  css: (value: string) => string
  attribute: (value: string) => string | undefined
} {
  if (styleContexts) {
    const css = createCommonColorPhaseResolver(colors, styleContexts)
    return { css, attribute: value => decodeXML(css(escapeAttr(value))) }
  }
  const resolution = colorResolution(colors)
  return resolution ?? { css: value => value, attribute: value => decodeXML(escapeAttr(value)) }
}

/** The original color phase over the common document's actual, source-ordered
 * CSS contexts. Values remain XML-encoded: this is the transform before late
 * namespace/formatting, not the decoded paint used by the finished writer. */
export function createCommonColorPhaseResolver(colors: DiagramColors, styleContexts: readonly string[]): (value: string) => string {
  const palette = paletteByValue(colors)
  const key = palette && commonColorPhaseKey(palette.key, styleContexts)
  const known = key === undefined ? undefined : colorPhases.get(key)
  if (known) return known
  const contexts = styleContexts.map(xmlCarriableText)
  const resolution = colorResolution(palette?.colors ?? colors, cssPaintDefinitions(contexts), palette)
  if (!resolution) return xmlCarriableText
  const definitions = new Map<string, string>()
  for (const css of contexts) appendCssPaintDefinitions(resolution.css(css), definitions)
  const phase = textMemo(value => {
    const resolved = resolution.css(xmlCarriableText(value))
    return definitions.size ? resolution.resolveCss(resolved, definitions, 5) : resolved
  })
  if (key !== undefined && key.length <= MAX_KEY_UNITS) colorPhases.set(key, phase, key.length * 2 + MEMO_WEIGHT)
  return phase
}

/** The colour phase's key: the palette's, then its CSS contexts as JSON. The
 * default shell's palette and contexts are constants, so their key is written
 * once with the shell; a direct drawing of the default stylesheet reads it too. */
function commonColorPhaseKey(paletteKey: string, styleContexts: readonly string[]): string {
  const shell = defaultShell
  return shell && paletteKey === shell.paletteKey && styleContexts.length === 2 && styleContexts[0] === shell.style && styleContexts[1] === shell.css
    ? shell.phaseKey : `${paletteKey}\u0000${JSON.stringify(styleContexts)}`
}

/** Scene paints resolve by palette value; this factory remains for callers
 * that hold one resolver per pass. */
export function createInlineColorAttributeResolver(): typeof resolveInlineColorAttribute {
  return resolveInlineColorAttribute
}

type ColorResolution = {
  vars: ReadonlyMap<string, string>
  SKIP_VARS: ReadonlySet<string>
  resolveCss: (input: string, definitions: ReadonlyMap<string, string>, passes: number) => string
  /** A CSS value resolved against `vars`. */
  css: (value: string) => string
  /** A Scene paint resolved like an SVG fill attribute, then decoded. */
  attribute: (value: string) => string | undefined
}

/** The resolution of `colors` over family `definitions`, shared by value when
 * the palette's fields can be read by value. */
function colorResolution(colors: DiagramColors, definitions?: ReadonlyMap<string, string>, known?: PaletteByValue): ColorResolution | undefined {
  const palette = known ?? paletteByValue(colors)
  if (!palette) return buildColorResolution(colors, diagramColorVariables(colors), definitions)
  const key = definitions?.size ? `${palette.key}\u0000${JSON.stringify([...definitions])}` : palette.key
  const cached = resolutions.get(key)
  if (cached !== undefined) return cached ?? undefined
  const resolution = buildColorResolution(palette.colors, palette.variables, definitions)
  if (key.length <= MAX_KEY_UNITS) resolutions.set(key, resolution ?? null, key.length * 2 + MEMO_WEIGHT * 2)
  return resolution
}

function buildColorResolution(colors: DiagramColors, palette: ReadonlyMap<string, string> | undefined, definitions: ReadonlyMap<string, string> | undefined): ColorResolution | undefined {
  if (!palette) return undefined
  const rc = resolveColors(colors)

  const vars = new Map<string, string>(definitions)
  for (const [name, value] of palette) if (name.startsWith('_') || value !== undefined && !vars.has(name)) vars.set(name, value)
  // Literal RGB/named pages were normalized for concrete color-mix math;
  // their authored root tokens must not undo that internal normalization.
  vars.set('bg', rc.bg)
  vars.set('fg', rc.fg)

  // `--font` is intentionally left as a live CSS variable so consumers can
  // swap the family post-render. Skip it from the color-resolution phase
  // (which exists to make non-browser SVG renderers like resvg work; resvg
  // resolves CSS-variable font-families natively against the SVG root style).
  const SKIP_VARS = new Set(['font'])
  // Host-controlled font and palette references must stay live, including
  // their fallbacks. Only unknown names are protected: known diagram/family
  // variables still resolve through the concrete palette above.
  for (const value of [colors.font, colors.line, colors.accent, colors.muted, colors.surface, colors.border]) {
    if (!value) continue
    for (const m of value.matchAll(/var\(\s*--([\w-]+)/g)) {
      if (!vars.has(m[1]!)) SKIP_VARS.add(m[1]!)
    }
  }

  const resolveCss = (input: string, definitions: ReadonlyMap<string, string>, passes: number): string => {
    let text = input
    for (let pass = 0; pass < passes; pass++) {
      // All three substitutions require an opening parenthesis.
      if (!text.includes('(')) break
      const prev = text
      text = text.replace(/var\(--([\w-]+)\)/g, (match, name) => {
        if (SKIP_VARS.has(name)) return match
        return definitions.get(name) ?? match
      })
      text = text.replace(/var\(--([\w-]+),\s*([^()]+)\)/g, (match, name, fallback) => {
        if (SKIP_VARS.has(name)) return match
        return definitions.get(name) ?? fallback.trim()
      })
      text = text.replace(
        /color-mix\(in srgb,\s*(#[0-9a-fA-F]{3,8})\s+(\d+(?:\.\d+)?)%,\s*(#[0-9a-fA-F]{3,8}|transparent)\)/g,
        (_match, c1, pct, c2) => {
          const cc2 = c2 === 'transparent' ? rc.bg : c2
          return mixHex(c1, cc2, parseFloat(pct))
        },
      )
      if (text === prev) break
    }
    return text
  }

  const resolution: ColorResolution = {
    vars,
    SKIP_VARS,
    resolveCss,
    css: textMemo(value => resolveCss(value, vars, 10)),
    attribute: textMemo(value => {
      const escaped = escapeAttr(value)
      const resolved = resolution.css(escaped)
      // Scene admission excludes context-breaking palette values. Preserve the
      // full SVG path even for a direct caller that supplies such a substitution.
      if (/[<"]/.test(resolved)) {
        const svg = `<rect fill="${escaped}"/>`
        const resolvedSvg = resolveSvgColors(svg, resolution, projectSvgCss(svg))
        return decodedSvgAttributeValue(scanSvgStartTags(resolvedSvg)[0]!, 'fill')
      }
      return decodeXML(resolved)
    }),
  }
  return resolution
}

function resolveSvgColors(svg: string, resolution: ColorResolution, projection: SvgCssProjection): string {
  const { SKIP_VARS, resolveCss } = resolution
  // Resolve only actual CSS-bearing contexts. Text/title/desc and ordinary
  // data attributes are authored content, even when they happen to contain a
  // string such as `var(--fg)` or `color-mix(...)`.
  let text = transformSvgCssValues(svg, resolution.css, projection)

  // Phase 2 rewrites only var() references it may resolve and color-mix()
  // calls. When neither occurs anywhere in the document it would return the
  // text unchanged, so skip its rescan of every tag. The lookahead examines
  // every `var(`, including one inside a skipped name such as `--f_var(`.
  let mayResolve = text.includes('color-mix(')
  if (!mayResolve) {
    for (const match of text.matchAll(/var\((?=\s*--([\w-]+))/g)) {
      if (!SKIP_VARS.has(match[1]!)) { mayResolve = true; break }
    }
  }
  if (!mayResolve) return text

  // Phase 2: Extract CSS variable definitions from <style> blocks and resolve
  // any remaining var() references (e.g. --xychart-color-0 defined in style)
  let textProjection = projectSvgCss(text)
  const cssDefs = cssPaintDefinitions(textProjection.styleContexts.map(range => text.slice(range.start, range.end)))

  if (cssDefs.size > 0) {
    for (let pass = 0; pass < 5; pass++) {
      const resolved = transformSvgCssValues(text, css => resolveCss(css, cssDefs, 1), textProjection)
      if (resolved === text) break
      text = resolved
      textProjection = projectSvgCss(text)
    }
  }

  return text
}

function isSvgOpenTagOverrides(
  value: Record<string, string> | SvgOpenTagOverrides | undefined,
): value is SvgOpenTagOverrides {
  return Boolean(
    value &&
    ('width' in value || 'height' in value || 'style' in value || 'maxWidth' in value || 'attrs' in value),
  )
}

// ============================================================================
// The default common shell
//
// A common document's root style and stylesheet depend on its palette, font,
// transparency, shadow and font import, never on the diagram. With the default
// palette and font, opaque, and no optional colour, shadow or font import,
// they are constants: svgRootStyle and buildStyleBlock write them once, on
// first use, with every check they make, and a recipe equal to these
// constants field by field is written with them. Nothing a caller passes is
// kept: the shell is the same whichever render makes it.
// ============================================================================

const DEFAULT_FONT_FAMILY = 'Inter'
export interface DefaultCommonShell {
  /** The root's style attribute, as svgRootStyle writes it. */
  readonly style: string
  /** The `<style>` element, as buildStyleBlock writes it, and its rules. */
  readonly stylesheet: string
  readonly css: string
  /** The default palette's key, and the colour phase's key of it and the contexts. */
  readonly paletteKey: string
  readonly phaseKey: string
}
let defaultShell: DefaultCommonShell | undefined

/** The default shell, when these are the default recipe's fields. */
export function defaultCommonShell(colors: DiagramColors, transparent: boolean | undefined, font: string): DefaultCommonShell | undefined {
  if (font !== DEFAULT_FONT_FAMILY || transparent || colors.shadow || colors.embedFontImport || colors.bg !== DEFAULTS.bg || colors.fg !== DEFAULTS.fg || colors.font !== DEFAULT_FONT_FAMILY
    || colors.line !== undefined || colors.accent !== undefined || colors.muted !== undefined || colors.surface !== undefined || colors.border !== undefined) return undefined
  if (defaultShell) return defaultShell
  const palette: DiagramColors = { bg: DEFAULTS.bg, fg: DEFAULTS.fg, font: DEFAULT_FONT_FAMILY }
  const style = svgRootStyle(palette, false), stylesheet = buildStyleBlock(DEFAULT_FONT_FAMILY, false, undefined, false)
  const css = stylesheet.slice('<style>'.length, -'</style>'.length)
  const paletteKey = PALETTE_FIELDS.map(name => paletteFieldKey(palette[name])).join('')
  return defaultShell = { style, stylesheet, css, paletteKey, phaseKey: `${paletteKey}\u0000${JSON.stringify([style, css])}` }
}
