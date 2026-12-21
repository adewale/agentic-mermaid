import { connectorMarkerPaintRegions, emittedDefaultTextBands, paintedStrokeExtent } from '../../scene/bounds.ts'
import { MAX_OCCLUSION_OPERATIONS, MAX_OCCLUSION_PAIRS, contains, TOLERANCE, markerInkWitnesses, markerHasInk, type PaintCertificationIssue, type PaintLayoutCertification } from '../../scene/paint-certification.ts'
import type { MarkerDescriptor } from '../../scene/ir.ts'
import { MIN_DEVICE_SCALE } from '../../scene/stroke-joins.ts'
import { tryParseCssColor } from '../../shared/color-math.ts'
import { inflateRectangle, rectangleFromEdges, rectangleFromSize, rectanglesOverlap, type Rectangle } from '../../shared/rectangle.ts'
import type { GeometryView } from '../core/geometry.ts'
import { createIdentityTable } from '../core/ids.ts'
import { createSpatialIndex } from '../core/index.ts'
import { createGeometrySlab } from '../core/slab.ts'
import { isConstructedGraphSvg, type GraphEmittedAncestor, type WrittenGraphDocument } from '../svg/graph-document.ts'
import type { WrittenGraphConnectors } from '../svg/graph-connectors.ts'
import type { WrittenLeafOperation } from '../svg/leaves.ts'
import { rectangleContains } from './rectangle-cover.ts'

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
interface MarkerOccurrence {
  readonly operationIndex: number
  readonly order: number
  readonly id: string
  readonly owner: Readonly<{ id: string; role: 'edge' }>
  readonly position: 'start' | 'end'
  readonly resource: string
  readonly inkEstablished: boolean
}
interface MarkerRow extends MarkerOccurrence { readonly bounds: Rectangle; readonly group: string }
type ConnectorObservation = WrittenGraphConnectors['observation']['operations'][number]
export interface GraphPaintCheck {
  readonly output: WrittenGraphDocument
  readonly source: WrittenGraphDocument['source']
  readonly observation: WrittenGraphDocument['emission']
  /** Broad-phase painted envelopes, including actual stroke extent. */
  readonly rectangles: Readonly<{ geometry: GeometryView<'raw-pixel'>; occurrences: readonly Occurrence[] }>
  readonly texts: Readonly<{ geometry: GeometryView<'raw-pixel'>; allocation: GeometryView<'raw-pixel'>; occurrences: readonly Occurrence[] }>
  /** Conservative marker footprints; inkEstablished also requires the existing
   * visible-ink witness. Boxes alone never prove a marker was drawn. */
  readonly markers: Readonly<{ geometry: GeometryView<'raw-pixel'>; occurrences: readonly MarkerOccurrence[] }>
  readonly receipt: PaintLayoutCertification
}
const absentPaint = (paint: string | undefined): boolean => paint === 'none' || paint === 'transparent' || paint !== undefined && tryParseCssColor(paint)?.[3] === 0
const knownPaint = (paint: string | undefined): boolean => paint === undefined || absentPaint(paint) || tryParseCssColor(paint) !== null
const finite = (box: Rectangle): boolean => [box.x, box.y, box.width, box.height, box.right, box.bottom].every(Number.isFinite) && box.width >= 0 && box.height >= 0
const sameGeometry = (a: { readonly identity: symbol; readonly revision: number }, b: { readonly identity: symbol; readonly revision: number }): boolean => a.identity === b.identity && a.revision === b.revision
const defaultPresentation = (own: { readonly transform: string; readonly opacity: string; readonly display: string; readonly visibility: string; readonly paintOrder: string }): boolean => own.transform === 'absent' && own.opacity === 'absent' && own.display === 'absent' && own.visibility === 'absent' && own.paintOrder === 'absent'

/** Only a later opaque rectangle interior can prove supported text or a
 * supported endpoint marker fully
 * hidden. Source coordinates, envelope overlap and declared owners do not
 * prove ink. Unsupported glyphs, shapes, resources, marker placements and fixed viewport
 * remain unknown: this slice cannot issue a whole passed graph certificate.
 */
