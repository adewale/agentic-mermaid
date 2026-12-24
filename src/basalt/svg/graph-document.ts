import { groupLanePathData, mapGroupLanePathProgram, type GroupLanePathProgram } from '../../scene/group-lane-path.ts'
import { decodeXML } from 'entities'
import { graphicalOutputSecurityMode, paintCertificationRefuses } from '../../shared/graphical-output.ts'
import { applyOutputSecurityFindings, isSafeActionHref, type SecurityFindings, type OutputSecurityDiagnostic } from '../../output-security.ts'
import { assertFinalSvgByteBudget, createFinalSvgByteBudget, validateDirectSceneHeader } from '../../scene/scene-validation-core.ts'
import { certifyWrittenGraphPaint, readWrittenGraphPaint, type WrittenGraphPaintRead } from './paint-read.ts'
import { PaintLayoutCertificationError, type PaintLayoutCertification } from '../../scene/paint-certification.ts'
import { composeGeometryCertification } from '../../scene/geometry-certification.ts'
import { measureRenderStage } from '../../render-stages.ts'
import { rectangleFromSize } from '../../shared/rectangle.ts'
import { iconPathLiteral, type CuratedIconPath } from '../../shared/curated-icon-programs.ts'
import { collectNodePathLiteral, documentPathLiteral, squareHeaderPathLiteral, roundedHeaderPathLiteral, imageLandscapePathLiteral } from '../../scene/node-path-literals.ts'
import type { CommonHeaderSourceRead } from './common-header.ts'
import type { SemanticNodePathProgram } from '../../shape-outline.ts'
import { mapSemanticPathProgram, semanticPathData } from './semantic-path.ts'
import { topRoundedRectOperands } from '../../scene/svg-writer.ts'
import { escapeAttr } from '../../multiline-utils.ts'
import { hasDomSvgIdentityRole } from '../../scene/identity.ts'
import { canonicalizeSceneNodeSerialization, indentLines } from '../../scene/serialization.ts'
import { safeCssPaint } from '../../shared/css-color.ts'
import { createGeometrySlab } from '../core/slab.ts'
import type { GeometryView } from '../core/geometry.ts'
import { formatSvgNumber, formatSvgNumericAttribute } from '../../shared/svg-number.ts'
import { sanitizeDisplayLines } from '../../shared/text-controls.ts'
import { writeSvgDocument, type SvgDocumentChunk } from './document.ts'
import { createCommonPaletteCssResolver } from '../../theme.ts'
import { readRecordedGraphEmissionWork, type GraphSourceEmissionWork, writeGraphConnectors, type GraphCreationPaintWork, type GraphSourcePaintProgram, type RecordedGraphDocument, type GraphEvent, type GraphWrapper, type DocumentNodePathRefs, type WrittenGraphConnectors } from './graph-connectors.ts'
import { captureLeafPaint, escapeWrittenAttr, type LeafPaint } from './leaves.ts'
import { graphPaintViewport, type GraphSourceViewportPolicy } from './viewport.ts'

export interface GraphDocumentOptions { readonly pageBackdrop?: boolean }
export interface GraphFinalOptions extends GraphDocumentOptions { readonly idPrefix?: string; readonly compact?: boolean; readonly title?: string; readonly description?: string }
type Chunk = SvgDocumentChunk
export interface WrittenGraphWrapper {
  /** Actually emitted closed wrapper fields, not computed CSS. */
  readonly presentation: Readonly<{ kind: GraphWrapper['kind']; className: string; icon?: Readonly<{ source: string; x: number; y: number; scale: number }>; image?: Readonly<{ source: string; width: string; height: string; pos: 't' | 'b'; constraint: 'on' | 'off' }>; label?: string; shape?: string; semanticShape?: string; href?: string; floatingNoteId?: string; parentId?: string; from?: string; to?: string; target?: string; side?: 'left' | 'right' }>
}
/** Linked enclosing wrappers avoid copying ancestors per occurrence. */
export interface GraphEmittedAncestor { readonly wrapper: WrittenGraphWrapper; readonly parent?: GraphEmittedAncestor }
/** One event as written, in order; the page backdrop is the only event the
 * recorded drawing does not hold. */
