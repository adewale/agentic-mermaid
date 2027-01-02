import type { FamilyLayoutContext } from '../../../agent/family-registry.ts'
import { classStatementEnds, expandInlineNamespaceStatement, parseClassDrawing } from '../../../class/parser.ts'
import { memberToString } from '../../../class/text.ts'
import type { ClassDiagram, ClassMember } from '../../../class/types.ts'
import { withFrontmatterTitle } from '../../../mermaid-source.ts'
import type { InternalStyleFace } from '../../../scene/style-registry.ts'
import { withAccessibilityFields } from '../../../shared/accessibility-directives.ts'
import { type DisplayTextInput, prepareDisplayText, resolveLabelContent } from '../../../shared/display-text.ts'
import { assertClassDiagramWork } from '../../../shared/family-work-limits.ts'
import { withParserSource } from '../../../shared/parser-source.ts'
import { drawableLinkTarget } from '../../../output-security.ts'
import { checkAllClassLikeAuthoredStyles } from '../../../shared/style-props.ts'
import { FONT_SIZES, FONT_WEIGHTS, type RenderStyleDefaults, resolveRenderStyle, type ResolvedRenderStyle, STROKE_WIDTHS } from '../../../styles.ts'
import type { RenderOptions } from '../../../types.ts'
import { createIdentityTable } from '../../core/ids.ts'
import type { IdentityTable } from '../../core/tables.ts'
import { type PixelTextBlock, preparePixelText } from '../../../shared/prepared-text.ts'

export { classStatementEnds }

/** Class card metrics. The family's one set; the positioned path's copy in
 * src/class/layout.ts goes when the class family cuts over. */
export const CLASS_METRICS = {
  padding: 40,
  boxPadX: 8,
  headerBaseHeight: 32,
  annotationHeight: 16,
  memberRowHeight: 20,
  sectionPadY: 8,
  emptySectionHeight: 8,
  minWidth: 120,
  memberFontSize: 11,
  nodeSpacing: 40,
  layerSpacing: 60,
} as const

export const CLASS_STYLE: RenderStyleDefaults = {
  nodeLabelFontSize: FONT_SIZES.nodeLabel,
  edgeLabelFontSize: FONT_SIZES.edgeLabel,
  groupHeaderFontSize: FONT_SIZES.groupHeader,
  nodeLabelFontWeight: 700,
  edgeLabelFontWeight: FONT_WEIGHTS.edgeLabel,
  groupHeaderFontWeight: FONT_WEIGHTS.groupHeader,
  nodePaddingX: CLASS_METRICS.boxPadX,
  nodePaddingY: CLASS_METRICS.sectionPadY,
  nodeCornerRadius: 0,
  nodeLineWidth: STROKE_WIDTHS.outerBox,
  edgeLineWidth: STROKE_WIDTHS.connector,
  groupCornerRadius: 0,
  groupPaddingX: CLASS_METRICS.boxPadX,
  groupPaddingY: CLASS_METRICS.sectionPadY,
  groupLineWidth: STROKE_WIDTHS.outerBox,
}

/** One admitted class request: the typed body, its resolved style, its
 * prepared text and the request's identity table. Every later stage reads these. */
export interface ClassModel {
  diagram: ClassDiagram
  options: RenderOptions
  style: ResolvedRenderStyle
  styleFace?: Readonly<InternalStyleFace>
  paintBackendId?: string
  identities: IdentityTable
  /** Prepared text of diagram.classes, by diagram index. */
  classText: ClassCardText[]
  /** The drawn link of diagram.classes (drawableLinkTarget), by diagram index. */
  classLinks: Array<string | undefined>
  /** Prepared text of diagram.relationships, by diagram index. */
  relationText: ClassRelationText[]
  /** Prepared text of diagram.notes, by diagram index. */
  noteText: PixelTextBlock[]
  /** Identity rows of diagram.classes, by diagram index. */
  classOwners: number[]
  /** Identity rows of diagram.relationships, by diagram index. */
  relationOwners: number[]
}

/** Parse exactly as the class family's request does, then build the tables. */
export function admitClassModel(ctx: FamilyLayoutContext): ClassModel {
  const diagram = withFrontmatterTitle(withAccessibilityFields(withParserSource(ctx.source, () => (ctx.source.authoredFamilyLines ?? ctx.source.familyLines).flatMap(expandInlineNamespaceStatement), () => parseClassDrawing(ctx.source)), ctx.source.accessibility), ctx.source.frontmatter)
  checkAllClassLikeAuthoredStyles(diagram.classDefs, diagram.classes)
  assertClassDiagramWork(diagram)
  return classModel(diagram, ctx.renderOptions, ctx.source.originalText, ctx.styleFace, ctx.paintBackendId)
}

