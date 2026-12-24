import { writtenPreparedTextBounds } from '../../scene/emitted-text-bounds.ts'
import { createReadPaintRecorder } from './paint-recorder.ts'
import { writtenMarkerDescriptor } from './marker-definition.ts'
import { readConnectorContour, connectorPathContours, readConnectorEndpointAnchors } from '../../scene/connector-geometry.ts'
import { retainUnmeasuredPaintText, shapePaints, textPaints, type UnmeasuredPaintText, type PaintGeometryRead, type ScenePaintGeometry, type ScenePaintGeometryInspection, type DirectPaintReadSource, type ConnectorPaintRead } from '../../scene/inspection.ts'
import { retainDirectPaintReadEmission } from '../../scene/direct-paint-emission.ts'
import { retainUnobservedPaint } from '../../scene/paint-viewport.ts'
import { composedTransform, paintedBox, lineStrokeReadBounds, primitivePaintBounds, pointEnvelopeBounds, shapePaintReadBounds, unionSceneBounds, transformedBounds, paintedStrokeExtent, connectorPaintReadBounds, connectorMarkerReadRegions, readConnectorStrokeHasJoins, ribbonCubicPointBounds, type PaintBoundsScalar } from '../../scene/bounds.ts'
import { certifyPaintReads, MAX_ISSUES, type PaintCertificationOptions, type PaintLayoutCertification } from '../../scene/paint-certification.ts'
import { directPaintOccurrenceMatrix, directPaintParentTransform } from '../../scene/inspection.ts'
import type { MarkerDescriptor, MarkPaint, SceneTransform } from '../../scene/ir.ts'
import { composeMatrices, type AffineMatrix } from '../../scene/transforms.ts'
import { withUnmeasuredText } from '../../scene/positioned.ts'
import type { Rectangle } from '../../shared/rectangle.ts'
import { readRecordedGraphConnectorPaint, readRecordedGraphEmissionWork, type GraphEvent, type GraphSourcePaintOccurrence, type GraphGeometrySignatureField, type RecordedGraphDocument } from './graph-connectors.ts'
import type { WrittenGraphBody, WrittenGraphDocument } from './graph-document.ts'
import { readWrittenGraphPath, readWrittenGraphConnectorPath } from './paint-path.ts'

/** Actual logical source occurrences read from one authentic written document,
 * with each occurrence's painted envelope recorded once from the numbers the
 * writer emitted: the inspection's bounds, and the piece envelopes and marker
 * regions its reads carry. The viewport and the checker read these.
 * Missing scalar bindings are explicit gaps, never a smaller successful proof.
 * Final security/digest binding is outside this construction boundary. */
export interface WrittenGraphPaintRead {
  readonly inspection: ScenePaintGeometryInspection
  /** Emitted paint bindings, independent of the checker verdict. The written
   * document narrows it to its own final context. */
  readonly complete: boolean
  readonly gaps: readonly Readonly<{ id: string; message: string }>[]
}

/** Read once, as the drawing is written and before its header. Absent for
 * paint outside the original bounded path data domain, which has no read. */
