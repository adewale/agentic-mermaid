import type { FamilyLayoutContext } from '../../../agent/family-registry.ts'
import { classStatementEnds, expandInlineNamespaceStatement, parseClassDiagram } from '../../../class/parser.ts'
import { memberToString } from '../../../class/text.ts'
import type { ClassDiagram, ClassMember } from '../../../class/types.ts'
import { withFrontmatterTitle } from '../../../mermaid-source.ts'
import type { InternalStyleFace } from '../../../scene/style-registry.ts'
import { withAccessibilityFields } from '../../../shared/accessibility-directives.ts'
import { type DisplayTextInput, prepareDisplayText, resolveLabelContent } from '../../../shared/display-text.ts'
import { assertClassDiagramWork } from '../../../shared/family-work-limits.ts'
import { withParserSource } from '../../../shared/parser-source.ts'
import { checkAllClassLikeAuthoredStyles } from '../../../shared/style-props.ts'
import { FONT_SIZES, FONT_WEIGHTS, type RenderStyleDefaults, resolveRenderStyle, type ResolvedRenderStyle, STROKE_WIDTHS } from '../../../styles.ts'
import type { RenderOptions } from '../../../types.ts'
import { createIdentityTable } from '../../core/ids.ts'
import type { IdentityTable, MeasuredTextTable } from '../../core/tables.ts'
import { type PixelTextBlock, type PixelTextOptions, preparePixelText } from '../../../shared/prepared-text.ts'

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

/** One admitted class request: the typed body, its resolved style, and the
 * request's identity and measured-text tables. Every later stage reads these. */
export interface ClassModel {
  diagram: ClassDiagram
  options: RenderOptions
  style: ResolvedRenderStyle
  styleFace?: Readonly<InternalStyleFace>
  paintBackendId?: string
  identities: IdentityTable
  text: MeasuredTextTable<'px'>
  /** Identity rows of diagram.classes, by diagram index. */
  classOwners: number[]
  /** Identity rows of diagram.relationships, by diagram index. */
  relationOwners: number[]
}

/** Parse exactly as the class family's request does, then build the tables. */
export function admitClassModel(ctx: FamilyLayoutContext): ClassModel {
  const diagram = withFrontmatterTitle(withAccessibilityFields(withParserSource(ctx.source, () => ctx.source.familyLines.flatMap(expandInlineNamespaceStatement), () => parseClassDiagram(
    ctx.source.familyLines,
    ctx.source.authoredFamilyLines ?? ctx.source.familyLines,
  )), ctx.source.accessibility), ctx.source.frontmatter)
  checkAllClassLikeAuthoredStyles(diagram.classDefs, diagram.classes)
  assertClassDiagramWork(diagram)
  return classModel(diagram, ctx.renderOptions, ctx.source.originalText, ctx.styleFace, ctx.paintBackendId)
}

export function classModel(diagram: ClassDiagram, options: RenderOptions, source: string, styleFace?: Readonly<InternalStyleFace>, paintBackendId?: string): ClassModel {
  const identities = createIdentityTable(source)
  const classOwners = diagram.classes.map(cls => identities.intern({ id: cls.id, role: 'node' }))
  const relationOwners = diagram.relationships.map((rel, index) => identities.intern({ id: `relationship:${index}`, role: 'edge', from: identities.find(rel.from, 'node'), to: identities.find(rel.to, 'node') }))
  return {
    diagram, options, styleFace, paintBackendId, identities, classOwners, relationOwners,
    style: resolveRenderStyle(options, CLASS_STYLE, styleFace),
    text: ambientTextTable(),
  }
}

/** The request's measured-text table. Class text is measured under the
 * measurement profile the request installed around layout and drawing (a
 * custom textMeasurement included), so this table measures in that context
 * rather than installing its own (createMeasuredTextTable would). Equal
 * input and options share one entry. */
function ambientTextTable(): MeasuredTextTable<'px'> {
  const entries: PixelTextBlock[] = [], index = new Map<string, number>()
  const field = (value: unknown): unknown => value === undefined ? ['undefined'] : typeof value === 'number' && !Number.isFinite(value) ? ['number', String(value)] : Object.is(value, -0) ? ['number', '-0'] : value
  return {
    unit: 'px',
    entries,
    measure(input, options: PixelTextOptions) {
      const key = JSON.stringify([input, ...[options.display, options.transform, options.fontSize, options.fontWeight, options.letterSpacing, options.maxWidth, options.safeFont, options.monospace, options.fontFamily].map(field)])
      let at = index.get(key)
      if (at === undefined) { at = entries.push(preparePixelText(input, options)) - 1; index.set(key, at) }
      return at
    },
  }
}

