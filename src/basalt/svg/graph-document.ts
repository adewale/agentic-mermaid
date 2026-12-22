import { graphicalOutputSecurityPolicy, graphicalOutputSecurityMode, paintCertificationRefuses, renderedSvgDigest } from '../../shared/graphical-output.ts'
import type { OutputSecurityDiagnostic } from '../../output-security.ts'
import { resolvedRenderExecutionPlanOf } from '../../render-contract.ts'
import { assertFinalSvgByteBudget, deferFinalSvgPartsByteBudget, validateDirectSceneHeader } from '../../scene/scene-validation-core.ts'
import { certifyWrittenGraphPaint } from './paint-read.ts'
import { PaintLayoutCertificationError, type PaintLayoutCertification } from '../../scene/paint-certification.ts'
import { groupLanePathData, mapGroupLanePathProgram, type GroupLanePathProgram } from '../../scene/group-lane-path.ts'
import { rectangleFromSize } from '../../shared/rectangle.ts'
import { iconPathLiteral, type CuratedIconPath } from '../../shared/curated-icon-programs.ts'
import { collectNodePathLiteral, documentPathLiteral, squareHeaderPathLiteral, roundedHeaderPathLiteral, imageLandscapePathLiteral } from '../../scene/node-path-literals.ts'
import type { CommonHeaderSourceRead } from './common-header.ts'
import type { SemanticNodePathProgram } from '../../shape-outline.ts'
import { mapSemanticPathProgram, semanticPathData } from './semantic-path.ts'
import { topRoundedRectOperands } from '../../scene/svg-writer.ts'
import { decodeXML } from 'entities'
import { escapeAttr } from '../../multiline-utils.ts'
import { hasDomSvgIdentityRole } from '../../scene/identity.ts'
import { canonicalizeSceneNodeSerialization, indentLines } from '../../scene/serialization.ts'
import { safeCssPaint } from '../../shared/css-color.ts'
import { createGeometrySlab } from '../core/slab.ts'
import type { GeometryView } from '../core/geometry.ts'
import { rectangleFromEdges } from '../../shared/rectangle.ts'
import { formatSvgNumber, formatSvgNumericAttribute } from '../../shared/svg-number.ts'
import { sanitizeDisplayLines } from '../../shared/text-controls.ts'
import { scopeCss, createSvgStyleScopeHash, SVG_STYLE_SCOPE_PREFIX } from '../../svg-style-scope.ts'
import { createCommonPaletteCssResolver } from '../../theme.ts'
import { isRecordedGraphDocument, assertRecordedGraphSource, readRecordedGraphRequest, readRecordedGraphDrawingHeader, readRecordedGraphPaintWork, readRecordedGraphPaintProgram, readRecordedGraphEmissionWork, type GraphSourceEmissionWork, writeGraphConnectors, type GraphCreationPaintWork, type GraphSourcePaintProgram, type RecordedGraphDocument, type GraphWrapper, type DocumentNodePathRefs, type GraphCompoundOccurrence, type GraphCompoundChildCount, type WrittenGraphConnectors, type GraphLabelObligation } from './graph-connectors.ts'
import { ABSENT_OWN_SVG_PRESENTATION, type LeafPaint } from './leaves.ts'
import { graphSourceViewportPolicy, type GraphSourceViewportPolicy } from './viewport.ts'