export function readWrittenGraphPaint(recorded: RecordedGraphDocument, output: WrittenGraphBody): WrittenGraphPaintRead | undefined {
  const source = readRecordedGraphEmissionWork(recorded, output.components), program = recorded.paint.program
  if (source.outsideOriginalLimits.length) return undefined
  const header = source.header, recorder = createReadPaintRecorder(header), gaps: Array<Readonly<{ id: string; message: string }>> = [], unmeasured: UnmeasuredPaintText[] = []
  const unobserved = new Set<string>()
  const leafObservations = output.components.labelLeaves?.observation
  if (!leafObservations) throw new TypeError('Written graph lost its actual leaf observations')
  const surfaceIndices = new Map(output.surfaces.map((surface, at) => [surface.sourceIndex, at]))
  // One descriptor per emitted marker definition, shared by every end that
  // references it. The checker's work count must not depend on this sharing.
  const descriptors = new Map<number, MarkerDescriptor | undefined>()
  const descriptor = (at: number): MarkerDescriptor | undefined => {
    if (!descriptors.has(at)) descriptors.set(at, writtenMarkerDescriptor(output.components.observation.markerDefinitions[at]!))
    return descriptors.get(at)
  }
  // body() emits one tape event per recorded event; only its page backdrop is
  // additional. Read the actual enclosing wrappers, including formatted icon
  // translate/scale operands, rather than the producer's earlier matrix.
  const writtenEvents = output.emission.tape.filter(event => event.kind !== 'backdrop')
  const writtenParent = (eventStart: number): AffineMatrix | undefined => {
    let matrix: AffineMatrix | undefined
    for (let ancestor = writtenEvents[eventStart]?.ancestors; ancestor; ancestor = ancestor.parent) {
      const icon = ancestor.wrapper.presentation.icon
      if (!icon) continue
      const outer: AffineMatrix = [icon.scale, 0, 0, icon.scale, icon.x, icon.y]
      matrix = matrix ? composeMatrices(outer, matrix) : outer
    }
    return matrix
  }
  const measured = (bounds: Rectangle | undefined): bounds is Rectangle => !!bounds && [bounds.x, bounds.y, bounds.right, bounds.bottom].every(Number.isFinite) && bounds.x <= bounds.right && bounds.y <= bounds.bottom
  const gap = (id: string, message: string): void => { gaps.push(({ id, message })) }
  if (!recorded.paint.work.initialHeaderCaptured) gap('source-context', 'Original creation/header accounting was not captured')
  const scalarGeometry = (kind: 'rect' | 'circle' | 'ellipse' | 'line', read: (field: PaintBoundsScalar) => number, rx?: number, ry?: number): PaintGeometryRead => {
    const bounds = () => primitivePaintBounds(kind, read)
    const common = { bounds, outline: () => kind === 'rect' ? ['rect', read('x'), read('y'), read('width'), read('height'), rx, ry] : kind === 'circle' ? ['circle', read('cx'), read('cy'), read('r')] : kind === 'ellipse' ? ['ellipse', read('cx'), read('cy'), read('rx'), read('ry')] : ['line', read('x1'), read('y1'), read('x2'), read('y2')],
      paintedBounds: (paint: MarkPaint, transform?: SceneTransform) => shapePaintReadBounds({ kind: () => kind, bounds,
        stroke: (local, extent, cap, nonScaling, matrix) => kind === 'line' && !nonScaling ? transformedBounds(lineStrokeReadBounds(local, read, extent, cap), matrix) : paintedBox(local, extent, nonScaling, matrix),
      }, paint, undefined, undefined, transform),
    }
    if (kind === 'rect') return ({ ...common, kind, x: () => read('x'), y: () => read('y'), width: () => read('width'), height: () => read('height'), rx: () => rx, ry: () => ry })
    if (kind === 'circle') return ({ ...common, kind, cx: () => read('cx'), cy: () => read('cy'), r: () => read('r') })
    if (kind === 'ellipse') return ({ ...common, kind, cx: () => read('cx'), cy: () => read('cy'), rx: () => read('rx'), ry: () => read('ry') })
    return ({ ...common, kind, x1: () => read('x1'), y1: () => read('y1'), x2: () => read('x2'), y2: () => read('y2') })
  }
  const shape = (event: GraphEvent): { geometry: PaintGeometryRead; paint: MarkPaint } | undefined => {
    if (event.kind === 'leaf') {
      const fact = leafObservations.operations[event.index]
      if (!fact || fact.kind !== 'rect') return undefined
      const read = (field: PaintBoundsScalar): number => { const value = fact.numbers[field]; if (value === undefined) throw new TypeError('Written rectangle lost an emitted scalar'); return value }
      return { geometry: scalarGeometry('rect', read, fact.numbers.rx, fact.numbers.ry), paint: fact.paint }
    }
    if (event.kind !== 'surface') return undefined
    const at = surfaceIndices.get(event.index), fact = at === undefined ? undefined : output.surfaces[at]
    if (!fact) return undefined
    const geometry = fact.geometry
    if (geometry.kind === 'line') return { geometry: scalarGeometry('line', field => field === 'x1' ? geometry.x1 : field === 'y1' ? geometry.y1 : field === 'x2' ? geometry.x2 : geometry.y2), paint: fact.paint }
    if (geometry.kind === 'circle') return { geometry: scalarGeometry('circle', field => field === 'cx' ? geometry.cx : field === 'cy' ? geometry.cy : geometry.r), paint: fact.paint }
    if (geometry.kind === 'ellipse') return { geometry: scalarGeometry('ellipse', field => field === 'cx' ? geometry.cx : field === 'cy' ? geometry.cy : field === 'rx' ? geometry.rx : geometry.ry), paint: fact.paint }
    if (geometry.kind === 'polygon') {
      const points = () => Array.from({ length: geometry.pointCount }, (_, index) => { const row = geometry.pointStart + index; return { x: output.emission.surfaceGeometry.points.x[row]!, y: output.emission.surfaceGeometry.points.y[row]! } })
      return { paint: fact.paint, geometry: ({ kind: 'polygon', points, bounds: () => pointEnvelopeBounds(points()),
        outline: () => ['polygon', `{"kind":"polygon","points":${JSON.stringify(points())}}`],
        paintedBounds: (paint: MarkPaint, transform?: SceneTransform) => shapePaintReadBounds({ kind: () => 'polygon', bounds: () => pointEnvelopeBounds(points()), stroke: (local, extent, _cap, nonScaling, matrix) => paintedBox(local, extent, nonScaling, matrix) }, paint, undefined, undefined, transform),
      }) }
    }
    if (geometry.kind === 'semantic-path' || geometry.kind === 'document-path' || geometry.kind === 'top-band' || geometry.kind === 'image-landscape' || geometry.kind === 'curated-icon' || geometry.kind === 'group-lane-path') {
      if (at === undefined) return undefined
      const path = readWrittenGraphPath(output, at)
      return { paint: fact.paint, geometry: ({ kind: 'path', bounds: path.bounds, path: () => path, outline: () => ['path', path.signature],
        paintedBounds: (paint: MarkPaint, transform?: SceneTransform) => shapePaintReadBounds({ kind: () => 'path', bounds: path.bounds, stroke: (local, extent, _cap, nonScaling, matrix) => paintedBox(local, extent, nonScaling, matrix) }, paint, undefined, undefined, transform),
      }) }
    }
    return undefined
  }
  const connector = (event: GraphEvent, id: string, world: SceneTransform, parentTransform?: SceneTransform): { reads: ConnectorPaintRead; bounds?: Rectangle; hidden: boolean } | undefined => {
    if (event.kind !== 'connector') return undefined
    const data = readRecordedGraphConnectorPaint(recorded, event), index = event.noteLeader ? recorded.operations.length + event.index : event.index
    const fact = output.components.observation.operations[index]
    if (!data || !fact) return undefined
    const actual = event.noteLeader ? recorded.noteLeaders[event.index] : recorded.operations[event.index]
    const route = fact.route ?? (!event.noteLeader ? recorded.operations[event.index]?.route : undefined)
    if (!route) return undefined
    // The graph constructor fixes the other stroke properties; these three
    // operands are emitted and may change through formatting/color binding.
    const stroke = data.lineStyle === 'invisible' ? data.stroke : fact.stroke && { ...data.stroke, color: fact.stroke.color, width: fact.stroke.width,
      dash: fact.stroke.dash === undefined ? undefined : { array: fact.stroke.dash } }
    if (!stroke) { gap(id, 'Actual emitted connector stroke has no scalar binding'); return undefined }
    const view = fact.route ? output.components.observation.geometry : recorded.geometry
    const point = (row: number) => ({ x: view.points.x[row]!, y: view.points.y[row]! })
    let geometry: ConnectorPaintRead['route']['geometry']
    if (route.kind === 'polyline') {
      const points = () => route.points.map(point)
      geometry = ({ kind: 'polyline', points, bounds: () => pointEnvelopeBounds(points()), outline: () => ['polyline', `{"kind":"polyline","points":${JSON.stringify(points())}}`],
        paintedBounds: (paint: MarkPaint, transform?: SceneTransform) => shapePaintReadBounds({ kind: () => 'polyline', bounds: () => pointEnvelopeBounds(points()), stroke: (local, extent, _cap, nonScaling, matrix) => paintedBox(local, extent, nonScaling, matrix) }, paint, undefined, undefined, transform),
      })
    } else {
      if (!fact.written) return undefined
      const path = readWrittenGraphConnectorPath(output, index)
      geometry = ({ kind: 'path', path: () => path, bounds: path.bounds, outline: () => ['path', path.signature],
        paintedBounds: (paint: MarkPaint, transform?: SceneTransform) => shapePaintReadBounds({ kind: () => 'path', bounds: path.bounds, stroke: (local, extent, _cap, nonScaling, matrix) => paintedBox(local, extent, nonScaling, matrix) }, paint, undefined, undefined, transform),
      })
    }
    const hasJoins = () => readConnectorStrokeHasJoins(() => route.kind, () => route.kind === 'polyline' ? route.points.length : 0, () => data.route.closed)
    const anchors = () => readConnectorEndpointAnchors(visit => {
      const first = route.kind === 'polyline' ? route.points[0] : route.start, last = route.kind === 'polyline' ? route.points.at(-1) : route.commands.at(-1)?.end ?? route.start
      visit(() => first === undefined ? undefined : point(first), () => last === undefined ? undefined : point(last), () => data.route.closed)
    })
    // The admitted source programmes have no marker-mid occurrences. Preserve
    // that actual constructor contract rather than invent sampled vertices.
    if (data.markers.mid.length) return undefined
    const marker = (position: 'start' | 'end') => {
      const reference = position === 'start' ? fact.markerStart : fact.markerEnd
      const binding = position === 'start' ? fact.markerStartBinding : fact.markerEndBinding
      if (!reference && !data.markers[position]) return undefined
      const definition = binding && output.components.observation.markerDefinitions[binding.definition]
      const value = definition && reference === binding?.id && reference === definition.id ? descriptor(binding.definition) : undefined
      if (!value) gap(id, 'Actual emitted marker definition has no scalar binding')
      return value
    }
    const markers = { start: marker('start'), end: marker('end'), mid: [] }
    const emittedContours = route.kind === 'path'
      ? connectorPathContours(point(route.start), route.commands.map(command => command.kind === 'line' ? { kind: 'line', end: point(command.end) }
        : command.kind === 'quadratic' ? { kind: 'quadratic', control: point(command.control), end: point(command.end) }
        : { kind: 'cubic', control1: point(command.control1), control2: point(command.control2), end: point(command.end) }))
      : (() => {
        const contour = readConnectorContour({ first: () => route.points.length ? point(route.points[0]!) : undefined,
          last: () => route.points.length ? point(route.points.at(-1)!) : undefined, closed: () => data.route.closed, scalarLine: () => false,
          pairs(reverse, visit, proceed = true) {
            if (reverse) { for (let at = route.points.length - 1; at > 0 && proceed; at--) proceed = visit(point(route.points[at - 1]!), point(route.points[at]!)) }
            else { for (let at = 1; at < route.points.length && proceed; at++) proceed = visit(point(route.points[at - 1]!), point(route.points[at]!)) }
          },
        })
        return contour ? [contour] : []
      })()
    const first = route.kind === 'path' ? route.start : route.points[0]
    const coincides = (row: number): boolean => first !== undefined && view.points.x[row] === view.points.x[first] && view.points.y[row] === view.points.y[first]
    const zeroLength = first !== undefined && (route.kind === 'path'
      ? route.commands.length > 0 && route.commands.every(command => coincides(command.end) && (command.kind === 'line' || command.kind === 'quadratic' && coincides(command.control) || command.kind === 'cubic' && coincides(command.control1) && coincides(command.control2)))
      : route.points.length > 1 && route.points.every(coincides))
    // SVG PathDirectionality and ZeroLengthSegments define positive-x
    // direction and drawn markers when the entire path has zero length.
    // Prove that case from every emitted endpoint/control, never a missing
    // derivative alone: https://www.w3.org/TR/SVG2/paths.html#PathDirectionality
    const contours = zeroLength ? emittedContours.map(contour => ({ ...contour, startTangent: { x: 1, y: 0 }, endTangent: { x: 1, y: 0 } })) : emittedContours
    const sourceUnknownOrientation = !!data.markers.start && !data.route.contours[0]?.startTangent || !!data.markers.end && !data.route.contours.at(-1)?.endTangent
    const unknownOrientation = sourceUnknownOrientation || !!markers.start && !contours[0]?.startTangent || !!markers.end && !contours.at(-1)?.endTangent
    if (unknownOrientation) gap(id, sourceUnknownOrientation ? 'Original unknown-orientation marker signature has no scalar binding yet' : 'Actual emitted marker orientation has no scalar binding')
    const written = { ...data, stroke, markers, route: { ...data.route, contours } }
    const hidden = data.lineStyle === 'invisible'
    // Each end's marker region, placed in the world once, as drawn.
    const regions = hidden || unknownOrientation ? [] : connectorMarkerReadRegions(written, { endpoints: anchors(), midpoints: [], geometrySignature: (): never => { throw new TypeError('Known marker orientation must not read a geometry signature') } }, world)
    const reads: ConnectorPaintRead = ({ kind: 'connector', lineStyle: data.lineStyle, endpoints: data.endpoints, stroke, markers,
      route: ({ geometry, closed: data.route.closed }), hasJoins, markerRegions: () => regions })
    const bounds = hidden ? undefined : connectorPaintReadBounds(written, { bounds: geometry.bounds, hasJoins,
      anchors, midpoints: () => [], singleCubic() {
        if (route.kind !== 'path' || route.commands.length !== 1 || stroke.lineCap !== 'butt' || stroke.nonScaling) return undefined
        const command = route.commands[0]
        if (command?.kind !== 'cubic') return undefined
        return ribbonCubicPointBounds(point(route.start), point(command.control1), point(command.control2), point(command.end), Number.parseFloat(String(stroke.width)) / 2)
      },
    }, parentTransform)
    if (!actual) return undefined
    return { reads, bounds, hidden }
  }
  const geometrySignature = (geometry: PaintGeometryRead, fields: readonly GraphGeometrySignatureField[]): string => {
    const scalar = (field: PaintBoundsScalar): number | undefined => {
      if (geometry.kind === 'rect') { if (field === 'x') return geometry.x(); if (field === 'y') return geometry.y(); if (field === 'width') return geometry.width(); if (field === 'height') return geometry.height(); if (field === 'rx') return geometry.rx(); if (field === 'ry') return geometry.ry() }
      if (geometry.kind === 'circle') { if (field === 'cx') return geometry.cx(); if (field === 'cy') return geometry.cy(); if (field === 'r') return geometry.r() }
      if (geometry.kind === 'ellipse') { if (field === 'cx') return geometry.cx(); if (field === 'cy') return geometry.cy(); if (field === 'rx') return geometry.rx(); if (field === 'ry') return geometry.ry() }
      if (geometry.kind === 'line') { if (field === 'x1') return geometry.x1(); if (field === 'y1') return geometry.y1(); if (field === 'x2') return geometry.x2(); if (field === 'y2') return geometry.y2() }
      throw new TypeError('Original geometry signature field disagrees with its actual primitive')
    }
    const values: string[] = []
    for (const field of fields) {
      let value: string | undefined
      if (field === 'kind') value = JSON.stringify(geometry.kind)
      else if (field === 'd') {
        if (geometry.kind !== 'path') throw new TypeError('Original path signature has no actual path')
        const path = geometry.path(); value = JSON.stringify(path.kind === 'owned' ? path.signature : path.d)
      } else if (field === 'points') {
        if (geometry.kind !== 'polygon' && geometry.kind !== 'polyline') throw new TypeError('Original point signature has no actual vertices')
        value = JSON.stringify(geometry.points())
      } else value = JSON.stringify(scalar(field))
      if (value !== undefined) values.push(JSON.stringify(field) + ':' + value)
    }
    return '{' + values.join(',') + '}'
  }
  const occurrence = (entry: GraphSourcePaintOccurrence): void => {
    const parent = writtenParent(entry.eventStart), groupOpacity = entry.context.groupOpacity
    const parentTransform: SceneTransform | undefined = parent ? { kind: 'matrix', a: parent[0], b: parent[1], c: parent[2], d: parent[3], e: parent[4], f: parent[5] } : undefined
    const [a, b, c, d, e, f] = directPaintOccurrenceMatrix(parent, () => undefined), world: SceneTransform = { kind: 'matrix', a, b, c, d, e, f }
    const events = recorded.events.slice(entry.eventStart, entry.eventEnd)
    let reads: DirectPaintReadSource, hidden = groupOpacity === 0, bounds: Rectangle | undefined, measurement: 'prepared' | undefined, ownTransform: SceneTransform | undefined, ownBounds: (() => Rectangle | undefined) | undefined
    if (entry.kind === 'document') { reads = ({ kind: 'document' }); hidden = true }
    else if (entry.kind === 'text') {
      const event = events[0], fact = event?.kind === 'leaf' ? leafObservations.operations[event.index] : undefined
      const root = fact?.textEmission?.find(part => part.kind === 'root'), typography = fact?.typography
      if (!fact || fact.kind !== 'prepared-text' || !root || !typography) { gap(entry.id, 'Actual written text has no scalar/block binding'); reads = ({ kind: 'text', paint: {} }) }
      else {
        const emissions = fact.textEmission!, block = root.block, at = fact.primitive.index, points = leafObservations.geometry.points
        // The leaf observation retains the same formatted pivot it emits.
        ownTransform = fact.transform
        reads = ({ kind: 'text', paint: fact.paint }); measurement = 'prepared'
        const descendants = emissions.some(part => part.kind !== 'root')
        hidden = groupOpacity === 0 || !textPaints(emissions.some(part => (!descendants || part.kind !== 'root') && part.text.trim() !== ''), fact.paint)
        if (!hidden) {
          const extent = paintedStrokeExtent(fact.paint, false)
          const fontFamily = typography.fontFamily ?? recorded.header.font
          const local = writtenPreparedTextBounds({ block, x: points.x[at]!, y: points.y[at]!, fontSize: Number(typography.fontSize), fontWeight: Number(typography.fontWeight),
            fontFamily, letterSpacing: Number(typography.letterSpacing ?? 0), emissions })
          if (!local) gap(entry.id, 'Actual written text line/fragment placement is unfinished')
          else {
            // The Scene certificate's rule for unfitted text (unmeasuredTextLine):
            // fitted text in any face is measured; its receipt limitation names
            // faces and italics the bundled ink allowance does not describe.
            if (local.unmeasured) unmeasured.push({ id: entry.id, ...local.unmeasured })
            if (extent !== undefined) {
              const transform = composedTransform(directPaintParentTransform(parent, () => ownTransform), ownTransform)
              bounds = paintedBox(local.occupied, extent, false, transform)
              ownBounds = () => paintedBox(local.occupied, extent, false, undefined)
            }
          }
        }
      }
    } else if (entry.kind === 'shape') {
      const children = events.filter(event => event.kind === 'leaf' || event.kind === 'surface').map(shape)
      if (!children.length || children.some(child => !child)) { gap(entry.id, 'Actual source shape has an unfinished scalar/command binding'); reads = ({ kind: 'document' }) }
      else {
        const pieces = children.filter((child): child is NonNullable<typeof child> => child !== undefined), first = pieces[0]!
        // Summary paint is the original whole-envelope policy, never a claim
        // about child ink. Every actual child supplies its own written paint.
        // A source compound stays one, as in the Scene, even with one child:
        // its summary paints in its own right under the compound path policy.
        const compound = events[0]?.compound !== undefined
        const summary = events[0]?.compound?.sourcePaint ?? first.paint, paints = compound ? pieces.map(piece => piece.paint) : undefined
        hidden = groupOpacity === 0 || [summary, ...paints ?? []].every(paint => !shapePaints(paint))
        let geometry = first.geometry
        if (compound) {
          const components = (pieces.map(piece => piece.geometry)), local = (): Rectangle | undefined => {
            let result: Rectangle | undefined
            for (const child of pieces) { const next = child.geometry.bounds(); if (!next) return undefined; result = unionSceneBounds(result, next) }
            return result
          }
          geometry = ({ kind: 'compound', bounds: local, children: components, outline: () => ['compound', '{"kind":"compound","children":[' + components.map((child, at) => {
              const fields = events[at]?.compound?.sourceGeometryFields
              if (!fields) throw new TypeError('Actual compound child lost its original source signature programme')
              return geometrySignature(child, fields)
            }).join(',') + ']}'],
            paintedBounds: (paint: MarkPaint, transform?: SceneTransform) => shapePaintReadBounds({ kind: () => 'compound', bounds: local, stroke: (box, extent, _cap, nonScaling, matrix) => paintedBox(box, extent, nonScaling, matrix) }, paint, paints, undefined, transform),
          })
        }
        if (!hidden) bounds = geometry.paintedBounds(summary, parentTransform)
        // A compound's summary envelope covers its pieces under every paint;
        // each piece's own envelope is recorded beside it for the checker.
        const pieceEnvelopes = hidden ? undefined : paints ? pieces.map(piece => piece.geometry.paintedBounds(piece.paint, world)) : [bounds]
        reads = ({ kind: 'shape', geometry, paint: summary, ...(paints ? { childPaints: paints } : {}), ...(pieceEnvelopes ? { pieceEnvelopes } : {}) })
      }
    } else {
      const binding = events[0] && connector(events[0], entry.id, world, parentTransform)
      if (!binding) { gap(entry.id, 'Actual connector scalar/marker binding is unfinished'); reads = ({ kind: 'document' }) }
      else { reads = binding.reads; bounds = binding.bounds; hidden = groupOpacity === 0 || binding.hidden }
    }
    const status = hidden ? 'non-painting' : measured(bounds) ? 'measured' : 'unmeasured'
    const observation = source.observations[entry.order]
    if (!entry.context.conditional && Number.isFinite(groupOpacity) && observation?.observed !== true) unobserved.add(entry.key)
    const primitive: Omit<ScenePaintGeometry, 'order'> = ({ key: entry.key, id: entry.id, role: entry.role, kind: entry.kind, owner: entry.owner, ancestors: entry.ancestors, coverage: status,
      ...(measured(bounds) && !hidden ? { bounds: (bounds) } : {}), ...(!hidden && !measured(bounds) ? { reason: 'missing-paint-geometry' } : {}),
      ...(entry.context.conditional || !Number.isFinite(groupOpacity) || observation?.observed !== true ? { visibility: 'conditional' as const } : {}), ...(groupOpacity < 1 ? { groupOpacity } : {}), ...(entry.kind === 'text' ? { text: ({ measurement: measurement ?? 'unavailable' }) } : {}),
    })
    recorder.read(primitive, reads, directPaintOccurrenceMatrix(parent, () => ownTransform), parent === undefined && ownTransform === undefined, ownBounds)
  }
  for (const entry of program.occurrences) occurrence(entry)
  const inspection = recorder.finish()
  retainUnmeasuredPaintText(inspection, unmeasured)
  retainDirectPaintReadEmission(inspection, { operations: source.operations, exhausted: source.exhausted, uncertain: source.uncertain, header, workModel: program.workModel }, primitive => source.observations[primitive.order]?.observed === true)
  retainUnobservedPaint(inspection, unobserved)
  return ({ inspection, complete: gaps.length === 0, gaps: (gaps) })
}