export function certifyGraphPaint(output: WrittenGraphDocument, options: { readonly maxOperations?: number; readonly maxOcclusionPairs?: number } = {}): GraphPaintCheck {
  if (!isConstructedGraphSvg(output)) throw new TypeError('Graph certification requires genuine constructed output')
  const maxOperations = options.maxOperations ?? MAX_OCCLUSION_OPERATIONS, maxPairs = options.maxOcclusionPairs ?? MAX_OCCLUSION_PAIRS
  for (const [value, maximum] of [[maxOperations, MAX_OCCLUSION_OPERATIONS], [maxPairs, MAX_OCCLUSION_PAIRS]] as const) {
    if (!Number.isSafeInteger(value) || value < 0 || value > maximum) throw new RangeError('Graph check budget must be an integer within the current paint allowance')
  }
  const emission = output.emission, leaves = output.components.labelLeaves, observed = leaves?.observation.geometry
  if (!leaves || !observed || observed.unit !== 'raw-pixel' || !sameGeometry(emission.source, output.source) || !sameGeometry(leaves.source, output.source)
    || !sameGeometry(emission.leafGeometry, observed) || !sameGeometry(emission.connectorGeometry, output.components.observation.geometry)) throw new TypeError('Graph emission has mismatched geometry identity or revision')
  const identities = createIdentityTable(''), painted = createGeometrySlab('raw-pixel', identities), occupied = createGeometrySlab('raw-pixel', identities), allocated = createGeometrySlab('raw-pixel', identities), markerGeometry = createGeometrySlab('raw-pixel', identities)
  const rectangles: RectangleRow[] = [], texts: TextRow[] = [], markers: MarkerRow[] = [], issues: PaintCertificationIssue[] = []
  let failed = false, exhausted = false, operations = 0, pairs = 0, measured = 0, nonPainting = 0, labels = 0
  const issue = (value: PaintCertificationIssue, failure = false): void => {
    if (issues.length < 64) issues.push(Object.freeze(value))
    else if (failure && !failed) issues[issues.length - 1] = Object.freeze(value)
    if (failure) failed = true
  }
  issue({ code: 'OUTPUT_SCOPE', message: 'Graph rectangle/default ASCII text cover, bound rectangular node-label allocation and straight polygon-marker cover only; complete glyph, shape, connector, marker and final viewport certification remain incomplete' })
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
  // Marker descriptors below contain only actual final definition operands.
  // These are pure helper inputs, never a reconstructed Scene/header/palette.
  const lastMarkers = new Map<string, MarkerRow>(), uncertainRepaints = new Map<string, number>()
  const literalColor = (value: string): string | undefined => value === 'none' || tryParseCssColor(value) ? value : undefined
  const absentAttributes = (value: Readonly<Record<string, unknown>> | undefined): boolean => !!value && value.transform === 'absent' && value.style === 'absent'
    && value.opacity === 'absent' && value.fillOpacity === 'absent' && value.strokeOpacity === 'absent' && value.filter === 'absent'
    && value.display === 'absent' && value.visibility === 'absent' && value.clipPath === 'absent' && value.mask === 'absent'
    && value.vectorEffect === 'absent' && value.paintOrder === 'absent' && Object.values(value).every(field => field === 'absent')
  const collectMarkers = (op: ConnectorObservation, operationIndex: number, order: number, ancestors: GraphEmittedAncestor | undefined): void => {
    if (!op.publicIdentity) return
    const markerOwner = Object.freeze({ id: op.publicIdentity.id, role: op.publicIdentity.role })
    for (const position of ['start', 'end'] as const) {
      const reference = position === 'start' ? op.markerStart : op.markerEnd
      if (!reference || !work()) continue
      const group = JSON.stringify([markerOwner.id, markerOwner.role, position, reference])
      const unknown = (): void => {
        uncertainRepaints.set(group, order)
        issue({ code: 'UNMEASURED_PAINT', id: op.diagnosticId, message: 'Endpoint marker placement, emitted definition or visible ink is outside the straight polygon proof' })
      }
      const binding = position === 'start' ? op.markerStartBinding : op.markerEndBinding
      const definition = binding && output.components.observation.markerDefinitions[binding.definition]
      const element = definition?.elements.length === 1 ? definition.elements[0] : undefined
      if (!knownContext || output.components.observation.boundary !== 'final' || ancestors || !absentAttributes(op.ownAttributes)
        || !binding || binding.id !== reference || !definition || definition.id !== reference || definition.coordinateSpace !== 'marker-local'
        || definition.declaredShape !== 'arrow' || definition.orient !== 'auto' || !absentAttributes(definition.ownAttributes)
        || definition.ownAttributes.viewBox !== 'absent' || definition.ownAttributes.preserveAspectRatio !== 'absent' || definition.ownAttributes.overflow !== 'absent'
        || definition.units.effective !== (definition.units.attribute ?? 'strokeWidth') || !(definition.width > 0 && definition.height > 0)
        || definition.refY < 0 || definition.refY > definition.height || definition.refX !== 0 && definition.refX !== definition.width
        || !element || element.geometry.kind !== 'polygon' || element.geometry.points.length !== 3 || !absentAttributes(element.ownAttributes)
        || !op.route || op.route.kind !== 'polyline' || op.route.points.length !== 2 || !op.stroke || !(op.stroke.numericWidth > 0)
        || !Number.isFinite(op.stroke.numericWidth)) { unknown(); continue }
      const points = output.components.observation.geometry.points
      const [first, last] = op.route.points
      if (first === undefined || last === undefined || points.owner[first] !== op.declaredOwner || points.owner[last] !== op.declaredOwner) { unknown(); continue }
      const start = Object.freeze({ x: points.x[first]!, y: points.y[first]! }), end = Object.freeze({ x: points.x[last]!, y: points.y[last]! })
      if (![start.x, start.y, end.x, end.y].every(Number.isFinite) || start.x === end.x && start.y === end.y || start.x !== end.x && start.y !== end.y) { unknown(); continue }
      // All operands are the writer's post-format numbers. Nonrectangular
      // resource clipping/curved contours need a separate measured contract.
      // The legacy math's Geometry type owns mutable arrays. Detach actual
      // numeric operands, then freeze only these private copies at runtime.
      const geometry: Extract<NonNullable<MarkerDescriptor['geometry']>, { kind: 'polygon' }> = { kind: 'polygon', points: element.geometry.points.map(point => ({ x: point.x, y: point.y })) }
      for (const point of geometry.points) Object.freeze(point)
      Object.freeze(geometry.points); Object.freeze(geometry)
      const marker: MarkerDescriptor = Object.freeze({ id: definition.id, shape: definition.declaredShape,
        size: Object.freeze({ width: definition.width, height: definition.height }), ref: Object.freeze({ x: definition.refX, y: definition.refY }),
        units: definition.units.effective, orient: definition.orient, geometry, paint: element.paint })
      const tangent = Object.freeze({ x: end.x - start.x, y: end.y - start.y })
      const regions = connectorMarkerPaintRegions({ route: { geometry: { kind: 'polyline', points: [start, end] }, closed: false,
        contours: [{ start, end, closed: false, startTangent: tangent, endTangent: tangent }] }, stroke: { width: op.stroke.numericWidth }, markers: { mid: [], [position]: marker } })
      const region = regions.find(value => value.position === position)
      if (!region?.bounds || !finite(region.bounds) || !work()) { unknown(); continue }
      // Preserve the existing color/clip arithmetic and witness→existence call
      // order. A declared resource or its conservative AABB is insufficient.
      const witnesses = markerInkWitnesses(marker, region, literalColor, work)
      const inkEstablished = markerHasInk(marker, witnesses, literalColor, work)
      if (exhausted) return
      const key = JSON.stringify([markerOwner.id, markerOwner.role, position, reference, region.anchor, region.repaint])
      lastMarkers.set(key, Object.freeze({ operationIndex, order, id: op.diagnosticId, owner: markerOwner, position, resource: reference, inkEstablished, bounds: region.bounds, group }))
      if (!inkEstablished) issue({ code: 'UNMEASURED_PAINT', id: op.diagnosticId, message: 'No nonempty visible marker ink was established from the emitted definition' })
    }
  }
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
      if (event.kind === 'connector') {
        const op = output.components.observation.operations[event.operationIndex]
        if (!op) throw new TypeError('Graph occurrence references a missing written connector')
        collectMarkers(op, event.operationIndex, event.order, event.ancestors)
      }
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
      if (event.labelObligation) {
        labels++
        const obligation = event.labelObligation, frame = obligation.availableOperation === undefined ? undefined : leaves.observation.operations[obligation.availableOperation]
        const numbers = frame?.numbers, declared = obligation.declaredAvailable
        // Semantic custody is not paint. The exact direct rectangle is useful
        // even when transparent; stroke and rounded corners do not enlarge it.
        const mapped = frame?.kind === 'rect' && frame.complete && frame.primitive.kind === 'box'
          && frame.declaredOwner.index === op.declaredOwner.index && numbers
          && numbers.x === declared.x && numbers.y === declared.y && numbers.width === declared.width && numbers.height === declared.height
          && root && Number(root.x) === obligation.declaredPlacement.x && Number(root.y) === obligation.declaredPlacement.y
        if (bands && mapped && work()) {
          const at = frame.primitive.index, boxes = observed.boxes
          const available = rectangleFromEdges(boxes.x[at]!, boxes.y[at]!, boxes.right[at]!, boxes.bottom[at]!)
          const viewport = rectangleFromSize(output.viewport.sourceFrame.x, output.viewport.sourceFrame.y, output.viewport.sourceFrame.width, output.viewport.sourceFrame.height)
          // The old whole-canvas special case uses repaired final bounds. This
          // source-frame obligation remains uncertain even when a later raw-source
          // viewport policy expands the emitted root; that policy is not ink proof.
          const canvasFrame = available.x === viewport.x && available.y === viewport.y && available.width === viewport.width && available.height === viewport.height
          const block = root!.block, placement = obligation.declaredPlacement
          const rawLeft = placement.x - (root!.anchor === 'start' ? 0 : root!.anchor === 'end' ? block.width : block.width / 2)
          const rawAllocation = rectangleFromSize(rawLeft, placement.y - block.height / 2, block.width, block.height)
          const rawContains = contains(rectangleFromSize(declared.x, declared.y, declared.width, declared.height), rawAllocation, TOLERANCE)
          const writtenContains = contains(available, bands.allocation, TOLERANCE)
          // Floating association/formatting must not turn a former boundary
          // pass into a new definite defect. Both exact predicates must agree.
          if (rawContains !== writtenContains) issue({ code: 'UNMEASURED_PAINT', id: obligation.id, message: 'Raw and emitted allocation predicates disagree at the formatting boundary' })
          if (!canvasFrame && finite(bands.allocation) && !writtenContains && !rawContains) {
            issue({ code: 'LABEL_CONTAINMENT', id: obligation.id, message: 'Primary label allocation exceeds its genuinely emitted declared node frame' }, true)
          }
        } else issue({ code: 'UNMEASURED_PAINT', id: obligation.id, message: 'Primary label frame, default allocation or raw-to-written boundary remains unproved' })
      }
      if (bands && finite(bands.occupied)) {
        allocated.appendBox({ owner: owner(op.declaredOwner.id, op.declaredOwner.role), role: 'label', ...bands.allocation })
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
  for (const target of lastMarkers.values()) {
    if (!work()) break
    markerGeometry.appendBox({ owner: owner(target.owner.id, target.owner.role), role: 'marker', ...target.bounds })
    markers.push(target)
  }
  const geometry = painted.snapshot(), index = exhausted ? undefined : createSpatialIndex(geometry)
  if (index && !exhausted) {
    for (const text of texts) {
      if (!work()) break
      for (const ref of index.query(text.bounds, 'interior')) {
        if (!work()) break
        const later = rectangles[ref.index]!
        if (later.order <= text.order || !later.filled || !rectanglesOverlap(later.bounds, text.bounds)) continue
        if (pairs >= maxPairs) { exhausted = true; break }
        pairs++
        // The current text predicate has no same-owner/ancestor exemption.
        if (later.interior && rectangleContains(later.interior, text.bounds)) {
          issue({ code: 'TEXT_OCCLUDED', id: text.id, by: later.id, message: 'Retained text is fully covered by later opaque rectangle artwork' }, true)
          break
        }
        issue({ code: 'POTENTIAL_OCCLUSION', id: text.id, by: later.id, message: 'Later artwork overlaps the occupied band; exact ink intersection is unverified' })
      }
      if (exhausted) break
    }
  }
  if (index && !exhausted) {
    for (const target of markers) {
      if (!work()) break
      // An unsupported later occurrence of this owned resource might restore
      // it. Lack of a placement proof cannot become a hard hidden-ink claim.
      if (!target.inkEstablished || (uncertainRepaints.get(target.group) ?? -1) > target.order) continue
      for (const ref of index.query(target.bounds, 'interior')) {
        if (!work()) break
        const later = rectangles[ref.index]!
        if (later.order <= target.order || !later.filled || !rectanglesOverlap(later.bounds, target.bounds)) continue
        if (pairs >= maxPairs) { exhausted = true; break }
        pairs++
        if (later.interior && rectangleContains(later.interior, target.bounds)) {
          issue({ code: 'MARKER_OCCLUDED', id: target.id, by: later.id, message: 'Endpoint marker is fully covered by later opaque artwork with no owned repaint' }, true)
        } else issue({ code: 'POTENTIAL_OCCLUSION', id: target.id, by: later.id, message: 'Later artwork overlaps an endpoint marker; exact ink intersection is unverified' })
      }
      if (exhausted) break
    }
  }
  if (exhausted) {
    if (issues.length === 64) issues.splice(issues.findLastIndex(item => item.code !== 'TEXT_OCCLUDED' && item.code !== 'MARKER_OCCLUDED' && item.code !== 'LABEL_CONTAINMENT'), 1)
    issue({ code: 'CHECK_BUDGET', message: 'Graph text-cover checking exhausted its operation or candidate-pair allowance' })
  }
  const primitives = leaves.observation.operations.length + output.components.observation.operations.length + output.surfaces.length
  const viewport = Object.freeze({ x: output.viewport.x, y: output.viewport.y, width: output.viewport.width, height: output.viewport.height })
  const receipt: PaintLayoutCertification = Object.freeze({ version: 1, unit: 'px', scope: 'builtin-scene', status: failed ? 'failed' : 'unverified', viewport, attempts: 1, repairs: Object.freeze([]),
    coverage: Object.freeze({ measured, unmeasured: Math.max(0, primitives - measured - nonPainting), preparedText: texts.length, fallbackText: 0, conditional: 0 }),
    checks: Object.freeze({ primitives, labels, occlusionPairs: pairs, maxOcclusionPairs: maxPairs, operations, maxOperations, markers: markers.length }),
    issues: Object.freeze(issues), minimumDeviceScale: MIN_DEVICE_SCALE,
    limitations: Object.freeze(['Supported default-measured Inter ASCII text and nonempty straight polygon-arrow ink fully inside later emitted opaque rectangle interiors can fail this check.', 'Actual output order and ancestor presentation are retained; declared identities and index envelopes do not prove ink. Custom profiles, fragments, other faces, resources, nonrectangular surfaces and unsupported marker placements remain unknown.', 'Only bound, unchanged-format direct rectangular node frames support allocation containment; other label frames, complete connector/marker ink and final viewport repair remain unverified. This check never passes a whole graph or selects a public rendering route.']),
  })
  return Object.freeze({ output, source: output.source, observation: emission, rectangles: Object.freeze({ geometry, occurrences: Object.freeze(rectangles) }), texts: Object.freeze({ geometry: occupied.snapshot(), allocation: allocated.snapshot(), occurrences: Object.freeze(texts) }), markers: Object.freeze({ geometry: markerGeometry.snapshot(), occurrences: Object.freeze(markers) }), receipt })
}