export interface GraphDocumentOptions { readonly pageBackdrop?: boolean }
export interface GraphFinalOptions extends GraphDocumentOptions { readonly idPrefix?: string; readonly compact?: boolean; readonly title?: string; readonly description?: string }
type Chunk = Readonly<{ kind: 'plain' | 'text'; value: string }>
type GeometryContext = Readonly<{ identity: symbol; revision: number }>
export interface WrittenGraphWrapper {
  readonly ownAttributes: typeof ABSENT_OWN_SVG_PRESENTATION
  /** Source terminal status; this is not an emitted presentation attribute. */
  readonly sourceChannels?: Readonly<{ status: 'start' | 'end' }>
  readonly diagnosticIdentity: Readonly<{ id: string; role: string }>
  readonly declaredOwner: Readonly<{ index: number; id: string; role: string }>
  readonly publicIdentity?: Readonly<{ id: string; role: string }>
  /** Actually emitted closed wrapper fields, not computed CSS. */
  readonly presentation: Readonly<{ kind: GraphWrapper['kind']; className: string; icon?: Readonly<{ source: string; x: number; y: number; scale: number }>; image?: Readonly<{ source: string; width: string; height: string; pos: 't' | 'b'; constraint: 'on' | 'off' }>; label?: string; shape?: string; semanticShape?: string; href?: string; floatingNoteId?: string; parentId?: string; from?: string; to?: string; target?: string; side?: 'left' | 'right' }>
}
/** Immutable enclosing-wrapper chain avoids copying ancestors per occurrence. */
export interface GraphEmittedAncestor { readonly wrapper: WrittenGraphWrapper; readonly parent?: GraphEmittedAncestor }
export type GraphEmittedEvent = Readonly<{ order: number; source: GeometryContext; sourceBox?: number; sourceSolidFill?: true; ancestors?: GraphEmittedAncestor; compound?: GraphCompoundOccurrence; labelObligation?: GraphLabelObligation }> & (
  | Readonly<{ kind: 'open' | 'close'; wrapper: WrittenGraphWrapper }>
  | Readonly<{ kind: 'defs'; resourceIds: readonly string[] }>
  | Readonly<{ kind: 'backdrop'; width: number; height: number; fill: string }>
  | Readonly<{ kind: 'leaf' | 'connector' | 'surface'; operationIndex: number; observed: GeometryContext; written: boolean }>
)
export interface WrittenGraphSurface {
  readonly kind: 'line' | 'top-band' | 'circle' | 'ellipse' | 'polygon' | 'document-path' | 'semantic-path' | 'image-landscape' | 'curated-icon' | 'group-lane-path'
  readonly declaredOwner: number
  readonly sourceIndex: number
  /** Original semantic body in source geometry, distinct from written polygon operands. */
  readonly sourceBox?: number
  readonly diagnosticIdentity?: Readonly<{ id: string; role: string }>
  /** Source shape hint and compound occurrence indices, never DOM attributes. */
  readonly sourceSolidFill?: true
  readonly compound?: Readonly<{ childIndex: number; childCount: GraphCompoundChildCount }>
  readonly publicIdentity?: Readonly<{ id: string; role: string }>
  /** Post-format operands actually serialized, never recovered by parsing d. */
  readonly geometry: Readonly<{ kind: 'line'; x1: number; y1: number; x2: number; y2: number }> | Readonly<{ kind: 'top-band'; x: number; y: number; right: number; bottom: number; radius: number; topStart?: number; topEnd?: number; shoulderY?: number }>
    | Readonly<{ kind: 'circle'; cx: number; cy: number; r: number }> | Readonly<{ kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number }>
    | Readonly<{ kind: 'group-lane-path'; program: GroupLanePathProgram<number> }> | Readonly<{ kind: 'curated-icon'; program: CuratedIconPath; pose: number }> | Readonly<{ kind: 'polygon'; pointStart: number; pointCount: number; closed: true }> | DocumentNodePathRefs | Readonly<{ kind: 'image-landscape'; vertices: readonly [number, number, number, number, number] }> | Readonly<{ kind: 'semantic-path'; program: SemanticNodePathProgram<number> }>
  /** Document paths retain explicit command refs, never a fake polyline row. */
  readonly primitive?: Readonly<{ kind: 'box' | 'path' | 'ellipse'; index: number }>
  readonly paint: LeafPaint
  /** Actual written d operand for full-checker signatures/character charges; never parsed for geometry. */
  readonly pathData?: string
}
export interface GraphFinalDocumentContext {
  /** Actual shared style-builder argument; not installed/computed face proof. */
  readonly fontFamilyTemplate: string
  readonly styling: Readonly<{ kind: 'common-graph'; shadow: boolean; fontImport: boolean }>
  readonly root: Readonly<{ width: string; height: string; viewBox: string; style: string; className: string }>
  /** Character data exactly as emitted, including XML entity spelling. */
  readonly scopedCss: string
  readonly ownAttributes: typeof ABSENT_OWN_SVG_PRESENTATION
}
export interface WrittenGraphDocument {
  readonly svg: string
  readonly boundary: 'backend' | 'final'
  readonly components: WrittenGraphConnectors
  readonly source: WrittenGraphConnectors['source']
  readonly surfaces: readonly WrittenGraphSurface[]
  readonly emission: Readonly<{ identity: symbol; source: GeometryContext; document?: GraphFinalDocumentContext; leafGeometry: GeometryContext; connectorGeometry: GeometryContext; surfaceGeometry: GeometryView<'raw-pixel'>; tape: readonly GraphEmittedEvent[] }>
  readonly viewport: Readonly<{
    status: 'unverified'
    relation: 'fixed-unrepaired' | 'source-policy-unchanged' | 'source-policy-expanded'
    x: number; y: number; width: number; height: number
    /** Actual formatted original header, retained independently of expansion. */
    sourceFrame: Readonly<{ x: 0; y: 0; width: number; height: number }>
    /** Existing mixed header/shape/text envelope decision; not final observed ink evidence. */
    sourcePolicy?: GraphSourceViewportPolicy
  }>
  readonly limitations: readonly string[]
}
/** Actual pre-finishing root operands and character count from the shared
 * common-template program. This is source accounting, not computed paint. */
export type GraphSourceHeaderRead = CommonHeaderSourceRead
export interface ConstructedGraphPaintInputs {
  readonly recorded: RecordedGraphDocument
  readonly header: GraphSourceHeaderRead
  readonly creation: GraphCreationPaintWork
  readonly sourceEmission: GraphSourceEmissionWork
  readonly program: GraphSourcePaintProgram
}
export interface FinishedWrittenGraphSvg {
  readonly output: WrittenGraphDocument
  readonly svg: string
  readonly paint: PaintLayoutCertification
  readonly outputDigest: string
  readonly diagnostics: readonly Readonly<OutputSecurityDiagnostic>[]
}
interface GraphOutputEntry {
  readonly inputs: ConstructedGraphPaintInputs
  readonly finishing?: Readonly<GraphFinalOptions>
  readonly admitIntermediate?: () => void
  completion?: FinishedWrittenGraphSvg
}
const outputs = new WeakMap<object, GraphOutputEntry>()
export function isConstructedGraphSvg(value: unknown): value is WrittenGraphDocument { return value !== null && typeof value === 'object' && outputs.has(value) }
/** Reuse the existing output authority; symbols/revisions or a copied result
 * alone never authorize a source association. Reading also rejects a stale
 * borrowed slab after mutation or value-restoring rollback. */
export function readConstructedGraphPaintInputs(value: unknown): ConstructedGraphPaintInputs {
  const input = value && typeof value === 'object' ? outputs.get(value)?.inputs : undefined
  if (!input) throw new TypeError('Graph paint requires its authentic written document')
  assertRecordedGraphSource(input.recorded)
  return input
}

function commonHeader(recorded: RecordedGraphDocument, emitRoot: boolean) {
  const compiled = readRecordedGraphPaintProgram(recorded).header, header = compiled.source
  let root: string | undefined
  if (emitRoot) { root = ''; compiled.root(part => { root += part }) }
  return { root, style: compiled.style, header, attribute(name: 'xmlns' | 'width' | 'height' | 'viewBox' | 'style'): string {
    const field = header.attributes.find(attribute => attribute.name === name)
    if (!field) throw new TypeError('Common graph header lost its actual root attribute')
    return field.value
  } }
}

