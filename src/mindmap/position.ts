import { layoutMindmap, withMindmapTitle } from './layout.ts'
import type { MindmapDiagram, PositionedMindmapDiagram } from './types.ts'
import type { ResolvedRenderStyle } from '../styles.ts'
import { PAINT_MARGIN } from '../scene/paint-margin.ts'
import { configValue, positiveSpacing, spacing, type ConfigValueRule } from '../shared/config-value-rules.ts'

export interface MindmapPositionConfig {
  padding?: number
  maxNodeWidth?: number
  layout: 'radial' | 'tidy-tree'
}

/** The `mindmap` keys this renderer reads, and the values it admits; its
 * diagnostics read the same table. */
export const MINDMAP_VALUE_RULES: Readonly<Record<string, ConfigValueRule>> = { padding: spacing, maxNodeWidth: positiveSpacing }

export function resolveMindmapPositionConfig(raw: unknown, authoredLayout: unknown): MindmapPositionConfig {
  const options: MindmapPositionConfig = { layout: authoredLayout === 'tidy-tree' ? 'tidy-tree' : 'radial' }
  const padding = configValue<number>(MINDMAP_VALUE_RULES, raw, 'padding')
  const maxNodeWidth = configValue<number>(MINDMAP_VALUE_RULES, raw, 'maxNodeWidth')
  if (padding !== undefined) options.padding = Math.max(PAINT_MARGIN, padding)
  if (maxNodeWidth !== undefined) options.maxNodeWidth = maxNodeWidth
  return options
}

/** Lay out the map; a titled map (frontmatter `title:`) gets its title band,
 * measured with the style's group text case and tracking when one is given. */
export function positionMindmap(
  body: MindmapDiagram,
  config: MindmapPositionConfig,
  titleStyle: Pick<ResolvedRenderStyle, 'groupTextTransform' | 'groupLetterSpacing'> & Partial<Pick<ResolvedRenderStyle, 'nodeTextTransform' | 'nodeLetterSpacing' | 'nodeLabelFontSize' | 'nodeLabelFontWeight'>> = { groupLetterSpacing: 0 },
): PositionedMindmapDiagram {
  return withMindmapTitle(layoutMindmap(body, { ...config, textStyle: titleStyle }), body.title, titleStyle, config)
}
