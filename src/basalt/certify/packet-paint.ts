import { emittedDefaultTextBands, paintedStrokeExtent } from '../../scene/bounds.ts'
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

export interface PacketPaintCheck {
  /** Bound to this genuine output, not a caller-selected palette or viewport. */
  readonly output: ConstructedPacketSvg
  readonly source: Readonly<{ identity: symbol; revision: number }>
  readonly observation: Readonly<{ identity: symbol; revision: number }>
  /** Painted envelopes in raw pixels; each row maps to one written operation.
   * These are broad-phase boxes, never a glyph or opaque-ink witness.
   */
  readonly rectangles: Readonly<{ geometry: GeometryView<'raw-pixel'>; operationIndices: readonly number[] }>
  /** Occupied glyph envelope and the separate current projection allocation. */
  readonly texts: Readonly<{ geometry: GeometryView<'raw-pixel'>; allocation: GeometryView<'raw-pixel'>; operationIndices: readonly number[] }>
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
  readonly interior?: Rectangle
}
interface TextRow { readonly operationIndex: number; readonly id: string; readonly order: number; readonly bounds: Rectangle }
const CARD_ROLES = new Set(['node', 'service', 'class-box', 'entity'])
const sameOwner = (a: SceneOwner, b: SceneOwner): boolean => a.id === b.id && a.role === b.role
const absentPaint = (paint: string | undefined): boolean => paint === 'none' || paint === 'transparent' || paint !== undefined && tryParseCssColor(paint)?.[3] === 0
const knownPaint = (paint: string | undefined): boolean => paint === undefined || absentPaint(paint) || tryParseCssColor(paint) !== null
const finite = (box: Rectangle): boolean => [box.x, box.y, box.width, box.height, box.right, box.bottom].every(Number.isFinite) && box.width >= 0 && box.height >= 0
const contains = (a: Rectangle, b: Rectangle, tolerance = 1e-6): boolean => a.x <= b.x + tolerance && a.y <= b.y + tolerance && a.right >= b.right - tolerance && a.bottom >= b.bottom - tolerance

/** Packet-only paint check from authentic post-format observations. A later
 * opaque rectangle interior can prove a supported default-measured ASCII
 * label fully hidden. Declared allocation escape uses the current packet
 * document-band predicate. Card intersections, fixed-canvas overflow and all
 * unsupported text/resources remain unknown; this slice cannot pass the
 * whole drawing or select strict rendering.
 */
