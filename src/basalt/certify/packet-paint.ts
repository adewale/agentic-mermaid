import { paintedStrokeExtent } from '../../scene/bounds.ts'
import type { SceneOwner } from '../../scene/ir.ts'
import { MAX_OCCLUSION_OPERATIONS, MAX_OCCLUSION_PAIRS, type PaintCertificationIssue, type PaintLayoutCertification } from '../../scene/paint-certification.ts'
import { MIN_DEVICE_SCALE } from '../../scene/stroke-joins.ts'
import { tryParseCssColor } from '../../shared/color-math.ts'
import { inflateRectangle, rectangleFromEdges, rectangleFromSize, rectanglesOverlap, type Rectangle } from '../../shared/rectangle.ts'
import type { GeometryView } from '../core/geometry.ts'
import { createIdentityTable } from '../core/ids.ts'
import { createSpatialIndex } from '../core/index.ts'
import { createGeometrySlab } from '../core/slab.ts'
import { isConstructedPacketSvg, type ConstructedPacketSvg } from '../svg/final-packet.ts'

export interface PacketRectangleCheck {
  /** Bound to this genuine output, not a caller-selected palette or viewport. */
  readonly output: ConstructedPacketSvg
  readonly source: Readonly<{ identity: symbol; revision: number }>
  readonly observation: Readonly<{ identity: symbol; revision: number }>
  /** Painted envelopes in raw pixels; each row maps to one written operation.
   * These are broad-phase boxes, never a glyph or opaque-ink witness.
   */
  readonly rectangles: Readonly<{ geometry: GeometryView<'raw-pixel'>; operationIndices: readonly number[] }>
  readonly receipt: PaintLayoutCertification
}
interface RectangleRow {
  readonly operationIndex: number
  readonly id: string
  readonly role: string
  readonly order: number
  readonly owner: SceneOwner
  readonly ancestors: readonly SceneOwner[]
  readonly bounds: Rectangle
  readonly possibleFill: boolean
}
const CARD_ROLES = new Set(['node', 'service', 'class-box', 'entity'])
const sameOwner = (a: SceneOwner, b: SceneOwner): boolean => a.id === b.id && a.role === b.role
const absentPaint = (paint: string | undefined): boolean => paint === 'none' || paint === 'transparent' || paint !== undefined && tryParseCssColor(paint)?.[3] === 0
const knownPaint = (paint: string | undefined): boolean => paint === undefined || absentPaint(paint) || tryParseCssColor(paint) !== null
const finite = (box: Rectangle): boolean => [box.x, box.y, box.width, box.height, box.right, box.bottom].every(Number.isFinite) && box.width >= 0 && box.height >= 0
const contains = (a: Rectangle, b: Rectangle): boolean => a.x <= b.x + 1e-6 && a.y <= b.y + 1e-6 && a.right >= b.right - 1e-6 && a.bottom >= b.bottom - 1e-6

/** First packet-only paint check. Reads post-format writer observations, not
 * the recorder's coordinates or prepared-text declarations. The existing
 * certifier deliberately leaves card-envelope intersections and fixed-canvas
 * overflow unverified; neither is an exact hidden-ink failure. Text, resources
 * and final viewport repair remain outside this slice, so it cannot pass the
 * whole drawing or select strict rendering.
 */
