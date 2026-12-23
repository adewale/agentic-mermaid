/**
 * ER text blocks, style defaults and request options, shared by the ER
 * renderer, the positioned view and Basalt's ER stages
 * (src/basalt/families/er), which lay the family out.
 */
import type { DisplayTextInput } from '../shared/display-text.ts'
import { preparePixelText, type PixelTextBlock } from '../shared/prepared-text.ts'
import type { ErAttribute, ErDiagram } from './types.ts'
import type { RenderOptions, Direction } from '../types.ts'
import type { MermaidFrontmatterMap } from '../mermaid-source.ts'
import { getFrontmatterScalar } from '../mermaid-source.ts'
import { FONT_SIZES, FONT_WEIGHTS, STROKE_WIDTHS } from '../styles.ts'
import type { RenderStyleDefaults, ResolvedRenderStyle } from '../styles.ts'
import { configSpacing } from '../shared/config-spacing.ts'
import { erCommentText } from './text.ts'
export { erRelationshipBlock } from './label-layout.ts'
export { erCommentText } from './text.ts'

/** ER box and attribute text constants */
const ER = {
  padding: 40,
  boxPadX: 14,
  headerHeight: 34,
  rowHeight: 22,
  minWidth: 140,
  attrFontSize: 11,
  attrFontWeight: 400,
  nodeSpacing: 70,
  layerSpacing: 90,
} as const

/** Shared by layout (sizing) and renderer (drawing) — keep it single-sourced. */
export const ER_STYLE_DEFAULTS: RenderStyleDefaults = {
  nodeLabelFontSize: FONT_SIZES.nodeLabel,
  edgeLabelFontSize: FONT_SIZES.edgeLabel,
  groupHeaderFontSize: FONT_SIZES.groupHeader,
  nodeLabelFontWeight: 700, // entity headers are drawn bold; measure them bold too
  edgeLabelFontWeight: FONT_WEIGHTS.edgeLabel,
  groupHeaderFontWeight: FONT_WEIGHTS.groupHeader,
  nodePaddingX: ER.boxPadX,
  nodePaddingY: 8,
  nodeCornerRadius: 0,
  nodeLineWidth: STROKE_WIDTHS.outerBox,
  edgeLineWidth: STROKE_WIDTHS.connector,
  groupCornerRadius: 0,
  groupPaddingX: ER.boxPadX,
  groupPaddingY: 8,
  groupLineWidth: STROKE_WIDTHS.outerBox,
}

/** Resolve only the source-owned direction. Request-boundary option
 * normalization is intentionally separate so layout never rewrites options. */
export function applyErFrontmatterDirection(
  diagram: ErDiagram,
  frontmatter: MermaidFrontmatterMap | undefined,
): ErDiagram {
  if (!frontmatter) return diagram
  const rawDirection = getFrontmatterScalar<string>(frontmatter, ['er', 'layoutDirection'])
  const layoutDirection = typeof rawDirection === 'string' && /^(TB|TD|BT|LR|RL)$/i.test(rawDirection)
    ? rawDirection.toUpperCase() as Direction
    : undefined
  return diagram.direction === undefined && layoutDirection !== undefined
    ? { ...diagram, direction: layoutDirection }
    : diagram
}

/** Fold ER spacing into the canonical request once. */
export function resolveErRenderOptions(
  frontmatter: MermaidFrontmatterMap | undefined,
  options: RenderOptions,
): RenderOptions {
  if (!frontmatter) return options
  const nodeSpacing = configSpacing(frontmatter, 'er', 'nodeSpacing')
  const rankSpacing = configSpacing(frontmatter, 'er', 'rankSpacing')
  return nodeSpacing === undefined && rankSpacing === undefined
    ? options
    : { ...options, nodeSpacing: options.nodeSpacing ?? nodeSpacing, layerSpacing: options.layerSpacing ?? rankSpacing }
}

export function erHeaderBlock(text: DisplayTextInput, style: ResolvedRenderStyle): PixelTextBlock {
  return preparePixelText(text, { transform: style.nodeTextTransform, fontSize: style.nodeLabelFontSize, fontWeight: style.nodeLabelFontWeight, letterSpacing: style.nodeLetterSpacing })
}

export function erGroupBlock(text: DisplayTextInput, style: ResolvedRenderStyle): PixelTextBlock {
  return preparePixelText(text, { transform: style.groupTextTransform, fontSize: style.groupHeaderFontSize, fontWeight: style.groupHeaderFontWeight, letterSpacing: style.groupLetterSpacing })
}



export function erAttributeBlocks(attr: ErAttribute) {
  const mono = { display: 'literal' as const, fontSize: ER.attrFontSize, fontWeight: ER.attrFontWeight, monospace: true }
  return {
    type: preparePixelText(attr.type, mono), name: preparePixelText(attr.name, mono),
    keys: preparePixelText(attr.keys.join(','), { display: 'literal', fontSize: 9, fontWeight: 600 }),
    ...(attr.comment ? { comment: preparePixelText(erCommentText(attr.comment, attr.commentContent), { display: 'literal', fontSize: ER.attrFontSize, fontWeight: 400 }) } : {}),
  }
}

export function erEmptyAttributeBlock(): PixelTextBlock {
  return preparePixelText('<i>(no attributes)</i>', { fontSize: ER.attrFontSize, fontWeight: ER.attrFontWeight })
}

/** Space between an attribute's name and its comment. */
export const ER_COMMENT_GAP = 12

/** Width of an entity's comment column (0 when no attribute has a comment):
 * Mermaid draws each attribute's comment in a column after its name. */
export function erCommentColumnWidth(attributes: readonly ErAttribute[]): number {
  const widths = attributes.map(attr => attr.comment ? erAttributeBlocks(attr).comment!.width : 0)
  const widest = Math.max(0, ...widths)
  return widest > 0 ? widest + ER_COMMENT_GAP : 0
}