export function classModel(diagram: ClassDiagram, options: RenderOptions, source: string, styleFace?: Readonly<InternalStyleFace>, paintBackendId?: string): ClassModel {
  const identities = createIdentityTable(source)
  const classOwners = diagram.classes.map(cls => identities.intern({ id: cls.id, role: 'node' }))
  const relationOwners = diagram.relationships.map((rel, index) => identities.intern({ id: `relationship:${index}`, role: 'edge', from: identities.find(rel.from, 'node'), to: identities.find(rel.to, 'node') }))
  const style = resolveRenderStyle(options, CLASS_STYLE, styleFace)
  const cardinality = (text: string | undefined, content: Parameters<typeof resolveLabelContent>[1]): PixelTextBlock | undefined => text === undefined ? undefined
    : preparePixelText(resolveLabelContent(text, content), { fontSize: style.edgeLabelFontSize, fontWeight: style.edgeLabelFontWeight, letterSpacing: style.edgeLetterSpacing })
  return {
    diagram, options, styleFace, paintBackendId, identities, classOwners, relationOwners, style,
    classLinks: diagram.classes.map(cls => drawableLinkTarget(cls.href)),
    classText: diagram.classes.map(cls => ({
      label: roleText(style, resolveLabelContent(cls.label, cls.labelContent), 'node'),
      annotation: cls.annotation === undefined ? undefined : preparePixelText(literal(`<<${cls.annotation}>>`, true), { display: 'literal', fontSize: 10, fontWeight: 500 }),
      attributes: cls.attributes.map(memberBlock),
      methods: cls.methods.map(memberBlock),
    })),
    relationText: diagram.relationships.map(rel => ({
      label: rel.label === undefined ? undefined : roleText(style, resolveLabelContent(rel.label, rel.labelContent), 'edge'),
      from: cardinality(rel.fromCardinality, rel.fromCardinalityContent),
      to: cardinality(rel.toCardinality, rel.toCardinalityContent),
    })),
    noteText: diagram.notes.map(note => preparePixelText(resolveLabelContent(note.text, note.textContent), { fontSize: 12, fontWeight: 400 })),
  }
}

/** A class card's text. Prepared once when the model is built, under the
 * measurement profile the request installed around layout and drawing (a
 * custom textMeasurement included); sizing, placement, the positioned view
 * and drawing read these blocks. */
export interface ClassCardText { label: PixelTextBlock; annotation?: PixelTextBlock; attributes: PixelTextBlock[]; methods: PixelTextBlock[] }
/** A relationship's caption and endpoint cardinalities, where authored. */
export interface ClassRelationText { label?: PixelTextBlock; from?: PixelTextBlock; to?: PixelTextBlock }

function literal(text: string, italic = false): DisplayTextInput {
  const prepared = prepareDisplayText(text, 'literal')
  return italic ? { ...prepared, lines: prepared.lines.map(line => line.map(run => ({ ...run, italic: true }))) } : prepared
}
const memberBlock = (member: ClassMember): PixelTextBlock => preparePixelText(literal(memberToString(member), member.isAbstract), { display: 'literal', fontSize: CLASS_METRICS.memberFontSize, fontWeight: 400, monospace: true })

/** The measured block of a class title, relationship caption or namespace header. */
export function roleText(style: ResolvedRenderStyle, text: DisplayTextInput, role: 'node' | 'edge' | 'group', maxWidth?: number): PixelTextBlock {
  return role === 'node'
    ? preparePixelText(text, { transform: style.nodeTextTransform, fontSize: style.nodeLabelFontSize, fontWeight: style.nodeLabelFontWeight, letterSpacing: style.nodeLetterSpacing, maxWidth })
    : role === 'edge'
      ? preparePixelText(text, { transform: style.edgeTextTransform, fontSize: style.edgeLabelFontSize, fontWeight: style.edgeLabelFontWeight, letterSpacing: style.edgeLetterSpacing, maxWidth })
      : preparePixelText(text, { transform: style.groupTextTransform, fontSize: style.groupHeaderFontSize, fontWeight: style.groupHeaderFontWeight, letterSpacing: style.groupLetterSpacing, fontFamily: style.groupFont, maxWidth })
}

/** Measured card size: header, attribute and method compartments. */
export interface CardSize { width: number; height: number; headerHeight: number; attrHeight: number; methodHeight: number }

export function measureCards(model: ClassModel): CardSize[] {
  const { diagram, style } = model, M = CLASS_METRICS
  return diagram.classes.map((cls, index) => {
    const text = model.classText[index]!, label = text.label
    if (cls.isInterface) {
      const headerHeight = label.height + 2 * Math.max(16, style.nodePaddingY)
      return { width: label.width + 2 * Math.max(16, style.nodePaddingX), height: headerHeight, headerHeight, attrHeight: 0, methodHeight: 0 }
    }
    const headerBase = Math.max(M.headerBaseHeight, label.height + style.nodePaddingY * 2)
    const headerHeight = cls.annotation !== undefined ? headerBase + M.annotationHeight : headerBase
    const attrHeight = cls.attributes.length > 0 ? cls.attributes.length * M.memberRowHeight + style.nodePaddingY : M.emptySectionHeight
    const methodHeight = cls.methods.length > 0 ? cls.methods.length * M.memberRowHeight + style.nodePaddingY : M.emptySectionHeight
    const widest = (blocks: PixelTextBlock[]): number => {
      let width = 0
      for (const block of blocks) width = Math.max(width, block.width)
      return width
    }
    const width = Math.max(M.minWidth, Math.max(label.width, text.annotation?.width ?? 0) + style.nodePaddingX * 2, widest(text.attributes) + style.nodePaddingX * 2, widest(text.methods) + style.nodePaddingX * 2)
    return { width, height: headerHeight + attrHeight + methodHeight, headerHeight, attrHeight, methodHeight }
  })
}