/** The measured block of a class title, relationship caption or namespace header. */
export function roleText(model: ClassModel, text: DisplayTextInput, role: 'node' | 'edge' | 'group', maxWidth?: number): PixelTextBlock {
  const style = model.style
  const options = role === 'node'
    ? { transform: style.nodeTextTransform, fontSize: style.nodeLabelFontSize, fontWeight: style.nodeLabelFontWeight, letterSpacing: style.nodeLetterSpacing, maxWidth }
    : role === 'edge'
      ? { transform: style.edgeTextTransform, fontSize: style.edgeLabelFontSize, fontWeight: style.edgeLabelFontWeight, letterSpacing: style.edgeLetterSpacing, maxWidth }
      : { transform: style.groupTextTransform, fontSize: style.groupHeaderFontSize, fontWeight: style.groupHeaderFontWeight, letterSpacing: style.groupLetterSpacing, fontFamily: style.groupFont, maxWidth }
  return model.text.entries[model.text.measure(text, options)]!
}

function literal(text: string, italic = false): DisplayTextInput {
  const prepared = prepareDisplayText(text, 'literal')
  return italic ? { ...prepared, lines: prepared.lines.map(line => line.map(run => ({ ...run, italic: true }))) } : prepared
}

export function memberText(model: ClassModel, member: ClassMember): PixelTextBlock {
  return model.text.entries[model.text.measure(literal(memberToString(member), member.isAbstract), { display: 'literal', fontSize: CLASS_METRICS.memberFontSize, fontWeight: 400, monospace: true })]!
}

export function annotationText(model: ClassModel, annotation: string): PixelTextBlock {
  return model.text.entries[model.text.measure(literal(`<<${annotation}>>`, true), { display: 'literal', fontSize: 10, fontWeight: 500 })]!
}

export function noteText(model: ClassModel, note: ClassDiagram['notes'][number]): PixelTextBlock {
  return model.text.entries[model.text.measure(resolveLabelContent(note.text, note.textContent), { fontSize: 12, fontWeight: 400 })]!
}

export function cardinalityText(model: ClassModel, text: DisplayTextInput): PixelTextBlock {
  const style = model.style
  return model.text.entries[model.text.measure(text, { fontSize: style.edgeLabelFontSize, fontWeight: style.edgeLabelFontWeight, letterSpacing: style.edgeLetterSpacing })]!
}

/** Measured card size: header, attribute and method compartments. */
export interface CardSize { width: number; height: number; headerHeight: number; attrHeight: number; methodHeight: number }

export function measureCards(model: ClassModel): CardSize[] {
  const { diagram, style } = model, M = CLASS_METRICS
  return diagram.classes.map(cls => {
    const label = roleText(model, resolveLabelContent(cls.label, cls.labelContent), 'node')
    if (cls.isInterface) {
      const headerHeight = label.height + 2 * Math.max(16, style.nodePaddingY)
      return { width: label.width + 2 * Math.max(16, style.nodePaddingX), height: headerHeight, headerHeight, attrHeight: 0, methodHeight: 0 }
    }
    const headerBase = Math.max(M.headerBaseHeight, label.height + style.nodePaddingY * 2)
    const headerHeight = cls.annotation !== undefined ? headerBase + M.annotationHeight : headerBase
    const attrHeight = cls.attributes.length > 0 ? cls.attributes.length * M.memberRowHeight + style.nodePaddingY : M.emptySectionHeight
    const methodHeight = cls.methods.length > 0 ? cls.methods.length * M.memberRowHeight + style.nodePaddingY : M.emptySectionHeight
    const annotationWidth = cls.annotation === undefined ? 0 : annotationText(model, cls.annotation).width
    const widest = (members: ClassMember[]): number => {
      let width = 0
      for (const member of members) width = Math.max(width, memberText(model, member).width)
      return width
    }
    const width = Math.max(M.minWidth, Math.max(label.width, annotationWidth) + style.nodePaddingX * 2, widest(cls.attributes) + style.nodePaddingX * 2, widest(cls.methods) + style.nodePaddingX * 2)
    return { width, height: headerHeight + attrHeight + methodHeight, headerHeight, attrHeight, methodHeight }
  })
}
