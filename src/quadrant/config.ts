// ============================================================================
// Quadrant runtime config — typed section, wire-or-warn (defect class C3).
//
// Upstream QuadrantChartConfig (mermaid.js.org/config/schema-docs/
// config-defs-quadrant-chart-config.html) keys and their disposition here:
//
//   WIRED (real geometry/paint effect):
//     chartWidth, chartHeight            → canvas size (plot side derives)
//     titleFontSize, titlePadding        → title band
//     quadrantPadding                    → outer padding
//     quadrantLabelFontSize              → region labels
//     xAxisLabelFontSize/Padding         → x-axis labels + bottom gutter
//     yAxisLabelFontSize/Padding         → y-axis labels + left gutter
//     pointLabelFontSize, pointRadius,
//     pointTextPadding                   → point marks + label placement
//     quadrantInternalBorderStrokeWidth  → divider lines
//     quadrantExternalBorderStrokeWidth  → outer border
//     useMaxWidth (base config)          → responsive SVG root (100% width)
//
//   NOT WIRED (accepted for Mermaid config-shape compatibility; listed in the
//   registry's quadrant config.noopKeys in src/agent/families.ts, and each
//   presence emits the INEFFECTIVE_CONFIG Tier-3 lint via verify — P4):
//     xAxisPosition, yAxisPosition       → axes always render bottom/left
//     quadrantTextTopPadding             → region labels are centered, never
//                                          top-anchored
//     useWidth (base config)             → no fixed-width override channel
//
// Absent config keeps this renderer's historical defaults (380px plot, 13px
// axis text, …) — upstream's larger defaults are not imposed retroactively.
// ============================================================================

import type { MermaidFrontmatterMap } from '../mermaid-source.ts'
import { getFrontmatterMap } from '../mermaid-source.ts'
import { boolean, configValue, positiveSpacing, spacing, type ConfigValueRule } from '../shared/config-value-rules.ts'

/** Resolved quadrantChart config section. Undefined field = not configured. */
export interface QuadrantVisualConfig {
  chartWidth?: number
  chartHeight?: number
  titleFontSize?: number
  titlePadding?: number
  quadrantPadding?: number
  quadrantLabelFontSize?: number
  xAxisLabelFontSize?: number
  yAxisLabelFontSize?: number
  xAxisLabelPadding?: number
  yAxisLabelPadding?: number
  pointLabelFontSize?: number
  pointRadius?: number
  pointTextPadding?: number
  quadrantInternalBorderStrokeWidth?: number
  quadrantExternalBorderStrokeWidth?: number
  useMaxWidth?: boolean
}

const POSITIVE_FIELDS = [
  'chartWidth', 'chartHeight', 'titleFontSize', 'quadrantLabelFontSize',
  'xAxisLabelFontSize', 'yAxisLabelFontSize', 'pointLabelFontSize', 'pointRadius',
] as const

const NON_NEGATIVE_FIELDS = [
  'titlePadding', 'quadrantPadding', 'xAxisLabelPadding', 'yAxisLabelPadding',
  'pointTextPadding', 'quadrantInternalBorderStrokeWidth', 'quadrantExternalBorderStrokeWidth',
] as const

/** The values each `quadrantChart` key admits, read by the resolver and the
 * diagnostics alike: sizes and gaps no larger than a Scene can hold. */
export const QUADRANT_VALUE_RULES: Readonly<Record<string, ConfigValueRule>> = Object.fromEntries([
  ...POSITIVE_FIELDS.map(key => [key, positiveSpacing]),
  ...NON_NEGATIVE_FIELDS.map(key => [key, spacing]),
  ['useMaxWidth', boolean],
])

/**
 * Resolve the `quadrantChart` frontmatter/init-directive section into a typed
 * config. Non-numeric / out-of-domain values are dropped (the field stays
 * unconfigured) — mirroring the journey/xychart config normalizers.
 */
export function resolveQuadrantVisualConfig(
  frontmatter: MermaidFrontmatterMap = {},
): QuadrantVisualConfig {
  const section = getFrontmatterMap(frontmatter, ['quadrantChart']) ?? {}
  const config: QuadrantVisualConfig = {}

  for (const field of [...POSITIVE_FIELDS, ...NON_NEGATIVE_FIELDS]) {
    const value = configValue<number>(QUADRANT_VALUE_RULES, section, field)
    if (value !== undefined) config[field] = value
  }
  const useMaxWidth = configValue<boolean>(QUADRANT_VALUE_RULES, section, 'useMaxWidth')
  if (useMaxWidth !== undefined) config.useMaxWidth = useMaxWidth

  return config
}