export function certifyPacketRectangles(output: ConstructedPacketSvg, options: { readonly maxOperations?: number; readonly maxOcclusionPairs?: number } = {}): PacketRectangleCheck {
  if (!isConstructedPacketSvg(output)) throw new TypeError('Packet certification requires genuine constructed output')
  const maxOperations = options.maxOperations ?? MAX_OCCLUSION_OPERATIONS
  const maxPairs = options.maxOcclusionPairs ?? MAX_OCCLUSION_PAIRS
  for (const [value, maximum] of [[maxOperations, MAX_OCCLUSION_OPERATIONS], [maxPairs, MAX_OCCLUSION_PAIRS]] as const) {
    if (!Number.isSafeInteger(value) || value < 0 || value > maximum) throw new RangeError('Packet check budget must be an integer within the current paint allowance')
  }
  const issues: PaintCertificationIssue[] = []
  const issue = (value: PaintCertificationIssue): void => { if (issues.length < 64) issues.push(Object.freeze(value)) }
  issue({ code: 'OUTPUT_SCOPE', message: 'Packet rectangle slice only: independent glyph/profile, final viewport repair, connector and marker paint checks are unavailable' })
  const observed = output.leaves.observation.geometry
  if (observed.unit !== 'raw-pixel' || output.emission.writtenGeometry.identity !== observed.identity || output.emission.writtenGeometry.revision !== observed.revision
    || output.emission.sourceGeometry.identity !== output.leaves.source.identity || output.emission.sourceGeometry.revision !== output.leaves.source.revision) throw new TypeError('Packet emission has mismatched geometry identity or revision')
  const viewport = Object.freeze({ x: output.viewport.x, y: output.viewport.y, width: output.viewport.width, height: output.viewport.height })
  const canvas = rectangleFromSize(viewport.x, viewport.y, viewport.width, viewport.height)
  const identities = createIdentityTable(''), painted = createGeometrySlab('raw-pixel', identities)
  const rows: RectangleRow[] = []
  let operations = 0, pairs = 0, exhausted = false, measured = 0, nonPainting = 0, textGap = false
  const work = (): boolean => {
    if (operations >= maxOperations) { exhausted = true; return false }
    operations++
    return true
  }
  // The producer owns the common stylesheet and observes the actual flags.
  // This is not permission to derive visibility from arbitrary safe CSS.
  const presentation = output.emission.styling
  const knownContext = presentation.kind === 'common-packet' && !presentation.shadow && !presentation.fontImport && output.emission.viewportRelation === 'fixed-unrepaired'
  if (!knownContext) issue({ code: 'OUTPUT_SCOPE', message: 'Packet shadow or font/CSS resource context has no rectangle paint proof' })
  for (const occurrence of output.emission.occurrences) {
    if (!work()) break
    const op = output.leaves.observation.operations[occurrence.operationIndex]!
    if (op.kind !== 'rect') {
      if (!textGap) issue({ code: 'UNMEASURED_PAINT', id: occurrence.diagnosticIdentity.id, message: 'Emitted text positions and advances do not establish occupied glyph ink or measurement-profile provenance' })
      textGap = true
      continue
    }
    const own = occurrence.ownAttributes
    const defaultPresentation = own.transform === 'absent' && own.opacity === 'absent' && own.display === 'absent' && own.visibility === 'absent' && own.paintOrder === 'absent'
    if (!knownContext || !defaultPresentation || !op.complete || op.primitive.kind !== 'box' || !knownPaint(op.paint.fill) || !knownPaint(op.paint.stroke)) {
      issue({ code: 'UNMEASURED_PAINT', id: occurrence.diagnosticIdentity.id, message: 'Rectangle visibility or painted extent depends on unsupported or unresolved output facts' })
      continue
    }
    if (absentPaint(op.paint.fill) && (op.paint.stroke === undefined || absentPaint(op.paint.stroke))) { nonPainting++; continue }
    const at = op.primitive.index, boxes = observed.boxes
    const extent = paintedStrokeExtent(op.paint, false)
    const bounds = extent === undefined ? undefined : inflateRectangle(rectangleFromEdges(boxes.x[at]!, boxes.y[at]!, boxes.right[at]!, boxes.bottom[at]!), extent)
    if (!bounds || !finite(bounds)) {
      issue({ code: 'UNMEASURED_PAINT', id: occurrence.diagnosticIdentity.id, message: 'Rectangle painted bounds are unavailable' })
      continue
    }
    const owner = occurrence.declaredOwner
    const ownerIndex = identities.find(owner.id, owner.role) ?? identities.intern({ id: owner.id, role: owner.role })
    painted.appendBox({ owner: ownerIndex, role: 'node', ...bounds })
    rows.push(Object.freeze({ operationIndex: occurrence.operationIndex, id: occurrence.diagnosticIdentity.id, role: occurrence.diagnosticIdentity.role, order: occurrence.order, owner, ancestors: occurrence.ancestors, bounds, possibleFill: !absentPaint(op.paint.fill) && (op.paint.fill === undefined || tryParseCssColor(op.paint.fill)![3] === 1) }))
    measured++
    if (!contains(canvas, bounds)) issue({ code: 'UNMEASURED_PAINT', id: occurrence.diagnosticIdentity.id, message: 'Paint bounds reach past a canvas the output does not repair; whether ink is clipped is unverified' })
  }
  const geometry = painted.snapshot()
  // Index only the painted envelopes, including stroke, rather than querying
  // the body-box slab and missing a thick-stroke candidate. The exact card
  // predicate below retains the current certifier's order/ownership semantics.
  if (!exhausted) {
    const index = createSpatialIndex(geometry)
    for (const earlier of rows) {
      if (!work()) break
      if (!CARD_ROLES.has(earlier.role)) continue
      for (const ref of index.query(earlier.bounds, 'interior')) {
        if (!work()) break
        const later = rows[ref.index]!
        if (later.order <= earlier.order || !CARD_ROLES.has(later.role) || !later.possibleFill || !rectanglesOverlap(earlier.bounds, later.bounds)
          || sameOwner(earlier.owner, later.owner) || later.ancestors.some(owner => sameOwner(owner, earlier.owner)) || earlier.ancestors.some(owner => sameOwner(owner, later.owner))) continue
        if (pairs >= maxPairs) { exhausted = true; break }
        pairs++
        issue({ code: 'POTENTIAL_OCCLUSION', id: earlier.id, by: later.id, message: `Later solid card artwork owned by ${later.owner.id} overlaps this card's ink; its exact intersection is unverified` })
        break
      }
      if (exhausted) break
    }
  }
  if (exhausted) {
    // Keep the bounded-work limit visible even if other diagnostics filled
    // the issue allowance. Every uninspected occurrence remains unmeasured.
    if (issues.length === 64) issues.pop()
    issue({ code: 'CHECK_BUDGET', message: 'Packet rectangle checking exhausted its operation or candidate-pair allowance' })
  }
  const receipt: PaintLayoutCertification = Object.freeze({
    version: 1, unit: 'px', scope: 'builtin-scene', status: 'unverified', viewport, attempts: 1, repairs: Object.freeze([]),
    coverage: Object.freeze({ measured, unmeasured: output.leaves.observation.operations.length - measured - nonPainting, preparedText: 0, fallbackText: 0, conditional: 0 }),
    checks: Object.freeze({ primitives: output.leaves.observation.operations.length, labels: 0, occlusionPairs: pairs, maxOcclusionPairs: maxPairs, operations, maxOperations, markers: 0 }),
    issues: Object.freeze(issues), minimumDeviceScale: MIN_DEVICE_SCALE,
    limitations: Object.freeze(['Only actual emitted rectangle envelopes and ordered card ownership relations are checked. Rounded corners are not treated as solid ink.', 'Prepared text emission is not an occupied-glyph, measurement-profile or containment proof. No hidden-text, endpoint or marker conclusion is issued.', 'The constructed packet viewport is fixed and unrepaired. Backend/final finishing and a complete paint certificate remain unverified.', 'Spatial indexing supplies envelope candidates only; no performance or whole-drawing correctness claim.']),
  })
  return Object.freeze({ output, source: output.leaves.source, observation: Object.freeze({ identity: observed.identity, revision: observed.revision }), rectangles: Object.freeze({ geometry, operationIndices: Object.freeze(rows.map(row => row.operationIndex)) }), receipt })
}
