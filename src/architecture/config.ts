import type { DiagramColors } from '../theme.ts'
import type { MermaidFrontmatterMap, MermaidConfigValue } from '../mermaid-source.ts'
import type { RenderOptions, TextTransform } from '../types.ts'
import { resolveRenderStyle } from '../styles.ts'
import type { RenderStyleDefaults } from '../styles.ts'
import type { InternalStyleFace } from '../scene/style-registry.ts'
import { clampedNumber, configValue, numericLike, numericLikeNumber, type ConfigValueRule } from '../shared/config-value-rules.ts'
import { SCENE_MAX_EXTENT } from '../shared/scene-extent.ts'

// Deterministic spacing defaults, shared with layout.ts so the
// idealEdgeLengthMultiplier mapping and the layout fallback cannot drift.
export const ARCHITECTURE_DEFAULT_NODE_SPACING = 36
export const ARCHITECTURE_DEFAULT_LAYER_SPACING = 56
/** Upstream's documented idealEdgeLengthMultiplier default — the neutral point. */
const IDEAL_EDGE_LENGTH_BASELINE = 1.5

export interface ArchitectureVisualConfig {
  groupHeaderHeight: number
  groupFontSize: number
  groupFontWeight: number
  groupLetterSpacing: number
  groupFont?: string
  groupTextTransform?: TextTransform
  groupPaddingX: number
  groupPaddingY: number
  groupLabelPaddingX: number
  groupCornerRadius: number
  groupLineWidth: number
  groupText?: string
  serviceFontSize: number
  serviceFontWeight: number
  serviceLetterSpacing: number
  serviceTextTransform?: TextTransform
  servicePaddingX: number
  servicePaddingY: number
  serviceCornerRadius: number
  serviceLineWidth: number
  serviceText?: string
  edgeFontSize: number
  edgeFontWeight: number
  edgeLetterSpacing: number
  edgeTextTransform?: TextTransform
  edgeLineWidth: number
  edgeBendRadius: number
  edgeStroke?: string
  edgeText?: string
  iconSize: number
  serviceIconSize: number
  junctionOuterRadius: number
  junctionInnerRadius: number
  groupSurface?: string
  groupHeaderSurface?: string
  groupBorder?: string
  serviceSurface?: string
  serviceBorder?: string
}

/** Sparse public input merged over the complete request-resolved visual
 * configuration. Callers can change one metric without copying internal
 * defaults; renderers continue to consume ArchitectureVisualConfig only. */
export type ArchitectureVisualOverrides = Partial<ArchitectureVisualConfig>

export interface ArchitectureLayoutMetrics {
  iconSize?: number
  serviceIconSize?: number
  junctionOuterRadius?: number
  groupFontSize: number
  groupFontWeight: number
  groupLetterSpacing: number
  groupFont?: string
  groupTextTransform?: TextTransform
  groupPaddingX: number
  groupPaddingY: number
  /** Space before and after a group title; the frame is at least title wide. */
  groupLabelPaddingX?: number
  groupCornerRadius: number
  groupLineWidth: number
  serviceFontSize: number
  serviceFontWeight: number
  serviceLetterSpacing: number
  serviceTextTransform?: TextTransform
  servicePaddingX: number
  servicePaddingY: number
  serviceCornerRadius: number
  serviceLineWidth: number
  edgeFontSize: number
  edgeFontWeight: number
  edgeLetterSpacing: number
  edgeTextTransform?: TextTransform
  edgeLineWidth: number
  edgeBendRadius: number
}

export interface ResolvedArchitectureVisualConfig {
  visual: ArchitectureVisualConfig
  layout: ArchitectureLayoutMetrics
  padding?: number
  /** Wired `architecture.nodeSeparation` (px between same-layer siblings). */
  nodeSpacing?: number
  /** Wired `architecture.idealEdgeLengthMultiplier`, mapped onto the layer gap. */
  layerSpacing?: number
}

/** Where a group's title starts when its icon comes first, from the group's
 * left edge; the layout reserves the same room (MermaidSubgraph.titleOffset). */
export const ARCHITECTURE_GROUP_ICON_TITLE_OFFSET = 36