function writeWrapper(wrapper: GraphWrapper, recorded: RecordedGraphDocument, final: boolean): { svg: string; observation: WrittenGraphWrapper } {
  const kind = wrapper.kind
  const className = kind === 'edge-label' || kind === 'subgraph' || kind === 'concurrency-region' ? kind : wrapper.className!
  const pose = wrapper.icon?.box, boxes = recorded.geometry.boxes
  if (pose !== undefined && (boxes.owner[pose] !== wrapper.owner || boxes.role[pose] !== 'region')) throw new TypeError('Icon transform requires its current source pose')
  // The old backend group writes its raw source operands; the original
  // final finisher formats numeric attributes before hashing scoped CSS.
  const written = (value: number): number => final ? Number(formatSvgNumber(value)) : value
  const icon = wrapper.icon && pose !== undefined ? Object.freeze({ source: wrapper.icon.source, x: written(boxes.x[pose]!), y: written(boxes.y[pose]!), scale: written(boxes.width[pose]! / 24) }) : undefined
  const presentation = Object.freeze({ kind, className, ...(icon ? { icon } : {}), ...(wrapper.image ? { image: Object.freeze({ ...wrapper.image, width: String(wrapper.image.width), height: String(wrapper.image.height) }) } : {}),
    ...(wrapper.label !== undefined ? { label: sanitizeDisplayLines(wrapper.label) } : {}), ...(wrapper.shape !== undefined ? { shape: wrapper.shape } : {}), ...(wrapper.semanticShape ? { semanticShape: wrapper.semanticShape } : {}), ...(wrapper.href ? { href: wrapper.href } : {}), ...(wrapper.floatingNoteId !== undefined ? { floatingNoteId: wrapper.floatingNoteId } : {}), ...(wrapper.parentId ? { parentId: wrapper.parentId } : {}), ...(wrapper.from !== undefined ? { from: wrapper.from } : {}), ...(wrapper.to !== undefined ? { to: wrapper.to } : {}), ...(wrapper.target !== undefined ? { target: wrapper.target } : {}), ...(wrapper.side !== undefined ? { side: wrapper.side } : {}) })
  const publicIdentity = kind === 'edge-label' || kind === 'image' || kind === 'icon' ? undefined : Object.freeze({ id: wrapper.publicId!, role: kind === 'subgraph' || kind === 'concurrency-region' ? 'group' : kind })
  let svg: string
  if (kind === 'icon') {
    if (!icon) throw new TypeError('Missing source icon pose')
    svg = `<g class="flowchart-icon" data-icon="${escapeAttr(icon.source)}" transform="translate(${icon.x} ${icon.y}) scale(${icon.scale})">`
  } else if (kind === 'image') {
    if (!presentation.image) throw new TypeError('Missing actual image source metadata')
    const image = presentation.image
    svg = `<g class="flowchart-image-placeholder" data-image-src="${escapeAttr(image.source)}" data-image-width="${escapeAttr(image.width)}" data-image-height="${escapeAttr(image.height)}" data-image-pos="${image.pos}" data-image-constraint="${image.constraint}">`
  } else if (kind === 'edge-label') svg = `<g class="${presentation.className}" data-from="${escapeAttr(presentation.from!)}" data-to="${escapeAttr(presentation.to!)}" data-label="${escapeAttr(presentation.label!)}">`
  else if (kind === 'subgraph' || kind === 'concurrency-region') svg = `<g class="${presentation.className}" data-id="${escapeAttr(publicIdentity!.id)}"${kind === 'subgraph' ? ` data-region="subgraph" data-label="${escapeAttr(presentation.label!)}"` : ''}${presentation.parentId ? ` data-parent-id="${escapeAttr(presentation.parentId)}"` : ''} data-role="group">`
  else if (kind === 'note') svg = `<g class="${presentation.className}" data-id="${escapeAttr(publicIdentity!.id)}" data-target="${escapeAttr(presentation.target!)}" data-side="${presentation.side}" data-role="note">`
  else svg = `<g class="${presentation.className}" data-id="${escapeAttr(publicIdentity!.id)}" data-label="${escapeAttr(presentation.label!)}" data-shape="${escapeAttr(presentation.shape!)}"${presentation.semanticShape ? ` data-semantic-shape="${escapeAttr(presentation.semanticShape)}"` : ''}${presentation.href ? ` data-href="${escapeAttr(presentation.href)}" role="link" tabindex="0"` : ''}${presentation.floatingNoteId !== undefined ? ` data-floating-note-id="${escapeAttr(presentation.floatingNoteId)}"` : ''} data-role="${publicIdentity!.role}">`
  const owner = recorded.identities[wrapper.owner]!
  return { svg, observation: Object.freeze({ ownAttributes: ABSENT_OWN_SVG_PRESENTATION, ...(wrapper.sourceChannels ? { sourceChannels: wrapper.sourceChannels } : {}), diagnosticIdentity: Object.freeze({ id: wrapper.diagnosticId, role: kind === 'image' || kind === 'icon' ? 'icon' : owner.role }), declaredOwner: Object.freeze({ index: wrapper.owner, id: owner.id, role: owner.role }), ...(publicIdentity ? { publicIdentity } : {}), presentation }) }
}
function body(recorded: RecordedGraphDocument, final: boolean, prefix: string, backdrop: boolean) {
  assertRecordedGraphSource(recorded)
  if (!isRecordedGraphDocument(recorded)) throw new TypeError('Graph document writer requires its recorded drawing')
  const components = writeGraphConnectors(recorded, { idPrefix: prefix, boundary: final ? 'final' : 'backend' })
  const palette = createCommonPaletteCssResolver(recorded.colors), chunks: Chunk[] = []
  const surfaces: WrittenGraphSurface[] = [], tape: GraphEmittedEvent[] = []
  const identities = { source: '', entries: recorded.identities, find: () => undefined, intern: (): never => { throw new Error('Written graph owners are fixed') } }
  const surfaceSlab = createGeometrySlab('raw-pixel', identities)
  const source = components.source
  const leafGeometry = Object.freeze({ identity: components.labelLeaves!.observation.geometry.identity, revision: components.labelLeaves!.observation.geometry.revision })
  const connectorGeometry = Object.freeze({ identity: components.observation.geometry.identity, revision: components.observation.geometry.revision })
  // Bound once after emission, before any output escapes; all entries refer to
  // the same final immutable surface snapshot revision.
  const surfaceContext = { identity: surfaceSlab.identity, revision: 0 }
  let ancestors: GraphEmittedAncestor | undefined
  const plain = (value: string): void => { chunks.push({ kind: 'plain', value }) }
  const attribute = (name: string, value: string | number, observed?: (value: string) => void): string => {
    if (final && (name === 'fill' || name === 'stroke')) { value = palette.attribute(String(value)) ?? value; if (safeCssPaint(String(value)) === undefined) throw new TypeError('Unsafe resolved graph paint') }
    const written = typeof value === 'number' ? formatSvgNumber(value) : formatSvgNumericAttribute(name, value)
    observed?.(written)
    return ` ${name}="${escapeAttr(written)}"`
  }
  if (backdrop && !recorded.header.transparent) {
    const width = Number(formatSvgNumber(recorded.header.width)), height = Number(formatSvgNumber(recorded.header.height)), fill = final ? palette.attribute('var(--bg)') ?? 'var(--bg)' : 'var(--bg)'
    plain(`\n<rect width="${width}" height="${height}" fill="${escapeAttr(fill)}" data-backdrop="page" />`)
    tape.push(Object.freeze({ kind: 'backdrop', order: tape.length, source, width, height, fill }))
  }
  for (const event of recorded.events) {
    if (!event.inline) plain('\n' + ' '.repeat(event.indent))
    if (event.kind === 'open') {
      const written = writeWrapper(event.wrapper, recorded, final); plain(written.svg)
      tape.push(Object.freeze({ kind: 'open', order: tape.length, source, ...(ancestors ? { ancestors } : {}), wrapper: written.observation }))
      ancestors = Object.freeze({ wrapper: written.observation, ...(ancestors ? { parent: ancestors } : {}) })
      continue
    }
    if (event.kind === 'close') {
      if (!ancestors) throw new TypeError('Graph writer closed no active wrapper')
      const current = ancestors; ancestors = current.parent
      plain('</g>'); tape.push(Object.freeze({ kind: 'close', order: tape.length, source, ...(ancestors ? { ancestors } : {}), wrapper: current.wrapper })); continue
    }
    if (event.kind === 'defs') {
      plain(indentLines(components.definitions, event.indent).slice(event.indent)); tape.push(Object.freeze({ kind: 'defs', order: tape.length, source, resourceIds: components.observation.resourceIds })); continue
    }
    if (event.kind === 'connector') {
      const index = event.noteLeader ? recorded.operations.length + event.index : event.index
      plain(indentLines(components.connectors[index]!, event.indent).slice(event.indent))
      tape.push(Object.freeze({ kind: 'connector', order: tape.length, source, ...(event.sourceBox !== undefined ? { sourceBox: event.sourceBox } : {}), ...(ancestors ? { ancestors } : {}), operationIndex: index, observed: connectorGeometry, written: components.observation.operations[index]!.written })); continue
    }
    if (event.kind === 'leaf') {
      chunks.push({ kind: recorded.labelList.operations[event.index]!.kind === 'prepared-text' ? 'text' : 'plain', value: indentLines(components.labelLeaves!.leaves[event.index]!, event.indent).slice(event.indent) })
      tape.push(Object.freeze({ kind: 'leaf', order: tape.length, source, ...(event.sourceBox !== undefined ? { sourceBox: event.sourceBox } : {}), ...(event.sourceSolidFill ? { sourceSolidFill: true as const } : {}), ...(ancestors ? { ancestors } : {}), operationIndex: event.index, observed: leafGeometry, written: true, ...(event.compound ? { compound: event.compound } : {}), ...(event.labelObligation ? { labelObligation: event.labelObligation } : {}) })); continue
    }
    const op = recorded.surfaces[event.index]!, view = recorded.geometry
    const n = (value: number): number => Number(formatSvgNumber(value))
    let geometry: string, tag: string, facts: WrittenGraphSurface['geometry'], primitive: WrittenGraphSurface['primitive'], pathData: string | undefined
    if (op.kind === 'circle' || op.kind === 'ellipse') {
      tag = op.kind
      const ellipse = view.ellipses
      if (ellipse.owner[op.ellipse] !== op.owner || op.kind === 'circle' && ellipse.rx[op.ellipse] !== ellipse.ry[op.ellipse]) throw new TypeError('Invalid owner-bound circle or ellipse')
      const cx = n(ellipse.cx[op.ellipse]!), cy = n(ellipse.cy[op.ellipse]!), rx = n(ellipse.rx[op.ellipse]!), ry = n(ellipse.ry[op.ellipse]!)
      geometry = attribute('cx', cx) + attribute('cy', cy)
      if (op.kind === 'circle') { geometry += attribute('r', rx); facts = Object.freeze({ kind: 'circle', cx, cy, r: rx }) }
      else { geometry += attribute('rx', rx) + attribute('ry', ry); facts = Object.freeze({ kind: 'ellipse', cx, cy, rx, ry }) }
      primitive = Object.freeze({ kind: 'ellipse', index: surfaceSlab.appendEllipse({ owner: op.owner, cx, cy, rx, ry }) })
    } else if (op.kind === 'polygon') {
      tag = 'polygon'
      const start = view.paths.pointStart[op.path]!, count = view.paths.pointCount[op.path]!
      if (view.paths.owner[op.path] !== op.owner || count < 3) throw new TypeError('Invalid owner-bound polygon span')
      const pointStart = surfaceSlab.points.x.length, values: string[] = []
      for (let at = start; at < start + count; at++) {
        if (view.points.owner[at] !== op.owner || view.points.active[at] !== 1 || view.points.role[at] !== 'shape-vertex') throw new TypeError('Polygon requires current owner-bound shape vertices')
        const x = n(view.points.x[at]!), y = n(view.points.y[at]!)
        values.push(`${x},${y}`); surfaceSlab.appendPoint({ owner: op.owner, role: 'shape-vertex', x, y })
      }
      geometry = attribute('points', values.join(' '))
      facts = Object.freeze({ kind: 'polygon', pointStart, pointCount: count, closed: true })
      primitive = Object.freeze({ kind: 'path', index: surfaceSlab.appendPath({ owner: op.owner, pointStart, pointCount: count }) })
    } else if (op.kind === 'line') {
      tag = 'line'
      facts = Object.freeze({ kind: 'line', x1: n(view.points.x[op.start]!), y1: n(view.points.y[op.start]!), x2: n(view.points.x[op.end]!), y2: n(view.points.y[op.end]!) })
      geometry = attribute('x1', facts.x1) + attribute('y1', facts.y1) + attribute('x2', facts.x2) + attribute('y2', facts.y2)
      const role = view.points.role[op.start]
      if ((role !== 'route' && role !== 'shape-vertex') || view.points.role[op.end] !== role || view.points.owner[op.start] !== op.owner || view.points.owner[op.end] !== op.owner || view.points.active[op.start] !== 1 || view.points.active[op.end] !== 1) throw new TypeError('Invalid current owner-bound shape line')
      const start = surfaceSlab.appendPoint({ owner: op.owner, role, x: facts.x1, y: facts.y1 })
      surfaceSlab.appendPoint({ owner: op.owner, role, x: facts.x2, y: facts.y2 })
      primitive = Object.freeze({ kind: 'path', index: surfaceSlab.appendPath({ owner: op.owner, pointStart: start, pointCount: 2 }) })
    } else if (op.kind === 'group-lane-path') {
      tag = 'path'
      const frame = (at: number) => {
        const boxes = view.boxes
        if (boxes.owner[at] !== op.owner || boxes.role[at] !== 'group') throw new TypeError('Lane path requires its current owner-bound group frame')
        return { x: boxes.x[at]!, y: boxes.y[at]!, width: boxes.width[at]!, height: boxes.height[at]!, right: boxes.right[at]!, bottom: boxes.bottom[at]! }
      }
      // These existing templates interpolate raw Float64 operands, unlike
      // ordinary numeric attributes. Keep the actual written boundary.
      pathData = groupLanePathData(mapGroupLanePathProgram(op.program, frame, frame))
      geometry = attribute('d', pathData, value => { pathData = value })
      const observe = (at: number): number => surfaceSlab.appendBox({ owner: op.owner, role: 'group', ...frame(at) })
      facts = Object.freeze({ kind: 'group-lane-path', program: mapGroupLanePathProgram(op.program, observe, observe) })
    } else if (op.kind === 'curated-icon') {
      tag = 'path'
      const boxes = view.boxes, pose = op.pose
      if (boxes.owner[pose] !== op.owner || boxes.role[pose] !== 'region') throw new TypeError('Curated artwork requires its current source pose')
      const writtenPose = surfaceSlab.appendBox({ owner: op.owner, role: 'region', ...rectangleFromSize(boxes.x[pose]!, boxes.y[pose]!, boxes.width[pose]!, boxes.height[pose]!) })
      geometry = attribute('d', iconPathLiteral(op.program), value => { pathData = value })
      facts = Object.freeze({ kind: 'curated-icon', program: op.program, pose: writtenPose }); primitive = undefined
    } else if (op.kind === 'image-landscape') {
      tag = 'path'
      const point = (at: number): number => {
        if (view.points.owner[at] !== op.owner || view.points.role[at] !== 'shape-vertex' || view.points.active[at] !== 1) throw new TypeError('Image landscape requires actual owner-bound vertices')
        return surfaceSlab.appendPoint({ owner: op.owner, role: 'shape-vertex', x: n(view.points.x[at]!), y: n(view.points.y[at]!) })
      }
      const vertices = Object.freeze([point(op.vertices[0]), point(op.vertices[1]), point(op.vertices[2]), point(op.vertices[3]), point(op.vertices[4])] as const)
      const coordinates = (at: number) => ({ x: surfaceSlab.points.x[at]!, y: surfaceSlab.points.y[at]! })
      const a = coordinates(vertices[0]), b = coordinates(vertices[1]), c = coordinates(vertices[2]), d = coordinates(vertices[3]), e = coordinates(vertices[4])
      geometry = attribute('d', collectNodePathLiteral(write => imageLandscapePathLiteral(write, String, a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y, e.x, e.y)), value => { pathData = value })
      facts = Object.freeze({ kind: 'image-landscape', vertices }); primitive = undefined
    } else if (op.kind === 'semantic-path') {
      tag = 'path'
      const emitted = (index: number, role: 'shape-vertex' | 'curve-control'): number => {
        if (view.points.owner[index] !== op.owner || view.points.active[index] !== 1 || view.points.role[index] !== role) throw new TypeError('Semantic path requires current owner-bound vertices and controls')
        return surfaceSlab.appendPoint({ owner: op.owner, role, x: n(view.points.x[index]!), y: n(view.points.y[index]!) })
      }
      const program = mapSemanticPathProgram(op.program, index => emitted(index, 'shape-vertex'), index => emitted(index, 'curve-control'), n)
      const read = (index: number) => ({ x: surfaceSlab.points.x[index]!, y: surfaceSlab.points.y[index]! })
      geometry = attribute('d', semanticPathData(mapSemanticPathProgram(program, read, read), formatSvgNumber), value => { pathData = value })
      facts = Object.freeze({ kind: 'semantic-path', program })
      primitive = undefined
    } else if (op.kind === 'document-path') {
      tag = 'path'
      const emittedPoint = (index: number, role: 'shape-vertex' | 'curve-control') => {
        if (view.points.owner[index] !== op.owner || view.points.active[index] !== 1 || view.points.role[index] !== role) throw new TypeError('Document path requires current owner-bound vertices and controls')
        const x = n(view.points.x[index]!), y = n(view.points.y[index]!)
        return { index: surfaceSlab.appendPoint({ owner: op.owner, role, x, y }), x, y }
      }
      const start = emittedPoint(op.start, 'shape-vertex'), topRight = emittedPoint(op.topRight, 'shape-vertex'), shoulder = emittedPoint(op.rightShoulder, 'shape-vertex'), firstControl = emittedPoint(op.firstControl, 'curve-control'), middle = emittedPoint(op.middle, 'shape-vertex'), secondControl = emittedPoint(op.secondControl, 'curve-control'), left = emittedPoint(op.leftShoulder, 'shape-vertex')
      if (topRight.y !== start.y || shoulder.x !== topRight.x || middle.y !== shoulder.y || left.x !== start.x || left.y !== shoulder.y) throw new TypeError('Document path points disagree with its fixed H/V/Q commands')
      const d = collectNodePathLiteral(write => documentPathLiteral(write, formatSvgNumber, start.x, start.y, topRight.x, shoulder.y, firstControl.x, firstControl.y, middle.x, middle.y, secondControl.x, secondControl.y, left.x, left.y))
      geometry = attribute('d', d, value => { pathData = value })
      facts = Object.freeze({ kind: 'document-path', start: start.index, topRight: topRight.index, rightShoulder: shoulder.index, firstControl: firstControl.index, middle: middle.index, secondControl: secondControl.index, leftShoulder: left.index })
      // The explicit command refs are the geometry. No polyline/ink envelope is
      // fabricated for the controls, and no broadphase bound is certified.
      primitive = undefined
    } else if (op.kind === 'top-band') {
      tag = 'path'
      const p = topRoundedRectOperands(view.boxes.x[op.box]!, view.boxes.y[op.box]!, view.boxes.width[op.box]!, view.boxes.height[op.box]!, op.radius), { x, y, r } = p
      const common = { x: n(x), y: n(y), right: n(p.right), bottom: n(p.bottom), radius: n(r) }
      const rounded = r > 0 ? { topStart: n(p.topStart), topEnd: n(p.topEnd), shoulderY: n(p.shoulderY) } : undefined
      facts = Object.freeze({ kind: 'top-band', ...common, ...rounded })
      const d = collectNodePathLiteral(write => {
        if (r === 0) squareHeaderPathLiteral(write, formatSvgNumber, common.x, common.y, common.right, common.bottom)
        else {
          if (!rounded) throw new TypeError('Top-header path requires its actual rounded operands')
          roundedHeaderPathLiteral(write, formatSvgNumber, common.x, common.y, common.right, common.bottom, common.radius, rounded.topStart, rounded.topEnd, rounded.shoulderY)
        }
      })
      geometry = attribute('d', d, value => { pathData = value })
      primitive = Object.freeze({ kind: 'box', index: surfaceSlab.appendBox({ owner: op.owner, role: 'group', ...rectangleFromEdges(facts.x, facts.y, facts.right, facts.bottom) }) })
    } else throw new TypeError('Unsupported graph surface')
    let attrs = op.className ? attribute('class', op.className) : ''
    attrs += geometry
    const writtenPaint: { fill?: string; stroke?: string; strokeWidth?: string; strokeDasharray?: string } = {}
    for (const [key, name] of [['fill', 'fill'], ['stroke', 'stroke'], ['strokeWidth', 'stroke-width'], ['strokeDasharray', 'stroke-dasharray']] as const) {
      const value = op.paint[key]
      if (value !== undefined) { attrs += attribute(name, value); writtenPaint[key] = formatSvgNumericAttribute(name, final && (key === 'fill' || key === 'stroke') ? palette.attribute(value) ?? value : value) }
    }
    const identity = op.identity !== undefined ? recorded.identities[op.identity]! : undefined
    const publicIdentity = identity && hasDomSvgIdentityRole(identity.role) ? Object.freeze({ id: identity.id, role: identity.role }) : undefined
    if (publicIdentity) attrs += attribute('data-id', publicIdentity.id) + attribute('data-role', publicIdentity.role)
    plain(`<${tag}${attrs} />`)
    surfaces.push(Object.freeze({ kind: op.kind, declaredOwner: op.owner, sourceIndex: event.index, ...(op.sourceBox !== undefined ? { sourceBox: op.sourceBox } : {}), ...(op.diagnosticIdentity ? { diagnosticIdentity: op.diagnosticIdentity } : identity ? { diagnosticIdentity: Object.freeze({ id: identity.id, role: identity.role }) } : {}), ...(op.sourceSolidFill ? { sourceSolidFill: true as const } : {}), ...(op.compound ? { compound: op.compound } : {}), ...(publicIdentity ? { publicIdentity } : {}), geometry: facts, ...(pathData !== undefined ? { pathData } : {}), ...(primitive ? { primitive } : {}), paint: Object.freeze(writtenPaint) }))
    tape.push(Object.freeze({ kind: 'surface', order: tape.length, source, ...(event.sourceBox !== undefined ? { sourceBox: event.sourceBox } : {}), ...(event.sourceSolidFill ? { sourceSolidFill: true as const } : {}), ...(ancestors ? { ancestors } : {}), operationIndex: surfaces.length - 1, observed: surfaceContext, written: true, ...(event.compound ? { compound: event.compound } : {}) }))
  }
  if (ancestors) throw new TypeError('Graph writer retained an unclosed wrapper')
  plain('\n</svg>')
  surfaceContext.revision = surfaceSlab.revision; Object.freeze(surfaceContext)
  return { components, chunks, surfaces: Object.freeze(surfaces), final,
    emission: Object.freeze({ identity: Symbol('graph document emission'), source, leafGeometry, connectorGeometry, surfaceGeometry: surfaceSlab.snapshot(), tape: Object.freeze(tape) }) }
}
function result(recorded: RecordedGraphDocument, svg: string, output: ReturnType<typeof body>, header: GraphSourceHeaderRead, document?: GraphFinalDocumentContext, policy?: GraphSourceViewportPolicy, finishing?: GraphFinalOptions, admitIntermediate?: () => void): WrittenGraphDocument {
  assertRecordedGraphSource(recorded)
  const written = Object.freeze({ svg, components: output.components, boundary: output.final ? 'final' as const : 'backend' as const, source: output.components.source, surfaces: output.surfaces, emission: document ? Object.freeze({ ...output.emission, document }) : output.emission,
    viewport: Object.freeze({ status: 'unverified' as const,
      relation: policy ? policy.expanded ? 'source-policy-expanded' as const : 'source-policy-unchanged' as const : 'fixed-unrepaired' as const,
      x: policy ? Number(formatSvgNumber(policy.viewport.x)) : 0, y: policy ? Number(formatSvgNumber(policy.viewport.y)) : 0,
      width: Number(formatSvgNumber(policy?.viewport.width ?? recorded.header.width)), height: Number(formatSvgNumber(policy?.viewport.height ?? recorded.header.height)),
      sourceFrame: Object.freeze({ x: 0 as const, y: 0 as const, width: Number(formatSvgNumber(recorded.header.width)), height: Number(formatSvgNumber(recorded.header.height)) }),
      ...(policy ? { sourcePolicy: policy } : {}),
    }),
    limitations: Object.freeze(['Closed graph document subset; unsupported shapes/artwork refuse the entire request. No public selection or family cutover.', 'The existing viewport policy mixes written header/shapes with raw paint/text; it is not final glyph/shape/shadow ink or computed CSS proof. Unsupported drawing contexts keep a fixed/unrepaired viewport. Layout certification and final output-security admission remain unverified.']) })
  outputs.set(written, { inputs: Object.freeze({ recorded, header, creation: readRecordedGraphPaintWork(recorded), sourceEmission: readRecordedGraphEmissionWork(recorded, output.components), program: readRecordedGraphPaintProgram(recorded) }), ...(finishing ? { finishing: Object.freeze({ ...finishing }) } : {}), ...(admitIntermediate ? { admitIntermediate } : {}) })
  return written
}
/** Exact default backend document boundary for the admitted graph subset. */
export function writeGraphDocument(recorded: RecordedGraphDocument, options: GraphDocumentOptions = {}): WrittenGraphDocument {
  if (Object.keys(options).some(key => key !== 'pageBackdrop') || options.pageBackdrop !== undefined && typeof options.pageBackdrop !== 'boolean') throw new TypeError('Unsupported graph backend option')
  const output = body(recorded, false, '', options.pageBackdrop ?? false), common = commonHeader(recorded, true)
  if (common.root === undefined) throw new TypeError('Backend graph header was not emitted')
  const open = canonicalizeSceneNodeSerialization(common.root) + '\n' + common.style
  return result(recorded, open + output.chunks.map(chunk => chunk.value).join(''), output, common.header)
}
/** Static final construction, without old finishing scans or certificate reuse.
 * Its bounded unconnected source-envelope projection preserves the original
 * policy without importing an old certificate or inferring final ink. */
