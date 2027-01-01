/** The er family's admitted request on Basalt: the typed body parsed exactly
 * as the er layout hook parses it, its resolved style and the request's
 * identity table. Every later stage reads this model. */
import type { FamilyLayoutContext } from '../../../agent/family-registry.ts'
import { applyErFrontmatterDirection } from '../../../er/config.ts'
import { parseErDiagram } from '../../../er/parser.ts'
import type { ErDiagram, ErGroup, PositionedErGroup } from '../../../er/types.ts'
import { withFrontmatterTitle } from '../../../mermaid-source.ts'
import type { InternalStyleFace } from '../../../scene/style-registry.ts'
import { withAccessibilityFields } from '../../../shared/accessibility-directives.ts'
import { graphClassNames } from '../../../shared/graph-classes.ts'
import { assertErDiagramWork } from '../../../shared/family-work-limits.ts'
import { withParserSource } from '../../../shared/parser-source.ts'
import { checkAllClassLikeAuthoredStyles } from '../../../shared/style-props.ts'
import { FONT_SIZES, FONT_WEIGHTS, type RenderStyleDefaults, resolveRenderStyle, type ResolvedRenderStyle, STROKE_WIDTHS } from '../../../styles.ts'
import type { RenderOptions } from '../../../types.ts'
import { createIdentityTable } from '../../core/ids.ts'
import type { IdentityTable } from '../../core/tables.ts'
import { erBorderWidth } from './ink.ts'
import { authoredFamilySource } from '../../../shared/family-parser-lines.ts'

/** Entity table metrics: the family's one set. */
export const ER_METRICS = {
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

export const ER_STYLE: RenderStyleDefaults = {
  nodeLabelFontSize: FONT_SIZES.nodeLabel,
  edgeLabelFontSize: FONT_SIZES.edgeLabel,
  groupHeaderFontSize: FONT_SIZES.groupHeader,
  nodeLabelFontWeight: 700,
  edgeLabelFontWeight: FONT_WEIGHTS.edgeLabel,
  groupHeaderFontWeight: FONT_WEIGHTS.groupHeader,
  nodePaddingX: ER_METRICS.boxPadX,
  nodePaddingY: 8,
  nodeCornerRadius: 0,
  nodeLineWidth: STROKE_WIDTHS.outerBox,
  edgeLineWidth: STROKE_WIDTHS.connector,
  groupCornerRadius: 0,
  groupPaddingX: ER_METRICS.boxPadX,
  groupPaddingY: 8,
  groupLineWidth: STROKE_WIDTHS.outerBox,
}

type FramePaint = Pick<PositionedErGroup, 'inlineStyle' | 'borderWidth'>

/** A frame's classes under its `style`. As in Mermaid, `classDef default`
 * styles cards alone. */
function framePaintOf(diagram: ErDiagram, group: ErGroup): FramePaint {
  const inlineStyle: Record<string, string> = {}
  for (const name of graphClassNames(group.className)) Object.assign(inlineStyle, diagram.classDefs.get(name))
  Object.assign(inlineStyle, group.inlineStyle)
  return { ...(Object.keys(inlineStyle).length > 0 ? { inlineStyle } : {}), borderWidth: erBorderWidth(inlineStyle, 1.5) }
}

/** One admitted er request: the typed body, its resolved style and the
 * request's identity table. */
export interface ErModel {
  diagram: ErDiagram
  options: RenderOptions
  style: ResolvedRenderStyle
  styleFace?: Readonly<InternalStyleFace>
  /** Each frame's authored paint and its border's width, by subgraph id. */
  framePaint: ReadonlyMap<string, FramePaint>
  identities: IdentityTable
  /** Identity rows of diagram.entities, by diagram index. */
  entityOwners: number[]
  /** Identity rows of diagram.groups, by diagram index. */
  groupOwners: number[]
  /** Identity rows of diagram.relationships, by diagram index. */
  relationOwners: number[]
}

/** Parse exactly as the er family's request does, then build the model. */
export function admitErModel(ctx: FamilyLayoutContext): ErModel {
  const diagram = withFrontmatterTitle(applyErFrontmatterDirection(
    withAccessibilityFields(withParserSource(ctx.source, () => authoredFamilySource(ctx.source).familyLines, () => parseErDiagram(authoredFamilySource(ctx.source).familyLines)), ctx.source.accessibility),
    ctx.source.frontmatter,
  ), ctx.source.frontmatter)
  checkAllClassLikeAuthoredStyles(diagram.classDefs, diagram.entities, diagram.groups)
  return erModel(diagram, ctx.renderOptions, ctx.source.originalText, ctx.styleFace)
}

export function erModel(diagram: ErDiagram, options: RenderOptions, source: string, styleFace?: Readonly<InternalStyleFace>): ErModel {
  assertErDiagramWork(diagram)
  const identities = createIdentityTable(source)
  const entityOwners = diagram.entities.map(entity => identities.intern({ id: entity.id, role: 'node' }))
  const groupOwners = diagram.groups.map(group => identities.intern({ id: group.id, role: 'group' }))
  const endpoint = (id: string) => identities.find(id, 'node') ?? identities.find(id, 'group')
  const relationOwners = diagram.relationships.map((rel, index) => identities.intern({ id: `relationship:${index}`, role: 'edge', from: endpoint(rel.entity1), to: endpoint(rel.entity2) }))
  const framePaint = new Map(diagram.groups.map(group => [group.id, framePaintOf(diagram, group)]))
  return { diagram, options, styleFace, framePaint, identities, entityOwners, groupOwners, relationOwners, style: resolveRenderStyle(options, ER_STYLE, styleFace) }
}