export const DEFAULT_ARCHITECTURE_VISUAL: ArchitectureVisualConfig = {
  groupHeaderHeight: 28,
  groupFontSize: 12,
  groupFontWeight: 600,
  groupLetterSpacing: 0,
  groupPaddingX: 16,
  groupPaddingY: 16,
  groupLabelPaddingX: 12,
  groupCornerRadius: 0,
  groupLineWidth: 1,
  serviceFontSize: 13,
  serviceFontWeight: 500,
  serviceLetterSpacing: 0,
  servicePaddingX: 20,
  servicePaddingY: 10,
  serviceCornerRadius: 0,
  serviceLineWidth: 1,
  edgeFontSize: 11,
  edgeFontWeight: 400,
  edgeLetterSpacing: 0,
  edgeLineWidth: 1,
  edgeBendRadius: 0,
  iconSize: 16,
  serviceIconSize: 18,
  junctionOuterRadius: 8,
  junctionInnerRadius: 4.5,
}

/**
 * Resolve architecture-specific visual metrics from Mermaid frontmatter.
 *
 * Color resolution is handled by the shared `buildColors()` in src/index.ts.
 * This function only computes layout metrics (font sizes, icon sizes, junction
 * radii) and architecture-specific surface/border overrides (clusterBkg, etc.).
 */
export function resolveArchitectureVisualConfig(
  mermaidConfig: MermaidFrontmatterMap,
  colors: DiagramColors,
  options: RenderOptions = {},
  styleFace?: Readonly<InternalStyleFace>,
): ResolvedArchitectureVisualConfig {
  const themeVariables = getMap(mermaidConfig, 'themeVariables')
  const architecture = getMap(mermaidConfig, 'architecture')

  const baseFontSize = clamp(
    configuredNumber(architecture, 'fontSize')
      ?? getPositiveNumber(mermaidConfig, 'fontSize')
      ?? getPositiveNumber(themeVariables, 'fontSize')
      ?? DEFAULT_ARCHITECTURE_VISUAL.serviceFontSize,
    10,
    24,
  )

  const serviceIconSize = clamp(
    configuredNumber(architecture, 'iconSize') ?? DEFAULT_ARCHITECTURE_VISUAL.serviceIconSize,
    12,
    40,
  )

  const iconSize = clamp(Math.round(serviceIconSize * (DEFAULT_ARCHITECTURE_VISUAL.iconSize / DEFAULT_ARCHITECTURE_VISUAL.serviceIconSize)), 10, 36)
  const groupFontSize = clamp(Math.round(baseFontSize * 0.92), 10, 22)
  const edgeFontSize = clamp(Math.round(baseFontSize * 0.85), 10, 20)
  const groupHeaderHeight = Math.max(
    DEFAULT_ARCHITECTURE_VISUAL.groupHeaderHeight,
    Math.round(Math.max(groupFontSize, iconSize) + 12),
  )
  const junctionOuterRadius = clamp(Math.round(serviceIconSize * 0.44), 8, 18)
  const junctionInnerRadius = Number((junctionOuterRadius * 0.56).toFixed(1))

  const styleDefaults: RenderStyleDefaults = {
    nodeLabelFontSize: baseFontSize,
    edgeLabelFontSize: edgeFontSize,
    groupHeaderFontSize: groupFontSize,
    nodeLabelFontWeight: DEFAULT_ARCHITECTURE_VISUAL.serviceFontWeight,
    edgeLabelFontWeight: DEFAULT_ARCHITECTURE_VISUAL.edgeFontWeight,
    groupHeaderFontWeight: DEFAULT_ARCHITECTURE_VISUAL.groupFontWeight,
    nodePaddingX: DEFAULT_ARCHITECTURE_VISUAL.servicePaddingX,
    nodePaddingY: DEFAULT_ARCHITECTURE_VISUAL.servicePaddingY,
    nodeCornerRadius: DEFAULT_ARCHITECTURE_VISUAL.serviceCornerRadius,
    nodeLineWidth: DEFAULT_ARCHITECTURE_VISUAL.serviceLineWidth,
    edgeLineWidth: DEFAULT_ARCHITECTURE_VISUAL.edgeLineWidth,
    edgeBendRadius: DEFAULT_ARCHITECTURE_VISUAL.edgeBendRadius,
    groupCornerRadius: DEFAULT_ARCHITECTURE_VISUAL.groupCornerRadius,
    groupPaddingX: DEFAULT_ARCHITECTURE_VISUAL.groupPaddingX,
    groupPaddingY: DEFAULT_ARCHITECTURE_VISUAL.groupPaddingY,
    groupLabelPaddingX: DEFAULT_ARCHITECTURE_VISUAL.groupLabelPaddingX,
    groupLineWidth: DEFAULT_ARCHITECTURE_VISUAL.groupLineWidth,
  }
  const style = resolveRenderStyle(options, styleDefaults, styleFace)

  const derivedVisual: ArchitectureVisualConfig = {
    groupHeaderHeight: Math.max(groupHeaderHeight, style.groupHeaderFontSize + 12),
    groupFontSize: style.groupHeaderFontSize,
    groupFontWeight: style.groupHeaderFontWeight,
    groupLetterSpacing: style.groupLetterSpacing,
    groupFont: style.groupFont,
    groupTextTransform: style.groupTextTransform,
    groupPaddingX: style.groupPaddingX,
    groupPaddingY: style.groupPaddingY,
    groupLabelPaddingX: style.groupLabelPaddingX,
    groupCornerRadius: style.groupCornerRadius,
    groupLineWidth: style.groupLineWidth,
    serviceFontSize: style.nodeLabelFontSize,
    serviceFontWeight: style.nodeLabelFontWeight,
    serviceLetterSpacing: style.nodeLetterSpacing,
    serviceTextTransform: style.nodeTextTransform,
    servicePaddingX: style.nodePaddingX,
    servicePaddingY: style.nodePaddingY,
    serviceCornerRadius: style.cornerRadius ?? 0,
    serviceLineWidth: style.nodeLineWidth,
    edgeFontSize: style.edgeLabelFontSize,
    edgeFontWeight: style.edgeLabelFontWeight,
    edgeLetterSpacing: style.edgeLetterSpacing,
    edgeTextTransform: style.edgeTextTransform,
    edgeLineWidth: style.lineWidth,
    edgeBendRadius: style.edgeBendRadius,
    iconSize,
    serviceIconSize,
    junctionOuterRadius,
    junctionInnerRadius,
    groupSurface: style.groupFillColor ?? pickString(themeVariables, 'clusterBkg') ?? colors.surface,
    groupHeaderSurface: style.groupHeaderFillColor,
    // Palette borders use the renderer's shared contrast-repaired fallback;
    // only explicit family/role paint belongs in the architecture override.
    groupBorder: style.groupBorderColor ?? pickString(themeVariables, 'clusterBorder'),
    groupText: style.groupTextColor,
    serviceSurface: style.nodeFillColor ?? pickString(themeVariables, 'mainBkg', 'secondaryColor') ?? colors.surface,
    serviceBorder: style.nodeBorderColor ?? pickString(themeVariables, 'primaryBorderColor'),
    serviceText: style.nodeTextColor,
    edgeStroke: style.edgeStrokeColor,
    edgeText: style.edgeTextColor,
  }
  // Sparse public `architecture.visual` overrides are the final explicit
  // layer. They affect the same complete metrics used for layout and Scene
  // lowering; retaining them only in the request digest would make a validated
  // option a no-op and break receipt/output coherence.
  const visual: ArchitectureVisualConfig = {
    ...derivedVisual,
    ...options.architecture?.visual,
  }
  if (visual.junctionInnerRadius > visual.junctionOuterRadius) {
    throw new RangeError('architecture.visual.junctionInnerRadius must not exceed junctionOuterRadius')
  }

  return {
    visual,
    layout: architectureLayoutMetrics(visual),
    padding: configuredNumber(architecture, 'padding'),
    nodeSpacing: resolveNodeSeparation(architecture),
    layerSpacing: resolveIdealEdgeLength(architecture),
  }
}