/** The shared controller over the paint read the writer recorded, checking the
 * viewport it emitted and counting its own work (decision 15); `allowance`
 * narrows that work for budget tests. Incomplete binding domains retain their
 * scope; failures and unknowns are never promoted. */
export function certifyWrittenGraphPaint(output: WrittenGraphDocument, allowance: PaintCertificationOptions['ownWork'] = {}): PaintLayoutCertification {
  const read = output.paintRead, input = output.inputs, source = input.sourceEmission
  if (!read) throw new TypeError('Written paint is outside the original bounded SVG path data domain')
  const outputSupported = !input.recorded.header.colors.shadow, viewport = { expanded: output.viewport.relation === 'source-policy-expanded', viewport: output.viewport }
  const result = withUnmeasuredText(certifyPaintReads(source.header, read.inspection, input.program.visitLabels, { outputGaps: read.gaps, outputSupported, emittedViewport: viewport, ownWork: allowance }), read.inspection)
  if (read.complete) return result
  const message = 'Written operation binding and final output-security/digest qualification are incomplete'
  // Development scope cannot consume an original failure slot or change the
  // original report-safety refusal at the issue cap. Genuine binding gaps
  // still enter the original controller above.
  const issues = result.status !== 'failed' && result.issues.length < MAX_ISSUES
    ? ([...result.issues, ({ code: 'OUTPUT_SCOPE' as const, id: 'written-graph', message })]) : result.issues
  return ({ ...result, status: result.status === 'passed' ? 'unverified' : result.status, issues,
    limitations: ([...result.limitations, message]),
  })
}