export type GraphEmittedEvent = Readonly<{ kind: 'backdrop' | 'open' | 'close' | 'defs' | 'leaf' | 'connector' | 'surface'; ancestors?: GraphEmittedAncestor }>
export interface WrittenGraphSurface {
  readonly declaredOwner: number
  readonly sourceIndex: number
  /** Post-format operands actually serialized, never recovered by parsing d. */
  readonly geometry: Readonly<{ kind: 'line'; x1: number; y1: number; x2: number; y2: number }> | Readonly<{ kind: 'top-band'; x: number; y: number; right: number; bottom: number; radius: number; topStart?: number; topEnd?: number; shoulderY?: number }>
    | Readonly<{ kind: 'circle'; cx: number; cy: number; r: number }> | Readonly<{ kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number }>
    | Readonly<{ kind: 'group-lane-path'; program: GroupLanePathProgram<number> }> | Readonly<{ kind: 'curated-icon'; program: CuratedIconPath; pose: number }> | Readonly<{ kind: 'polygon'; pointStart: number; pointCount: number; closed: true }> | DocumentNodePathRefs | Readonly<{ kind: 'image-landscape'; vertices: readonly [number, number, number, number, number] }> | Readonly<{ kind: 'semantic-path'; program: SemanticNodePathProgram<number> }>
  readonly paint: LeafPaint
  /** Actual written d operand for full-checker signatures/character charges; never parsed for geometry. */
  readonly pathData?: string
}
export interface WrittenGraphDocument {
  /** Optional exact original backend bytes from the same final emission. */
  readonly backendSvg?: string
  inputs: ConstructedGraphPaintInputs
  finishing?: GraphFinalOptions
  /** Admission of the actual style-scoped bytes, before optional compaction. */
  admitPrecompact?: () => void
  readonly svg: string
  readonly boundary: 'backend' | 'final'
  readonly security: SecurityFindings | false
  readonly components: WrittenGraphConnectors
  readonly surfaces: readonly WrittenGraphSurface[]
  /** The body as written: an optional backdrop, then each event's own chunk,
   * after its line break and indent unless the event is inline. */
  readonly chunks: readonly SvgDocumentChunk[]
  /** The document's UTF-16 length before compaction, when it is final. */
  readonly characters?: number
  readonly emission: Readonly<{ surfaceGeometry: GeometryView<'raw-pixel'>; tape: readonly GraphEmittedEvent[] }>
  readonly viewport: Readonly<{
    relation: 'fixed-unrepaired' | 'source-policy-unchanged' | 'source-policy-expanded'
    x: number; y: number; width: number; height: number
  }>
  /** Recorded once as the drawing is written; absent for paint outside the
   * original bounded path data domain. */
  readonly paintRead?: WrittenGraphPaintRead
}
/** What the writer has written before its header: the read and the viewport
 * need only these. */
export type WrittenGraphBody = Pick<WrittenGraphDocument, 'components' | 'surfaces'> & { readonly emission: Pick<WrittenGraphDocument['emission'], 'tape' | 'surfaceGeometry'> }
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
export interface UndigestedWrittenGraphSvg {
  readonly output: WrittenGraphDocument
  readonly svg: string
  readonly paint: PaintLayoutCertification
  readonly diagnostics: readonly Readonly<OutputSecurityDiagnostic>[]
}
type GraphLayoutPaint = Readonly<{
  uncertifiedLayout?: PaintLayoutCertification['geometry']
  layoutCost?: PaintLayoutCertification['layoutCost']
}>

function commonHeader(recorded: RecordedGraphDocument, emitRoot: boolean) {
  const compiled = recorded.paint.program.header, header = compiled.source
  let root: string | undefined
  if (emitRoot) { root = ''; compiled.root(part => { root += part }) }
  return { root, style: compiled.style, references: compiled.references, header, attribute(name: 'xmlns' | 'width' | 'height' | 'viewBox' | 'style'): string {
    const field = header.attributes.find(attribute => attribute.name === name)
    if (!field) throw new TypeError('Common graph header lost its actual root attribute')
    return field.value
  } }
}