export function certifyPacketPaint(output: ConstructedPacketSvg, options: { readonly maxOperations?: number; readonly maxOcclusionPairs?: number } = {}): PacketPaintCheck {
  if (!isConstructedPacketSvg(output)) throw new TypeError('Packet certification requires genuine constructed output')
  const maxOperations = options.maxOperations ?? MAX_OCCLUSION_OPERATIONS
  const maxPairs = options.maxOcclusionPairs ?? MAX_OCCLUSION_PAIRS
  for (const [value, maximum] of [[maxOperations, MAX_OCCLUSION_OPERATIONS], [maxPairs, MAX_OCCLUSION_PAIRS]] as const) {
    if (!Number.isSafeInteger(value) || value < 0 || value > maximum) throw new RangeError('Packet check budget must be an integer within the current paint allowance')
  }
  const issues: PaintCertificationIssue[] = []
  let failed = false
  const issue = (value: PaintCertificationIssue, failure = false): void => {
    const entry = Object.freeze(value)
    if (issues.length < 64) issues.push(entry)
    else if (failure && !failed) issues[issues.length - 1] = entry
    if (failure) failed = true
  }
  issue({ code: 'OUTPUT_SCOPE', message: 'Packet rectangle/default ASCII text slice only: complete text/profile, final viewport repair, connector and marker checks are unavailable' })
  const observed = output.leaves.observation.geometry
  if (observed.unit !== 'raw-pixel' || output.emission.writtenGeometry.identity !== observed.identity || output.emission.writtenGeometry.revision !== observed.revision
    || output.emission.sourceGeometry.identity !== output.leaves.source.identity || output.emission.sourceGeometry.revision !== output.leaves.source.revision) throw new TypeError('Packet emission has mismatched geometry identity or revision')
  const viewport = Object.freeze({ x: output.viewport.x, y: output.viewport.y, width: output.viewport.width, height: output.viewport.height })
  const canvas = rectangleFromSize(viewport.x, viewport.y, viewport.width, viewport.height)
  const identities = createIdentityTable(''), painted = createGeometrySlab('raw-pixel', identities), occupiedText = createGeometrySlab('raw-pixel', identities), allocatedText = createGeometrySlab('raw-pixel', identities)
  const rows: RectangleRow[] = [], texts: TextRow[] = []
  let operations = 0, pairs = 0, exhausted = false, measured = 0, nonPainting = 0, textGap = false, labels = 0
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
    const own = occurrence.ownAttributes
    const defaultPresentation = own.transform === 'absent' && own.opacity === 'absent' && own.display === 'absent' && own.visibility === 'absent' && own.paintOrder === 'absent'
    if (op.kind === 'prepared-text') {
      const root = op.textEmission?.find(emission => emission.kind === 'root'), typography = op.typography
      const fill = op.paint.fill === undefined ? [0, 0, 0, 1] : tryParseCssColor(op.paint.fill)
      const bands = knownContext && defaultPresentation && root?.strategy === 'continuous-fit' && root.y !== undefined && root.dy !== undefined && root.textLength !== undefined && typography
        && fill && fill[3]! > 0 && (op.paint.stroke === undefined || absentPaint(op.paint.stroke))
        ? emittedDefaultTextBands({ block: root.block, x: root.x, y: root.y, dy: root.dy, textLength: root.textLength, anchor: root.anchor, ...typography, fontFamily: typography.fontFamily ?? output.emission.fontFamily }) : undefined
      const bounds = bands?.occupied
      if (bands && bounds && finite(bounds)) {
        const owner = occurrence.declaredOwner
        const ownerIndex = identities.find(owner.id, owner.role) ?? identities.intern({ id: owner.id, role: owner.role })
        occupiedText.appendBox({ owner: ownerIndex, role: 'label', ...bounds })
        allocatedText.appendBox({ owner: ownerIndex, role: 'label', ...bands.allocation })
        texts.push(Object.freeze({ operationIndex: occurrence.operationIndex, id: occurrence.diagnosticIdentity.id, order: occurrence.order, bounds }))
        measured++
        if (!contains(canvas, bounds)) issue({ code: 'UNMEASURED_PAINT', id: occurrence.diagnosticIdentity.id, message: 'Paint bounds reach past a canvas the output does not repair; whether ink is clipped is unverified' })
      } else {
        if (!textGap) issue({ code: 'UNMEASURED_PAINT', id: occurrence.diagnosticIdentity.id, message: 'Text lacks supported default-execution, emitted placement, bundled-face or continuous-fit facts' })
        textGap = true
      }
      const obligation = occurrence.labelObligation
      if (obligation) {
        labels++
        const available = obligation.available
        if (obligation.frame !== 'document' || available.x !== viewport.x || available.y !== viewport.y || available.width !== viewport.width || available.height !== viewport.height) {
          issue({ code: 'OUTPUT_SCOPE', id: obligation.id, message: 'Declared packet label frame is not bound to the emitted document viewport' })
        } else if (!bands || !finite(bands.allocation)) {
          issue({ code: 'UNMEASURED_PAINT', id: obligation.id, message: 'Declared packet label has no supported emitted allocation band' })
        } else if (!contains(rectangleFromSize(available.x, available.y, available.width, available.height), bands.allocation, 0.5)) {
          // Existing packet projection declares the whole document, not the
          // field/padding room. Its current predicate checks the allocation;
          // a conservative glyph-envelope overhang alone is not this defect.
          issue({ code: 'LABEL_CONTAINMENT', id: obligation.id, message: 'Retained text extends beyond its declared available region' }, true)
        }
      }
      continue
    }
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
    const possibleFill = !absentPaint(op.paint.fill) && (op.paint.fill === undefined || tryParseCssColor(op.paint.fill)![3] === 1)
    const rx = Math.min(boxes.width[at]! / 2, op.numbers.rx ?? op.numbers.ry ?? 0), ry = Math.min(boxes.height[at]! / 2, op.numbers.ry ?? op.numbers.rx ?? 0)
    // Same exact solid central interior as the current certifier. Rounded
    // corner envelopes and stroke bands do not become opaque fill witnesses.
    const interior = possibleFill ? rectangleFromEdges(boxes.x[at]! + rx, boxes.y[at]! + ry, boxes.right[at]! - rx, boxes.bottom[at]! - ry) : undefined
    rows.push(Object.freeze({ operationIndex: occurrence.operationIndex, id: occurrence.diagnosticIdentity.id, role: occurrence.diagnosticIdentity.role, order: occurrence.order, owner, ancestors: occurrence.ancestors, bounds, possibleFill, ...(interior ? { interior } : {}) }))
    measured++
    if (!contains(canvas, bounds)) issue({ code: 'UNMEASURED_PAINT', id: occurrence.diagnosticIdentity.id, message: 'Paint bounds reach past a canvas the output does not repair; whether ink is clipped is unverified' })
  }
  const geometry = painted.snapshot()
  // Index only the painted envelopes, including stroke, rather than querying
  // the body-box slab and missing a thick-stroke candidate. The exact card
  // predicate below retains the current certifier's order/ownership semantics.
  if (!exhausted) {
    const index = createSpatialIndex(geometry)
    for (const text of texts) {
      if (!work()) break
      for (const ref of index.query(text.bounds, 'interior')) {
        if (!work()) break
        const later = rows[ref.index]!
        if (later.order <= text.order || !later.interior || !rectanglesOverlap(later.bounds, text.bounds)) continue
        if (pairs >= maxPairs) { exhausted = true; break }
        pairs++
        const interior = later.interior
        if (interior.x <= text.bounds.x && interior.y <= text.bounds.y && interior.right >= text.bounds.right && interior.bottom >= text.bounds.bottom) {
          issue({ code: 'TEXT_OCCLUDED', id: text.id, by: later.id, message: `Retained text is fully covered by later opaque artwork owned by ${later.owner.id}` }, true)
          break
        }
        issue({ code: 'POTENTIAL_OCCLUSION', id: text.id, by: later.id, message: 'Later filled artwork overlaps the occupied text band; its exact ink intersection is unverified' })
      }
      if (exhausted) break
    }
    for (const earlier of rows) {
      if (exhausted || !work()) break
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
    if (issues.length === 64) issues.splice(issues.findLastIndex(issue => issue.code !== 'TEXT_OCCLUDED' && issue.code !== 'LABEL_CONTAINMENT'), 1)
    issue({ code: 'CHECK_BUDGET', message: 'Packet rectangle checking exhausted its operation or candidate-pair allowance' })
  }
  const receipt: PaintLayoutCertification = Object.freeze({
    version: 1, unit: 'px', scope: 'builtin-scene', status: failed ? 'failed' : 'unverified', viewport, attempts: 1, repairs: Object.freeze([]),
    coverage: Object.freeze({ measured, unmeasured: output.leaves.observation.operations.length - measured - nonPainting, preparedText: texts.length, fallbackText: 0, conditional: 0 }),
    checks: Object.freeze({ primitives: output.leaves.observation.operations.length, labels, occlusionPairs: pairs, maxOcclusionPairs: maxPairs, operations, maxOperations, markers: 0 }),
    issues: Object.freeze(issues), minimumDeviceScale: MIN_DEVICE_SCALE,
    limitations: Object.freeze(['Emitted rectangle envelopes, ordered card ownership, declared field-label allocations and full cover of supported default-measured single-line ASCII text are checked. Rounded corners are not treated as solid ink.', 'Text bands reuse the current bundled Inter glyph-allowance model; a different installed face is outside this proof. Custom profiles, shaping, fragments, other faces and resources remain unverified.', 'The constructed packet viewport is fixed and unrepaired. Only explicitly declared packet field-label allocation frames are checked; endpoints, markers and a complete paint certificate remain unverified.', 'Spatial indexing supplies envelope candidates only; no performance or whole-drawing correctness claim.']),
  })
  return Object.freeze({ output, source: output.leaves.source, observation: Object.freeze({ identity: observed.identity, revision: observed.revision }), rectangles: Object.freeze({ geometry, operationIndices: Object.freeze(rows.map(row => row.operationIndex)) }), texts: Object.freeze({ geometry: occupiedText.snapshot(), allocation: allocatedText.snapshot(), operationIndices: Object.freeze(texts.map(row => row.operationIndex)) }), receipt })
}
