import { emittedDefaultTextBands, paintedStrokeExtent } from '../../scene/bounds.ts'
import { MAX_OCCLUSION_OPERATIONS, MAX_OCCLUSION_PAIRS, type PaintCertificationIssue, type PaintLayoutCertification } from '../../scene/paint-certification.ts'
import { MIN_DEVICE_SCALE } from '../../scene/stroke-joins.ts'
import { tryParseCssColor } from '../../shared/color-math.ts'
import { inflateRectangle, rectangleFromEdges, rectanglesOverlap, type Rectangle } from '../../shared/rectangle.ts'
import type { GeometryView } from '../core/geometry.ts'
import { createIdentityTable } from '../core/ids.ts'
import { createSpatialIndex } from '../core/index.ts'
import { createGeometrySlab } from '../core/slab.ts'
import { isConstructedGraphSvg, type GraphEmittedAncestor, type WrittenGraphDocument } from '../svg/graph-document.ts'
import type { WrittenLeafOperation } from '../svg/leaves.ts'
import { rectangleCoversText } from './text-cover.ts'

interface Occurrence {
  readonly operationIndex: number
  readonly order: number
  readonly declaredOwner: WrittenLeafOperation['declaredOwner']
  /** Source diagnostic identity; an edge-label wrapper has no public DOM id. */
  readonly id?: string
  readonly ancestors?: GraphEmittedAncestor
}
interface RectangleRow extends Occurrence { readonly bounds: Rectangle; readonly filled: boolean; readonly interior?: Rectangle }
interface TextRow extends Occurrence { readonly bounds: Rectangle }
export interface GraphPaintCheck {
  readonly output: WrittenGraphDocument
  readonly source: WrittenGraphDocument['source']
  readonly observation: WrittenGraphDocument['emission']
  /** Broad-phase painted envelopes, including actual stroke extent. */
  readonly rectangles: Readonly<{ geometry: GeometryView<'raw-pixel'>; occurrences: readonly Occurrence[] }>
  readonly texts: Readonly<{ geometry: GeometryView<'raw-pixel'>; occurrences: readonly Occurrence[] }>
  readonly receipt: PaintLayoutCertification
}
const absentPaint = (paint: string | undefined): boolean => paint === 'none' || paint === 'transparent' || paint !== undefined && tryParseCssColor(paint)?.[3] === 0
const knownPaint = (paint: string | undefined): boolean => paint === undefined || absentPaint(paint) || tryParseCssColor(paint) !== null
const finite = (box: Rectangle): boolean => [box.x, box.y, box.width, box.height, box.right, box.bottom].every(Number.isFinite) && box.width >= 0 && box.height >= 0
const sameGeometry = (a: { readonly identity: symbol; readonly revision: number }, b: { readonly identity: symbol; readonly revision: number }): boolean => a.identity === b.identity && a.revision === b.revision
const defaultPresentation = (own: { readonly transform: string; readonly opacity: string; readonly display: string; readonly visibility: string; readonly paintOrder: string }): boolean => own.transform === 'absent' && own.opacity === 'absent' && own.display === 'absent' && own.visibility === 'absent' && own.paintOrder === 'absent'

/** Only a later opaque rectangle interior can prove supported text fully
 * hidden. Source coordinates, envelope overlap and declared owners do not
 * prove ink. Unsupported glyphs, shapes, resources, markers and fixed viewport
 * remain unknown: this slice cannot issue a whole passed graph certificate.
 */