function writeWrapper(wrapper: GraphWrapper, recorded: RecordedGraphDocument, final: boolean, escape: (value: string) => string, captureBackend = false): { svg: string; backendSvg?: string; observation: WrittenGraphWrapper } {
  if (wrapper.href && !isSafeActionHref(wrapper.href)) throw new TypeError('Graph node interaction must be a safe inert href')
  const kind = wrapper.kind
  const className = kind === 'edge-label' || kind === 'subgraph' || kind === 'concurrency-region' ? kind : wrapper.className!
  const pose = wrapper.icon?.box, boxes = recorded.geometry.boxes
  if (pose !== undefined && (boxes.owner[pose] !== wrapper.owner || boxes.role[pose] !== 'region')) throw new TypeError('Icon transform requires its current source pose')
  // The old backend group writes its raw source operands; the original
  // final finisher formats numeric attributes before hashing scoped CSS.
  const written = (value: number): number => final ? Number(formatSvgNumber(value)) : value
  let rawX = 0, rawY = 0, rawScale = 0
  const icon = wrapper.icon && pose !== undefined ? ({ source: wrapper.icon.source, x: written(rawX = boxes.x[pose]!), y: written(rawY = boxes.y[pose]!), scale: written(rawScale = boxes.width[pose]! / 24) }) : undefined
  const presentation = ({ kind, className, ...(icon ? { icon } : {}), ...(wrapper.image ? { image: ({ ...wrapper.image, width: String(wrapper.image.width), height: String(wrapper.image.height) }) } : {}),
    ...(wrapper.label !== undefined ? { label: sanitizeDisplayLines(wrapper.label) } : {}), ...(wrapper.shape !== undefined ? { shape: wrapper.shape } : {}), ...(wrapper.semanticShape ? { semanticShape: wrapper.semanticShape } : {}), ...(wrapper.href ? { href: wrapper.href } : {}), ...(wrapper.floatingNoteId !== undefined ? { floatingNoteId: wrapper.floatingNoteId } : {}), ...(wrapper.parentId ? { parentId: wrapper.parentId } : {}), ...(wrapper.from !== undefined ? { from: wrapper.from } : {}), ...(wrapper.to !== undefined ? { to: wrapper.to } : {}), ...(wrapper.target !== undefined ? { target: wrapper.target } : {}), ...(wrapper.side !== undefined ? { side: wrapper.side } : {}) })
  const owner = recorded.identities[wrapper.owner]!
  // A node wrapper takes its owner's role: a floating State note is a node
  // drawn and read as a note.
  const publicIdentity = kind === 'edge-label' || kind === 'image' || kind === 'icon' ? undefined : ({ id: wrapper.publicId!, role: kind === 'subgraph' || kind === 'concurrency-region' ? 'group' : kind === 'node' ? owner.role : kind })
  let svg: string, backendSvg: string | undefined
  if (kind === 'icon') {
    if (!icon) throw new TypeError('Missing source icon pose')
    const source = escape(icon.source)
    svg = `<g class="flowchart-icon" data-icon="${source}" transform="translate(${icon.x} ${icon.y}) scale(${icon.scale})">`
    if (captureBackend) backendSvg = `<g class="flowchart-icon" data-icon="${source}" transform="translate(${rawX} ${rawY}) scale(${rawScale})">`
  } else if (kind === 'image') {
    if (!presentation.image) throw new TypeError('Missing actual image source metadata')
    const image = presentation.image
    svg = `<g class="flowchart-image-placeholder" data-image-src="${escape(image.source)}" data-image-width="${escape(image.width)}" data-image-height="${escape(image.height)}" data-image-pos="${image.pos}" data-image-constraint="${image.constraint}">`
  } else if (kind === 'edge-label') svg = `<g class="${escape(presentation.className)}" data-from="${escape(presentation.from!)}" data-to="${escape(presentation.to!)}" data-label="${escape(presentation.label!)}">`
  else if (kind === 'subgraph' || kind === 'concurrency-region') svg = `<g class="${escape(presentation.className)}" data-id="${escape(publicIdentity!.id)}"${kind === 'subgraph' ? ` data-region="subgraph" data-label="${escape(presentation.label!)}"` : ''}${presentation.parentId ? ` data-parent-id="${escape(presentation.parentId)}"` : ''} data-role="group">`
  else if (kind === 'note') svg = `<g class="${escape(presentation.className)}" data-id="${escape(publicIdentity!.id)}" data-target="${escape(presentation.target!)}" data-side="${presentation.side}" data-role="note">`
  else svg = `<g class="${escape(presentation.className)}" data-id="${escape(publicIdentity!.id)}" data-label="${escape(presentation.label!)}" data-shape="${escape(presentation.shape!)}"${presentation.semanticShape ? ` data-semantic-shape="${escape(presentation.semanticShape)}"` : ''}${presentation.href ? ` data-href="${escape(presentation.href)}" role="link" tabindex="0"` : ''}${presentation.floatingNoteId !== undefined ? ` data-floating-note-id="${escape(presentation.floatingNoteId)}"` : ''} data-role="${publicIdentity!.role}">`
  return { svg, ...(captureBackend ? { backendSvg: backendSvg ?? svg } : {}), observation: { presentation } }
}
function body(recorded: RecordedGraphDocument, final: boolean, prefix: string, backdrop: boolean, captureBackend = false, commonColors?: ReturnType<typeof createCommonPaletteCssResolver>) {

  const components = writeGraphConnectors(recorded, { idPrefix: prefix, boundary: final ? 'final' : 'backend' }, captureBackend, commonColors)
  const escape = escapeWrittenAttr
  const palette = commonColors ?? createCommonPaletteCssResolver(recorded.colors), chunks: Chunk[] = []
  const surfaces: WrittenGraphSurface[] = [], tape: GraphEmittedEvent[] = []
  const surfaceSlab = createGeometrySlab('raw-pixel', recorded.geometry.identities)
  let ancestors: GraphEmittedAncestor | undefined
  let backendBody = '', backendAttribute = ''
  const plain = (value: string, raw = value): void => { chunks.push({ kind: 'plain', value }); if (captureBackend) backendBody += raw }
  const attribute = (name: string, value: string | number, observed?: (value: string) => void): string => {
    // Only a final paint is rewritten; every other operand is its own source.
    const repainted = final && (name === 'fill' || name === 'stroke')
    const source = repainted && captureBackend ? escapeAttr(typeof value === 'number' ? formatSvgNumber(value) : formatSvgNumericAttribute(name, value)) : undefined
    const color = repainted && commonColors ? commonColors.css(escapeAttr(String(value))) : undefined
    if (repainted) { value = color === undefined ? palette.attribute(String(value)) ?? value : decodeXML(color); if (safeCssPaint(String(value)) === undefined) throw new TypeError('Unsafe resolved graph paint') }
    const written = typeof value === 'number' ? formatSvgNumber(value) : formatSvgNumericAttribute(name, value)
    observed?.(written)
    const encoded = color ?? escape(written)
    if (captureBackend) backendAttribute = ` ${name}="${source ?? encoded}"`
    return ` ${name}="${encoded}"`
  }
  if (backdrop && !recorded.header.transparent) {
    const width = Number(formatSvgNumber(recorded.header.width)), height = Number(formatSvgNumber(recorded.header.height)), fill = final ? palette.attribute('var(--bg)') ?? 'var(--bg)' : 'var(--bg)'
    const encodedFill = escape(fill)
    plain(`\n<rect width="${width}" height="${height}" fill="${encodedFill}" data-backdrop="page" />`, captureBackend ? `\n<rect width="${width}" height="${height}" fill="var(--bg)" data-backdrop="page" />` : undefined)
    tape.push({ kind: 'backdrop' })
  }
  for (const event of recorded.events) {
    if (!event.inline) plain('\n' + ' '.repeat(event.indent))
    if (event.kind === 'open') {
      const written = writeWrapper(event.wrapper, recorded, final, escape, captureBackend); plain(written.svg, written.backendSvg)
      tape.push({ kind: 'open' })
      ancestors = ({ wrapper: written.observation, ...(ancestors ? { parent: ancestors } : {}) })
      continue
    }
    if (event.kind === 'close') {
      if (!ancestors) throw new TypeError('Graph writer closed no active wrapper')
      ancestors = ancestors.parent
      plain('</g>'); tape.push({ kind: 'close' }); continue
    }
    if (event.kind === 'defs') {
      plain(indentLines(components.definitions, event.indent).slice(event.indent), captureBackend ? indentLines(components.backend!.definitions, event.indent).slice(event.indent) : undefined); tape.push({ kind: 'defs' }); continue
    }
    if (event.kind === 'connector') {
      const index = event.noteLeader ? recorded.operations.length + event.index : event.index
      plain(indentLines(components.connectors[index]!, event.indent).slice(event.indent), captureBackend ? indentLines(components.backend!.connectors[index]!, event.indent).slice(event.indent) : undefined)
      tape.push({ kind: 'connector', ...(ancestors ? { ancestors } : {}) }); continue
    }
    if (event.kind === 'leaf') {
      chunks.push({ kind: recorded.labelList.operations[event.index]!.kind === 'prepared-text' ? 'text' : 'plain', value: indentLines(components.labelLeaves!.leaves[event.index]!, event.indent).slice(event.indent) })
      if (captureBackend) backendBody += indentLines(components.labelLeaves!.backendLeaves![event.index]!, event.indent).slice(event.indent)
      tape.push({ kind: 'leaf', ...(ancestors ? { ancestors } : {}) }); continue
    }
    const op = recorded.surfaces[event.index]!, view = recorded.geometry
    captureLeafPaint(op.paint)
    const n = (value: number): number => Number(formatSvgNumber(value))
    let geometry: string, tag: string, facts: WrittenGraphSurface['geometry'], pathData: string | undefined
    if (op.kind === 'circle' || op.kind === 'ellipse') {
      tag = op.kind
      const ellipse = view.ellipses
      const cx = n(ellipse.cx[op.ellipse]!), cy = n(ellipse.cy[op.ellipse]!), rx = n(ellipse.rx[op.ellipse]!), ry = n(ellipse.ry[op.ellipse]!)
      geometry = attribute('cx', cx) + attribute('cy', cy)
      if (op.kind === 'circle') { geometry += attribute('r', rx); facts = ({ kind: 'circle', cx, cy, r: rx }) }
      else { geometry += attribute('rx', rx) + attribute('ry', ry); facts = ({ kind: 'ellipse', cx, cy, rx, ry }) }
    } else if (op.kind === 'polygon') {
      tag = 'polygon'
      const start = view.paths.pointStart[op.path]!, count = view.paths.pointCount[op.path]!
      const pointStart = surfaceSlab.points.length, values: string[] = []
      for (let at = start; at < start + count; at++) {
        const x = n(view.points.x[at]!), y = n(view.points.y[at]!)
        values.push(`${x},${y}`); surfaceSlab.appendPoint({ owner: op.owner, role: 'shape-vertex', x, y })
      }
      geometry = attribute('points', values.join(' '))
      facts = ({ kind: 'polygon', pointStart, pointCount: count, closed: true })
    } else if (op.kind === 'line') {
      tag = 'line'
      facts = ({ kind: 'line', x1: n(view.points.x[op.start]!), y1: n(view.points.y[op.start]!), x2: n(view.points.x[op.end]!), y2: n(view.points.y[op.end]!) })
      geometry = attribute('x1', facts.x1) + attribute('y1', facts.y1) + attribute('x2', facts.x2) + attribute('y2', facts.y2)
    } else if (op.kind === 'group-lane-path') {
      tag = 'path'
      const frame = (at: number) => {
        const boxes = view.boxes
        return { x: boxes.x[at]!, y: boxes.y[at]!, width: boxes.width[at]!, height: boxes.height[at]!, right: boxes.right[at]!, bottom: boxes.bottom[at]! }
      }
      // These existing templates interpolate raw Float64 operands, unlike
      // ordinary numeric attributes. Keep the actual written boundary.
      pathData = groupLanePathData(mapGroupLanePathProgram(op.program, frame, frame))
      geometry = attribute('d', pathData, value => { pathData = value })
      const observe = (at: number): number => surfaceSlab.appendBox({ owner: op.owner, role: 'group', ...frame(at) })
      facts = ({ kind: 'group-lane-path', program: mapGroupLanePathProgram(op.program, observe, observe) })
    } else if (op.kind === 'curated-icon') {
      tag = 'path'
      const boxes = view.boxes, pose = op.pose
      const writtenPose = surfaceSlab.appendBox({ owner: op.owner, role: 'region', ...rectangleFromSize(boxes.x[pose]!, boxes.y[pose]!, boxes.width[pose]!, boxes.height[pose]!) })
      geometry = attribute('d', iconPathLiteral(op.program), value => { pathData = value })
      facts = ({ kind: 'curated-icon', program: op.program, pose: writtenPose })
    } else if (op.kind === 'image-landscape') {
      tag = 'path'
      const point = (at: number): number => surfaceSlab.appendPoint({ owner: op.owner, role: 'shape-vertex', x: n(view.points.x[at]!), y: n(view.points.y[at]!) })
      const vertices = ([point(op.vertices[0]), point(op.vertices[1]), point(op.vertices[2]), point(op.vertices[3]), point(op.vertices[4])] as const)
      const coordinates = (at: number) => ({ x: surfaceSlab.points.x[at]!, y: surfaceSlab.points.y[at]! })
      const a = coordinates(vertices[0]), b = coordinates(vertices[1]), c = coordinates(vertices[2]), d = coordinates(vertices[3]), e = coordinates(vertices[4])
      geometry = attribute('d', collectNodePathLiteral(write => imageLandscapePathLiteral(write, String, a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y, e.x, e.y)), value => { pathData = value })
      facts = ({ kind: 'image-landscape', vertices })
    } else if (op.kind === 'semantic-path') {
      tag = 'path'
      const emitted = (index: number, role: 'shape-vertex' | 'curve-control'): number => surfaceSlab.appendPoint({ owner: op.owner, role, x: n(view.points.x[index]!), y: n(view.points.y[index]!) })
      const program = mapSemanticPathProgram(op.program, index => emitted(index, 'shape-vertex'), index => emitted(index, 'curve-control'), n)
      const read = (index: number) => ({ x: surfaceSlab.points.x[index]!, y: surfaceSlab.points.y[index]! })
      geometry = attribute('d', semanticPathData(mapSemanticPathProgram(program, read, read), formatSvgNumber), value => { pathData = value })
      facts = ({ kind: 'semantic-path', program })
    } else if (op.kind === 'document-path') {
      tag = 'path'
      const emittedPoint = (index: number, role: 'shape-vertex' | 'curve-control') => {
        const x = n(view.points.x[index]!), y = n(view.points.y[index]!)
        return { index: surfaceSlab.appendPoint({ owner: op.owner, role, x, y }), x, y }
      }
      const start = emittedPoint(op.start, 'shape-vertex'), topRight = emittedPoint(op.topRight, 'shape-vertex'), shoulder = emittedPoint(op.rightShoulder, 'shape-vertex'), firstControl = emittedPoint(op.firstControl, 'curve-control'), middle = emittedPoint(op.middle, 'shape-vertex'), secondControl = emittedPoint(op.secondControl, 'curve-control'), left = emittedPoint(op.leftShoulder, 'shape-vertex')
      if (topRight.y !== start.y || shoulder.x !== topRight.x || middle.y !== shoulder.y || left.x !== start.x || left.y !== shoulder.y) throw new TypeError('Document path points disagree with its fixed H/V/Q commands')
      const d = collectNodePathLiteral(write => documentPathLiteral(write, formatSvgNumber, start.x, start.y, topRight.x, shoulder.y, firstControl.x, firstControl.y, middle.x, middle.y, secondControl.x, secondControl.y, left.x, left.y))
      geometry = attribute('d', d, value => { pathData = value })
      facts = ({ kind: 'document-path', start: start.index, topRight: topRight.index, rightShoulder: shoulder.index, firstControl: firstControl.index, middle: middle.index, secondControl: secondControl.index, leftShoulder: left.index })
    } else if (op.kind === 'top-band') {
      tag = 'path'
      const p = topRoundedRectOperands(view.boxes.x[op.box]!, view.boxes.y[op.box]!, view.boxes.width[op.box]!, view.boxes.height[op.box]!, op.radius), { x, y, r } = p
      const common = { x: n(x), y: n(y), right: n(p.right), bottom: n(p.bottom), radius: n(r) }
      const rounded = r > 0 ? { topStart: n(p.topStart), topEnd: n(p.topEnd), shoulderY: n(p.shoulderY) } : undefined
      facts = ({ kind: 'top-band', ...common, ...rounded })
      const d = collectNodePathLiteral(write => {
        if (r === 0) squareHeaderPathLiteral(write, formatSvgNumber, common.x, common.y, common.right, common.bottom)
        else {
          if (!rounded) throw new TypeError('Top-header path requires its actual rounded operands')
          roundedHeaderPathLiteral(write, formatSvgNumber, common.x, common.y, common.right, common.bottom, common.radius, rounded.topStart, rounded.topEnd, rounded.shoulderY)
        }
      })
      geometry = attribute('d', d, value => { pathData = value })
    } else throw new TypeError('Unsupported graph surface')
    let attrs = op.className ? attribute('class', op.className) : ''
    attrs += geometry
    let backendAttrs = captureBackend ? attrs : ''
    const writtenPaint: { fill?: string; stroke?: string; strokeWidth?: string; strokeDasharray?: string } = {}
    for (const [key, name] of [['fill', 'fill'], ['stroke', 'stroke'], ['strokeWidth', 'stroke-width'], ['strokeDasharray', 'stroke-dasharray']] as const) {
      const value = op.paint[key]
      if (value !== undefined) { attrs += attribute(name, value, written => { writtenPaint[key] = written }); if (captureBackend) backendAttrs += backendAttribute }
    }
    const identity = op.identity !== undefined ? recorded.identities[op.identity]! : undefined
    const publicIdentity = identity && hasDomSvgIdentityRole(identity.role) ? ({ id: identity.id, role: identity.role }) : undefined
    if (publicIdentity) { const fields = attribute('data-id', publicIdentity.id) + attribute('data-role', publicIdentity.role); attrs += fields; if (captureBackend) backendAttrs += fields }
    plain(`<${tag}${attrs} />`, captureBackend ? `<${tag}${backendAttrs} />` : undefined)
    surfaces.push({ declaredOwner: op.owner, sourceIndex: event.index, geometry: facts, ...(pathData !== undefined ? { pathData } : {}), paint: writtenPaint })
    tape.push({ kind: 'surface', ...(ancestors ? { ancestors } : {}) })
  }
  if (ancestors) throw new TypeError('Graph writer retained an unclosed wrapper')
  plain('\n</svg>')
  return { components, chunks, ...(captureBackend ? { backendBody } : {}), surfaces: (surfaces), final,
    emission: ({ surfaceGeometry: surfaceSlab, tape: (tape) }) }
}
function result(recorded: RecordedGraphDocument, svg: string, output: ReturnType<typeof body>, read: WrittenGraphPaintRead | undefined, header: GraphSourceHeaderRead, policy?: GraphSourceViewportPolicy, finishing?: GraphFinalOptions, security: SecurityFindings | false = false, backendSvg?: string, admitPrecompact?: () => void, characters?: number): WrittenGraphDocument {
  // Bindings are complete only in Basalt's own final document. A font import
  // binds no paint, and a shadow is outside the checked output on every
  // pipeline (outputSupported in certifyWrittenGraphPaint).
  const paintRead = read && { ...read, complete: read.complete && output.final }

  const written = ({ svg, security, components: output.components, boundary: output.final ? 'final' as const : 'backend' as const, surfaces: output.surfaces, chunks: output.chunks, ...(characters === undefined ? {} : { characters }), emission: output.emission,
    viewport: ({
      relation: policy ? policy.expanded ? 'source-policy-expanded' as const : 'source-policy-unchanged' as const : 'fixed-unrepaired' as const,
      x: policy ? Number(formatSvgNumber(policy.viewport.x)) : 0, y: policy ? Number(formatSvgNumber(policy.viewport.y)) : 0,
      width: Number(formatSvgNumber(policy?.viewport.width ?? recorded.header.width)), height: Number(formatSvgNumber(policy?.viewport.height ?? recorded.header.height)),
    }),
    ...(paintRead ? { paintRead } : {}) })
  const inputs = ({ recorded, header, creation: recorded.paint.work, sourceEmission: readRecordedGraphEmissionWork(recorded, output.components), program: recorded.paint.program })
  return { ...written, inputs, ...(finishing ? { finishing } : {}), ...(backendSvg === undefined ? {} : { backendSvg }), ...(admitPrecompact ? { admitPrecompact } : {}) }
}
/** The bytes of each surface and wrapper opening as written, by its event. */
export function writtenGraphEventSvg({ inputs, chunks, emission }: WrittenGraphDocument): ReadonlyMap<GraphEvent, string> {
  const svg = new Map<GraphEvent, string>()
  let at = emission.tape[0]?.kind === 'backdrop' ? 1 : 0
  for (const event of inputs.recorded.events) {
    if (!event.inline) at++
    const chunk = chunks[at++]!
    if (event.kind === 'open' || event.kind === 'surface') svg.set(event, chunk.value)
  }
  return svg
}
/** Exact default backend document boundary for the admitted graph subset. */
export function writeGraphDocument(recorded: RecordedGraphDocument, options: GraphDocumentOptions = {}): WrittenGraphDocument {
  if (Object.keys(options).some(key => key !== 'pageBackdrop') || options.pageBackdrop !== undefined && typeof options.pageBackdrop !== 'boolean') throw new TypeError('Unsupported graph backend option')
  const output = body(recorded, false, '', options.pageBackdrop ?? false), read = readWrittenGraphPaint(recorded, output)
  const common = commonHeader(recorded, true)
  if (common.root === undefined) throw new TypeError('Backend graph header was not emitted')
  const open = canonicalizeSceneNodeSerialization(common.root) + '\n' + common.style
  return result(recorded, open + output.chunks.map(chunk => chunk.value).join(''), output, read, common.header, undefined, undefined, { active: [], refs: common.references })
}
/** Static final construction, without old finishing scans or certificate reuse.
 * Its bounded unconnected source-envelope projection preserves the original
 * policy without importing an old certificate or inferring final ink. */