// ---------------------------------------------------------------------------
// Wire-or-warn (plan §Architecture 3, workstream X7) for the six documented
// architecture.* layout-tuning keys:
//   WIRED  nodeSeparation            → same-layer sibling spacing (px, the
//                                      class/er nodeSpacing pass-through idiom)
//   WIRED  idealEdgeLengthMultiplier → layer gap scaled around upstream's 1.5
//                                      default (upstream: ideal same-group edge
//                                      length; the layer gap IS the deterministic
//                                      edge length between connected ranks)
//   LINT   edgeElasticity, numIter, seed, randomize — fcose simulation knobs
//          with no meaning in a deterministic layout; named by verify's
//          INEFFECTIVE_CONFIG (the registry's architecture config.noopKeys in
//          src/agent/families.ts), never silently swallowed.
// ---------------------------------------------------------------------------

const positiveNumber = (value: unknown): number | undefined => {
  const number = numericLikeNumber(value)
  return number !== undefined && number > 0 ? number : undefined
}
const finiteNonNegativeNumber = (value: unknown): number | undefined => {
  const number = numericLikeNumber(value)
  return number !== undefined && Number.isFinite(number) && number >= 0 ? number : undefined
}
const finitePositiveNumber = (value: unknown): number | undefined => {
  const number = finiteNonNegativeNumber(value)
  return number !== undefined && number > 0 ? number : undefined
}