export function writeFinalGraphSvg(recorded: RecordedGraphDocument, options: GraphFinalOptions = {}): WrittenGraphDocument {
  if (Object.keys(options).some(key => !['idPrefix', 'compact', 'pageBackdrop', 'title', 'description'].includes(key))) throw new TypeError('Unsupported graph finishing option')
  // Capture only the values at the actual preexisting Get sites. A proxy's
  // data descriptors cannot attest what the serialization reads.
  const values = new Map<keyof GraphFinalOptions, unknown>()
  let stable = true
  const read = <K extends keyof GraphFinalOptions>(key: K): GraphFinalOptions[K] => {
    const value = options[key]
    if (values.has(key) && !Object.is(values.get(key), value)) stable = false
    else values.set(key, value)
    return value
  }
  const finishing = (): Readonly<GraphFinalOptions> | undefined => {
    const idPrefix = values.get('idPrefix'), compact = values.get('compact'), pageBackdrop = values.get('pageBackdrop'), title = values.get('title'), description = values.get('description')
    if (!stable || idPrefix !== undefined && typeof idPrefix !== 'string'
      || compact !== undefined && typeof compact !== 'boolean' || pageBackdrop !== undefined && typeof pageBackdrop !== 'boolean'
      || title !== undefined && typeof title !== 'string' || description !== undefined && typeof description !== 'string') return undefined
    return Object.freeze({ idPrefix, compact, pageBackdrop, title, description })
  }
  const prefix = read('idPrefix') ?? '', compact = read('compact') ?? false
  if (typeof prefix !== 'string' || prefix && !/^[A-Za-z0-9_.:-]+$/.test(prefix) || typeof compact !== 'boolean' || read('pageBackdrop') !== undefined && typeof read('pageBackdrop') !== 'boolean' || read('title') !== undefined && typeof read('title') !== 'string' || read('description') !== undefined && typeof read('description') !== 'string') throw new TypeError('Invalid graph finishing option')
  const output = body(recorded, true, prefix, read('pageBackdrop') ?? false), recipe = recorded.header, colors = createCommonPaletteCssResolver(recipe.colors)
  const policy = graphSourceViewportPolicy(recorded, output.components), common = commonHeader(recorded, false)
  const width = common.attribute('width'), height = common.attribute('height')
  const viewBox = policy ? [policy.viewport.x, policy.viewport.y, policy.viewport.width, policy.viewport.height].map(formatSvgNumber).join(' ') : common.attribute('viewBox')
  let css = colors.css(common.style.slice(7, -8))
  const shadowId = 'bm-shadow'.startsWith(prefix) ? 'bm-shadow' : prefix + 'bm-shadow'
  if (shadowId !== 'bm-shadow' && css.includes('url(#bm-shadow)')) css = escapeAttr(decodeXML(css.replace(/\r\n?/g, '\n')).replaceAll('url(#bm-shadow)', `url(#${shadowId})`))
  const rootStyle = colors.css(common.attribute('style'))
  let attrs = ` xmlns="${common.attribute('xmlns')}" width="${width}" height="${height}"`
  attrs += policy?.expanded ? ` style="${rootStyle}" viewBox="${viewBox}"` : ` viewBox="${viewBox}" style="${rootStyle}"`
  // Calls remain under the original truthiness Get; a later hostile Get can
  // still fail in the same sanitizer. Capture adds no guard or repeated Get.
  const text = (value: string | undefined): string => sanitizeDisplayLines(value!).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  let accessibility = ''
  if (read('title')) { attrs += ` role="img" aria-labelledby="${prefix}svg-title"`; accessibility += `<title id="${prefix}svg-title">${text(read('title'))}</title>` }
  if (read('description')) { if (!read('title')) attrs += ' role="img"'; attrs += ` aria-describedby="${prefix}svg-desc"`; accessibility += `<desc id="${prefix}svg-desc">${text(read('description'))}</desc>` }
  const hash = createSvgStyleScopeHash(); hash.append(`<svg${attrs}>${accessibility}\n<style>${css}</style>`)
  for (const chunk of output.chunks) hash.append(chunk.value)
  const scope = SVG_STYLE_SCOPE_PREFIX + hash.finish(), root = `<svg${attrs} class="${scope}">`, scopedCss = scopeCss(css, scope), style = `<style>${scopedCss}</style>`
  // This exact artifact exists before original compaction. Admit its actual
  // emission pieces even when the final compact artifact is much smaller.
  const admitIntermediate = deferFinalSvgPartsByteBudget((function* () {
    yield root; yield accessibility; yield '\n'; yield style
    for (const chunk of output.chunks) yield chunk.value
  })(), 'style-scoped SVG output')
  const document: GraphFinalDocumentContext = Object.freeze({ fontFamilyTemplate: recipe.font,
    styling: Object.freeze({ kind: 'common-graph', shadow: output.components.observation.resourceIds.includes(shadowId), fontImport: css.includes('@import ') }),
    root: Object.freeze({ width, height, viewBox, style: rootStyle, className: scope }), scopedCss, ownAttributes: ABSENT_OWN_SVG_PRESENTATION })
  if (!compact) return result(recorded, root + accessibility + '\n' + style + output.chunks.map(chunk => chunk.value).join(''), output, common.header, document, policy, finishing(), admitIntermediate)
  const chunks: string[] = [], structural = (value: string): string => value.replace(/>\s*\r?\n\s*</g, '><')
  let pending = root
  const protectedChunk = (value: string): void => { chunks.push(structural(pending), value); pending = '' }
  if (read('title')) protectedChunk(`<title id="${prefix}svg-title">${text(read('title'))}</title>`)
  if (read('description')) protectedChunk(`<desc id="${prefix}svg-desc">${text(read('description'))}</desc>`)
  pending += '\n'; protectedChunk(style)
  for (const chunk of output.chunks) { if (chunk.kind === 'text') protectedChunk(chunk.value); else pending += chunk.value }
  chunks.push(structural(pending))
  return result(recorded, chunks.join(''), output, common.header, document, policy, finishing(), admitIntermediate)
}