export function writeFinalGraphSvg(recorded: RecordedGraphDocument, options: GraphFinalOptions = {}, captureBackend = false): WrittenGraphDocument {
  if (Object.keys(options).some(key => !['idPrefix', 'compact', 'pageBackdrop', 'title', 'description'].includes(key))) throw new TypeError('Unsupported graph finishing option')
  const prefix = options.idPrefix ?? '', compact = options.compact ?? false
  if (typeof prefix !== 'string' || prefix && !/^[A-Za-z0-9_.:-]+$/.test(prefix) || typeof compact !== 'boolean' || options.pageBackdrop !== undefined && typeof options.pageBackdrop !== 'boolean' || options.title !== undefined && typeof options.title !== 'string' || options.description !== undefined && typeof options.description !== 'string') throw new TypeError('Invalid graph finishing option')
  const compiled = recorded.paint.program.header
  const sourceRootStyle = compiled.source.attributes.find(attribute => attribute.name === 'style')!.value, sourceCss = compiled.style.slice(7, -8)
  const colors = createCommonPaletteCssResolver(recorded.colors, [sourceRootStyle, sourceCss])
  const output = body(recorded, true, prefix, options.pageBackdrop ?? false, captureBackend, colors)
  // The paint envelopes are recorded once, before the header that their union sizes.
  const read = readWrittenGraphPaint(recorded, output)
  const policy = read && graphPaintViewport(recorded, output.components, read.inspection), common = commonHeader(recorded, captureBackend)
  const backendSvg = captureBackend ? canonicalizeSceneNodeSerialization(common.root!) + '\n' + common.style + output.backendBody! : undefined
  const width = common.attribute('width'), height = common.attribute('height')
  const viewBox = policy ? [policy.viewport.x, policy.viewport.y, policy.viewport.width, policy.viewport.height].map(formatSvgNumber).join(' ') : common.attribute('viewBox')
  // Basalt's own output budget: the document it writes, before compaction.
  const budget = createFinalSvgByteBudget('style-scoped SVG output')
  let characters = 0
  const written = writeSvgDocument({ xmlns: common.attribute('xmlns'), width, height, viewBox,
    style: colors.css(sourceRootStyle), css: colors.css(sourceCss), viewport: policy,
  }, output.chunks, { idPrefix: prefix, compact, title: options.title, description: options.description }, length => { characters = length; return budget.start(length) })
  return result(recorded, written.svg, output, read, common.header, policy, options, { active: [], refs: common.references }, backendSvg, budget.assert, characters)
}