/** The `architecture` keys this renderer reads, and the values it admits; its
 * diagnostics read the same table. Padding stops at the Scene extent; the
 * font, icon and spacing keys are drawn clamped to small ranges, and a value
 * outside one is reported as clamped. */
export const ARCHITECTURE_VALUE_RULES: Readonly<Record<string, ConfigValueRule>> = {
  padding: numericLike(0, false, SCENE_MAX_EXTENT),
  iconSize: clampedNumber('a numeric value from 12 through 40', positiveNumber, 12, 40),
  fontSize: clampedNumber('a numeric value from 10 through 24', positiveNumber, 10, 24),
  nodeSeparation: clampedNumber('a numeric value from 0 through 512', finiteNonNegativeNumber, 0, 512),
  idealEdgeLengthMultiplier: clampedNumber(
    `a numeric value whose layer gap, ${ARCHITECTURE_DEFAULT_LAYER_SPACING} × value ÷ ${IDEAL_EDGE_LENGTH_BASELINE}, is 8 through 512`,
    finitePositiveNumber,
    8 * IDEAL_EDGE_LENGTH_BASELINE / ARCHITECTURE_DEFAULT_LAYER_SPACING,
    512 * IDEAL_EDGE_LENGTH_BASELINE / ARCHITECTURE_DEFAULT_LAYER_SPACING,
  ),
}

/** `key` as its rule admits it (clamped where the rule clamps), as a number. */
function configuredNumber(architecture: MermaidFrontmatterMap | undefined, key: string): number | undefined {
  return numericLikeNumber(configValue(ARCHITECTURE_VALUE_RULES, architecture, key))
}

function resolveNodeSeparation(architecture: MermaidFrontmatterMap | undefined): number | undefined {
  const value = configuredNumber(architecture, 'nodeSeparation')
  return value === undefined ? undefined : clamp(Math.round(value), 0, 512)
}

function resolveIdealEdgeLength(architecture: MermaidFrontmatterMap | undefined): number | undefined {
  const multiplier = configuredNumber(architecture, 'idealEdgeLengthMultiplier')
  return multiplier === undefined ? undefined : clamp(Math.round(ARCHITECTURE_DEFAULT_LAYER_SPACING * multiplier / IDEAL_EDGE_LENGTH_BASELINE), 8, 512)
}

export function architectureLayoutMetrics(visual: ArchitectureVisualConfig): ArchitectureLayoutMetrics {
  return {
    iconSize: visual.iconSize,
    serviceIconSize: visual.serviceIconSize,
    junctionOuterRadius: visual.junctionOuterRadius,
    groupFontSize: visual.groupFontSize,
    groupFontWeight: visual.groupFontWeight,
    groupLetterSpacing: visual.groupLetterSpacing,
    groupFont: visual.groupFont,
    groupTextTransform: visual.groupTextTransform,
    groupPaddingX: visual.groupPaddingX,
    groupLabelPaddingX: visual.groupLabelPaddingX,
    groupPaddingY: visual.groupPaddingY,
    groupCornerRadius: visual.groupCornerRadius,
    groupLineWidth: visual.groupLineWidth,
    serviceFontSize: visual.serviceFontSize,
    serviceFontWeight: visual.serviceFontWeight,
    serviceLetterSpacing: visual.serviceLetterSpacing,
    serviceTextTransform: visual.serviceTextTransform,
    servicePaddingX: visual.servicePaddingX,
    servicePaddingY: visual.servicePaddingY,
    serviceCornerRadius: visual.serviceCornerRadius,
    serviceLineWidth: visual.serviceLineWidth,
    edgeFontSize: visual.edgeFontSize,
    edgeFontWeight: visual.edgeFontWeight,
    edgeLetterSpacing: visual.edgeLetterSpacing,
    edgeTextTransform: visual.edgeTextTransform,
    edgeLineWidth: visual.edgeLineWidth,
    edgeBendRadius: visual.edgeBendRadius,
  }
}

function pickString(map: MermaidFrontmatterMap | undefined, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = getString(map, key)
    if (value) return value
  }
  return undefined
}

function getString(map: MermaidFrontmatterMap | undefined, key: string): string | undefined {
  const value = map?.[key]
  return typeof value === 'string' ? value : undefined
}

function getPositiveNumber(map: MermaidFrontmatterMap | undefined, key: string): number | undefined {
  return positiveNumber(map?.[key])
}

function getMap(map: MermaidFrontmatterMap | undefined, key: string): MermaidFrontmatterMap | undefined {
  const value = map?.[key]
  return isMap(value) ? value : undefined
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function isMap(value: MermaidConfigValue | undefined): value is MermaidFrontmatterMap {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