/** Finish only an authentic final direct output under its retained request.
 * This binds security/digest to the actual bytes; incomplete paint bindings
 * retain their unknown verdict and are never upgraded by this gate. */
export function finishWrittenGraphSvg(output: WrittenGraphDocument): FinishedWrittenGraphSvg {
  const input = readConstructedGraphPaintInputs(output), entry = outputs.get(output)
  if (!entry || output.boundary !== 'final' || !entry.finishing) throw new TypeError('Graph finishing requires its authentic final document')
  const request = readRecordedGraphRequest(input.recorded), options = entry.finishing
  if ((options.idPrefix ?? '') !== (request.renderOptions.idPrefix ?? '')
    || (options.compact ?? false) !== (request.renderOptions.compact ?? false)
    || (options.pageBackdrop ?? false) !== (request.appearance.styled && request.appearance.style !== undefined)
    || options.title !== request.source.accessibility.title || options.description !== request.source.accessibility.descr) {
    throw new TypeError('Graph finishing requires the actual retained request projection')
  }
  if (entry.completion) return entry.completion
  validateDirectSceneHeader(readRecordedGraphDrawingHeader(input.recorded))
  const paint = certifyWrittenGraphPaint(output)
  if (paintCertificationRefuses(request, paint)) throw new PaintLayoutCertificationError(paint)
  entry.admitIntermediate?.()
  assertFinalSvgByteBudget(output.svg, 'constructed final SVG output')
  const plan = resolvedRenderExecutionPlanOf(request)
  const secured = graphicalOutputSecurityPolicy(plan.family, plan.backend?.backend)(output.svg, graphicalOutputSecurityMode(request))
  if (secured.svg !== output.svg) throw new TypeError('Graph output-security gate must not rewrite its written document')
  assertFinalSvgByteBudget(secured.svg, 'final SVG output')
  const outputDigest = renderedSvgDigest(secured.svg)
  readConstructedGraphPaintInputs(output)
  const completion = Object.freeze({ output, svg: secured.svg,
    paint: Object.freeze({ ...paint, outputDigest }), outputDigest,
    diagnostics: Object.freeze(secured.diagnostics.map(diagnostic => Object.freeze({ ...diagnostic }))),
  })
  entry.completion = completion
  return completion
}