export function certifyGraphTextOcclusion(output: WrittenGraphDocument, options: { readonly maxOperations?: number; readonly maxOcclusionPairs?: number } = {}): GraphPaintCheck {
  if (!isConstructedGraphSvg(output)) throw new TypeError('Graph certification requires genuine constructed output')
  const maxOperations = options.maxOperations ?? MAX_OCCLUSION_OPERATIONS, maxPairs = options.maxOcclusionPairs ?? MAX_OCCLUSION_PAIRS
  for (const [value, maximum] of [[maxOperations, MAX_OCCLUSION_OPERATIONS], [maxPairs, MAX_OCCLUSION_PAIRS]] as const) {
    if (!Number.isSafeInteger(value) || value < 0 || value > maximum) throw new RangeError('Graph check budget must be an integer within the current paint allowance')
  }
  const emission = output.emission, leaves = output.components.labelLeaves, observed = leaves?.observation.geometry
  if (!leaves || !observed || observed.unit !== 'raw-pixel' || !sameGeometry(emission.source, output.source) || !sameGeometry(leaves.source, output.source)
    || !sameGeometry(emission.leafGeometry, observed) || !sameGeometry(emission.connectorGeometry, output.components.observation.geometry)) throw new TypeError('Graph emission has mismatched geometry identity or revision')
  const identities = createIdentityTable(''), painted = createGeometrySlab('raw-pixel', identities), occupied = createGeometrySlab('raw-pixel', identities)
  const rectangles: RectangleRow[] = [], texts: TextRow[] = [], issues: PaintCertificationIssue[] = []
  let failed = false, exhausted = false, operations = 0, pairs = 0, measured = 0, nonPainting = 0
  const issue = (value: PaintCertificationIssue, failure = false): void => {
    if (issues.length < 64) issues.push(Object.freeze(value))
    else if (failure && !failed) issues[issues.length - 1] = Object.freeze(value)
    if (failure) failed = true
  }
  issue({ code: 'OUTPUT_SCOPE', message: 'Graph rectangle/default ASCII text cover only; glyph, shape, connector, marker and final viewport certification remain incomplete' })
  const work = (): boolean => {
    if (operations >= maxOperations) { exhausted = true; return false }
    operations++
    return true
  }
  const document = emission.document
  // The genuine writer owns this exact common stylesheet and root. Its font
  // template is inherited only in this closed context, not an installed-face
  // attestation or permission to accept unrelated caller CSS/palette facts.
  const knownContext = output.boundary === 'final' && document?.styling.kind === 'common-graph' && !document.styling.shadow && !document.styling.fontImport && defaultPresentation(document.ownAttributes)
  if (!knownContext) issue({ code: 'OUTPUT_SCOPE', message: 'Backend output or shadow/font/CSS resources have no closed final presentation proof' })
  const ancestry = new Map<GraphEmittedAncestor, boolean>()
  const knownAncestors = (chain: GraphEmittedAncestor | undefined): boolean => {
    const pending: GraphEmittedAncestor[] = []
    let known = true
    while (chain) {
      const cached = ancestry.get(chain)
      if (cached !== undefined) { known = cached; break }
      if (!work()) { known = false; break }
      pending.push(chain)
      if (!defaultPresentation(chain.wrapper.ownAttributes)) { known = false; break }
      chain = chain.parent
    }
    for (const item of pending) ancestry.set(item, known)
    return known
  }
  const owner = (id: string, role: Parameters<typeof identities.find>[1]): number => identities.find(id, role) ?? identities.intern({ id, role })
  let lastOrder = -1
  for (const event of emission.tape) {
    if (!work()) break
    if (!sameGeometry(event.source, output.source) || event.order <= lastOrder) throw new TypeError('Graph emission order or source binding is inconsistent')
    lastOrder = event.order
    if (event.kind !== 'leaf' && event.kind !== 'surface' && event.kind !== 'connector') continue
    const expected = event.kind === 'leaf' ? emission.leafGeometry : event.kind === 'surface' ? emission.surfaceGeometry : emission.connectorGeometry
    if (!sameGeometry(event.observed, expected)) throw new TypeError('Graph occurrence has a mismatched observation')
    if (!event.written) { nonPainting++; continue }
    if (event.kind !== 'leaf') {
      issue({ code: 'UNMEASURED_PAINT', message: 'Connector/marker ink and nonrectangular document surfaces remain unsupported' })
      continue
    }
    const op = leaves.observation.operations[event.operationIndex]
    if (!op) throw new TypeError('Graph occurrence references a missing written leaf')
    const id = op.diagnosticIdentity?.id, occurrence = Object.freeze({ operationIndex: event.operationIndex, order: event.order, declaredOwner: op.declaredOwner, ...(id ? { id } : {}), ...(event.ancestors ? { ancestors: event.ancestors } : {}) })
    const known = knownContext && knownAncestors(event.ancestors) && defaultPresentation(op.ownAttributes)
    if (exhausted) break
    if (op.kind === 'prepared-text') {
      const root = op.textEmission?.find(part => part.kind === 'root'), typography = op.typography
      const fill = op.paint.fill === undefined ? [0, 0, 0, 1] : tryParseCssColor(op.paint.fill)
      const bands = known && root?.strategy === 'continuous-fit' && root.y !== undefined && root.dy !== undefined && root.textLength !== undefined && typography
        && fill && fill[3]! > 0 && (op.paint.stroke === undefined || absentPaint(op.paint.stroke))
        ? emittedDefaultTextBands({ block: root.block, x: root.x, y: root.y, dy: root.dy, textLength: root.textLength, anchor: root.anchor, ...typography, fontFamily: typography.fontFamily ?? document!.fontFamilyTemplate }) : undefined
      if (bands && finite(bands.occupied)) {
        occupied.appendBox({ owner: owner(op.declaredOwner.id, op.declaredOwner.role), role: 'label', ...bands.occupied })
        texts.push(Object.freeze({ ...occurrence, bounds: bands.occupied })); measured++
      } else issue({ code: 'UNMEASURED_PAINT', id, message: 'Text lacks supported default-execution, emitted placement, bundled face or continuous-fit facts' })
      continue
    }
    if (!known || op.kind !== 'rect' || !op.complete || op.primitive.kind !== 'box' || !knownPaint(op.paint.fill) || !knownPaint(op.paint.stroke)) {
      issue({ code: 'UNMEASURED_PAINT', id, message: 'Nonrectangular, unresolved or conditional artwork has no opaque rectangle proof' })
      continue
    }
    if (absentPaint(op.paint.fill) && (op.paint.stroke === undefined || absentPaint(op.paint.stroke))) { nonPainting++; continue }
    const at = op.primitive.index, boxes = observed.boxes, extent = paintedStrokeExtent(op.paint, false)
    const bounds = extent === undefined ? undefined : inflateRectangle(rectangleFromEdges(boxes.x[at]!, boxes.y[at]!, boxes.right[at]!, boxes.bottom[at]!), extent)
    if (!bounds || !finite(bounds)) { issue({ code: 'UNMEASURED_PAINT', id, message: 'Written rectangle painted extent is unavailable' }); continue }
    const filled = !absentPaint(op.paint.fill)
    const opaque = filled && (op.paint.fill === undefined || tryParseCssColor(op.paint.fill)![3] === 1)
    const rx = Math.min(boxes.width[at]! / 2, op.numbers.rx ?? op.numbers.ry ?? 0), ry = Math.min(boxes.height[at]! / 2, op.numbers.ry ?? op.numbers.rx ?? 0)
    // Rounded corners and stroke envelopes are not solid rectangular ink.
    const interior = opaque ? rectangleFromEdges(boxes.x[at]! + rx, boxes.y[at]! + ry, boxes.right[at]! - rx, boxes.bottom[at]! - ry) : undefined
    painted.appendBox({ owner: owner(op.declaredOwner.id, op.declaredOwner.role), role: 'node', ...bounds })
    rectangles.push(Object.freeze({ ...occurrence, bounds, filled, ...(interior ? { interior } : {}) })); measured++
  }
  const geometry = painted.snapshot()
  if (!exhausted) {
    const index = createSpatialIndex(geometry)
    for (const text of texts) {
      if (!work()) break
      for (const ref of index.query(text.bounds, 'interior')) {
        if (!work()) break
        const later = rectangles[ref.index]!
        if (later.order <= text.order || !later.filled || !rectanglesOverlap(later.bounds, text.bounds)) continue
        if (pairs >= maxPairs) { exhausted = true; break }
        pairs++
        // The current text predicate has no same-owner/ancestor exemption.
        if (later.interior && rectangleCoversText(later.interior, text.bounds)) {
          issue({ code: 'TEXT_OCCLUDED', id: text.id, by: later.id, message: 'Retained text is fully covered by later opaque rectangle artwork' }, true)
          break
        }
        issue({ code: 'POTENTIAL_OCCLUSION', id: text.id, by: later.id, message: 'Later artwork overlaps the occupied band; exact ink intersection is unverified' })
      }
      if (exhausted) break
    }
  }
  if (exhausted) {
    if (issues.length === 64) issues.splice(issues.findLastIndex(item => item.code !== 'TEXT_OCCLUDED'), 1)
    issue({ code: 'CHECK_BUDGET', message: 'Graph text-cover checking exhausted its operation or candidate-pair allowance' })
  }
  const primitives = leaves.observation.operations.length + output.components.observation.operations.length + output.surfaces.length
  const viewport = Object.freeze({ x: output.viewport.x, y: output.viewport.y, width: output.viewport.width, height: output.viewport.height })
  const receipt: PaintLayoutCertification = Object.freeze({ version: 1, unit: 'px', scope: 'builtin-scene', status: failed ? 'failed' : 'unverified', viewport, attempts: 1, repairs: Object.freeze([]),
    coverage: Object.freeze({ measured, unmeasured: Math.max(0, primitives - measured - nonPainting), preparedText: texts.length, fallbackText: 0, conditional: 0 }),
    checks: Object.freeze({ primitives, labels: 0, occlusionPairs: pairs, maxOcclusionPairs: maxPairs, operations, maxOperations, markers: 0 }),
    issues: Object.freeze(issues), minimumDeviceScale: MIN_DEVICE_SCALE,
    limitations: Object.freeze(['Only supported default-measured Inter ASCII text fully inside later emitted opaque rectangle interiors can fail this check.', 'Actual output order and ancestor presentation are retained; declared identities and index envelopes do not prove ink. Custom profiles, fragments, other faces, resources and nonrectangular surfaces remain unknown.', 'Connector/marker ink, label allocation containment and final viewport repair remain unverified. This check never passes a whole graph or selects a public rendering route.']),
  })
  return Object.freeze({ output, source: output.source, observation: emission, rectangles: Object.freeze({ geometry, occurrences: Object.freeze(rectangles) }), texts: Object.freeze({ geometry: occupied.snapshot(), occurrences: Object.freeze(texts) }), receipt })
}