/** The actual checked paint is available at the original backend-cache
 * publication point, before refusal/security. Only secure continues finishing;
 * public request receipts retain their original lazy digest. */
export function withWrittenGraphSvgPaint<T>(output: WrittenGraphDocument, layout: GraphLayoutPaint | undefined, use: (paint: PaintLayoutCertification, secure: () => UndigestedWrittenGraphSvg) => T): T {
  const input = output.inputs, request = input.recorded.drawing!.request
  validateDirectSceneHeader(input.recorded.data.finalHeader!)
  const paint = composeGeometryCertification(certifyWrittenGraphPaint(output), layout?.uncertifiedLayout, layout?.layoutCost)
  return use(paint, () => {
    if (paintCertificationRefuses(request, paint)) throw new PaintLayoutCertificationError(paint)
    if (output.boundary === 'backend') assertFinalSvgByteBudget(output.svg, 'constructed final SVG output')
    output.admitPrecompact?.()
    if (output.finishing?.compact) assertFinalSvgByteBudget(output.svg, 'compacted SVG output')
    const secured = measureRenderStage('svg-security', () => applyOutputSecurityFindings(output.svg, graphicalOutputSecurityMode(request) ?? 'default', output.security))
    assertFinalSvgByteBudget(secured.svg, 'final SVG output')
    return ({ output, svg: secured.svg, paint,
      diagnostics: (secured.diagnostics.map(diagnostic => ({ ...diagnostic }))),
    })
  })
}
