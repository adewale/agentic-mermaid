import { readConnectorEndpointAnchors } from '../../scene/connector-geometry.ts'
import { createReadPaintRecorder, shapePaints, textPaints, type PaintGeometryRead, type ScenePaintGeometry, type ScenePaintGeometryInspection, type DirectPaintReadSource, type ConnectorPaintRead } from '../../scene/inspection.ts'
import { retainDirectPaintReadEmission } from '../../scene/direct-paint-emission.ts'
import { composedTransform, paintedBox, lineStrokeReadBounds, primitivePaintBounds, pointEnvelopeBounds, shapePaintReadBounds, unionSceneBounds, transformedBounds, preparedTextSourceBounds, paintedStrokeExtent, connectorPaintReadBounds, connectorMarkerReadRegions, readConnectorStrokeHasJoins, ribbonCubicPointBounds, type PaintBoundsScalar } from '../../scene/bounds.ts'
import { certifyPaintReads, MAX_ISSUES, type PaintLayoutCertification } from '../../scene/paint-certification.ts'
import { preparedTextLayout } from '../../scene/text-layout.ts'
import { directPaintOccurrenceMatrix, directPaintParentTransform } from '../../scene/inspection.ts'
import type { MarkPaint, SceneTransform } from '../../scene/ir.ts'
import type { Rectangle } from '../../shared/rectangle.ts'
import { readRecordedGraphConnectorPaint, type GraphEvent, type GraphSourcePaintOccurrence, type GraphGeometrySignatureField } from './graph-connectors.ts'
import { readConstructedGraphPaintInputs, type WrittenGraphDocument } from './graph-document.ts'
import { readWrittenGraphPath, readWrittenGraphConnectorPath } from './paint-path.ts'

/** Actual logical source occurrences read from one authentic written document.
 * Missing scalar bindings are explicit gaps, never a smaller successful proof.
 * Final security/digest binding is outside this construction boundary. */
export interface WrittenGraphPaintRead {
  readonly inspection: ScenePaintGeometryInspection
  readonly complete: false
  readonly gaps: readonly Readonly<{ id: string; message: string }>[]
}

export function inspectWrittenGraphPaint(output: WrittenGraphDocument): WrittenGraphPaintRead {
  const input = readConstructedGraphPaintInputs(output), recorded = input.recorded, source = input.sourceEmission
  if (source.outsideOriginalLimits.length) throw new TypeError('Written paint is outside the original bounded SVG path data domain')
  const header = source.header, recorder = createReadPaintRecorder(header), gaps: Array<Readonly<{ id: string; message: string }>> = []
  const leafObservations = output.components.labelLeaves?.observation
  if (!leafObservations) throw new TypeError('Written graph lost its actual leaf observations')
  const surfaceIndices = new Map(output.surfaces.map((surface, at) => [surface.sourceIndex, at]))
  const measured = (bounds: Rectangle | undefined): bounds is Rectangle => !!bounds && [bounds.x, bounds.y, bounds.right, bounds.bottom].every(Number.isFinite) && bounds.x <= bounds.right && bounds.y <= bounds.bottom
  const gap = (id: string, message: string): void => { gaps.push(Object.freeze({ id, message })) }
  if (!input.creation.initialHeaderCaptured) gap('source-context', 'Original creation/header accounting was not captured')
  const scalarGeometry = (kind: 'rect' | 'circle' | 'ellipse' | 'line', read: (field: PaintBoundsScalar) => number, rx?: number, ry?: number): PaintGeometryRead => {
    const bounds = () => primitivePaintBounds(kind, read)
    const common = { bounds, outline: () => kind === 'rect' ? ['rect', read('x'), read('y'), read('width'), read('height'), rx, ry] : kind === 'circle' ? ['circle', read('cx'), read('cy'), read('r')] : kind === 'ellipse' ? ['ellipse', read('cx'), read('cy'), read('rx'), read('ry')] : ['line', read('x1'), read('y1'), read('x2'), read('y2')],
      paintedBounds: (paint: MarkPaint, transform?: SceneTransform) => shapePaintReadBounds({ kind: () => kind, bounds,
        stroke: (local, extent, cap, nonScaling, matrix) => kind === 'line' && !nonScaling ? transformedBounds(lineStrokeReadBounds(local, read, extent, cap), matrix) : paintedBox(local, extent, nonScaling, matrix),
      }, paint, undefined, undefined, transform),
    }
    if (kind === 'rect') return Object.freeze({ ...common, kind, x: () => read('x'), y: () => read('y'), width: () => read('width'), height: () => read('height'), rx: () => rx, ry: () => ry })
    if (kind === 'circle') return Object.freeze({ ...common, kind, cx: () => read('cx'), cy: () => read('cy'), r: () => read('r') })
    if (kind === 'ellipse') return Object.freeze({ ...common, kind, cx: () => read('cx'), cy: () => read('cy'), rx: () => read('rx'), ry: () => read('ry') })
    return Object.freeze({ ...common, kind, x1: () => read('x1'), y1: () => read('y1'), x2: () => read('x2'), y2: () => read('y2') })
  }
  const shape = (event: GraphEvent): { geometry: PaintGeometryRead; paint: MarkPaint } | undefined => {
    if (event.kind === 'leaf') {
      const op = recorded.labelList.operations[event.index], fact = leafObservations.operations[event.index]
      if (!op || op.kind !== 'rect' || !fact || fact.kind !== 'rect') return undefined
      const read = (field: PaintBoundsScalar): number => { const value = fact.numbers[field]; if (value === undefined) throw new TypeError('Written rectangle lost an emitted scalar'); return value }
      return { geometry: scalarGeometry('rect', read, fact.numbers.rx, fact.numbers.ry), paint: op.paint }
    }
    if (event.kind !== 'surface') return undefined
    const at = surfaceIndices.get(event.index), original = recorded.surfaces[event.index], fact = at === undefined ? undefined : output.surfaces[at]
    if (!original || !fact) return undefined
    const geometry = fact.geometry
    if (geometry.kind === 'line') return { geometry: scalarGeometry('line', field => field === 'x1' ? geometry.x1 : field === 'y1' ? geometry.y1 : field === 'x2' ? geometry.x2 : geometry.y2), paint: original.paint }
    if (geometry.kind === 'circle') return { geometry: scalarGeometry('circle', field => field === 'cx' ? geometry.cx : field === 'cy' ? geometry.cy : geometry.r), paint: original.paint }
    if (geometry.kind === 'ellipse') return { geometry: scalarGeometry('ellipse', field => field === 'cx' ? geometry.cx : field === 'cy' ? geometry.cy : field === 'rx' ? geometry.rx : geometry.ry), paint: original.paint }
    if (geometry.kind === 'polygon') {
      const points = () => Array.from({ length: geometry.pointCount }, (_, index) => { const row = geometry.pointStart + index; return { x: output.emission.surfaceGeometry.points.x[row]!, y: output.emission.surfaceGeometry.points.y[row]! } })
      return { paint: original.paint, geometry: Object.freeze({ kind: 'polygon', points, bounds: () => pointEnvelopeBounds(points()),
        outline: () => ['polygon', `{"kind":"polygon","points":${JSON.stringify(points())}}`],
        paintedBounds: (paint: MarkPaint, transform?: SceneTransform) => shapePaintReadBounds({ kind: () => 'polygon', bounds: () => pointEnvelopeBounds(points()), stroke: (local, extent, _cap, nonScaling, matrix) => paintedBox(local, extent, nonScaling, matrix) }, paint, undefined, undefined, transform),
      }) }
    }
    if (geometry.kind === 'semantic-path' || geometry.kind === 'document-path' || geometry.kind === 'top-band' || geometry.kind === 'image-landscape' || geometry.kind === 'curated-icon' || geometry.kind === 'group-lane-path') {
      if (at === undefined) return undefined
      const path = readWrittenGraphPath(output, at)
      return { paint: original.paint, geometry: Object.freeze({ kind: 'path', bounds: path.bounds, path: () => path, outline: () => ['path', path.signature],
        paintedBounds: (paint: MarkPaint, transform?: SceneTransform) => shapePaintReadBounds({ kind: () => 'path', bounds: path.bounds, stroke: (local, extent, _cap, nonScaling, matrix) => paintedBox(local, extent, nonScaling, matrix) }, paint, undefined, undefined, transform),
      }) }
    }
    return undefined
  }
  const connector = (event: GraphEvent, id: string, parentTransform?: SceneTransform): { reads: ConnectorPaintRead; bounds?: Rectangle; hidden: boolean } | undefined => {
    if (event.kind !== 'connector') return undefined
    const data = readRecordedGraphConnectorPaint(recorded, event), index = event.noteLeader ? recorded.operations.length + event.index : event.index
    const fact = output.components.observation.operations[index]
    if (!data || !fact) return undefined
    const actual = event.noteLeader ? recorded.noteLeaders[event.index] : recorded.operations[event.index]
    const route = fact.route ?? (!event.noteLeader ? recorded.operations[event.index]?.route : undefined)
    if (!route) return undefined
    const view = fact.route ? output.components.observation.geometry : recorded.geometry
    const point = (row: number) => ({ x: view.points.x[row]!, y: view.points.y[row]! })
    let geometry: ConnectorPaintRead['route']['geometry']
    if (route.kind === 'polyline') {
      const points = () => route.points.map(point)
      geometry = Object.freeze({ kind: 'polyline', points, bounds: () => pointEnvelopeBounds(points()), outline: () => ['polyline', `{"kind":"polyline","points":${JSON.stringify(points())}}`],
        paintedBounds: (paint: MarkPaint, transform?: SceneTransform) => shapePaintReadBounds({ kind: () => 'polyline', bounds: () => pointEnvelopeBounds(points()), stroke: (local, extent, _cap, nonScaling, matrix) => paintedBox(local, extent, nonScaling, matrix) }, paint, undefined, undefined, transform),
      })
    } else {
      if (!fact.written) return undefined
      const path = readWrittenGraphConnectorPath(output, index)
      geometry = Object.freeze({ kind: 'path', path: () => path, bounds: path.bounds, outline: () => ['path', path.signature],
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
    const unknownOrientation = !!data.markers.start && !data.route.contours[0]?.startTangent || !!data.markers.end && !data.route.contours.at(-1)?.endTangent
    if (unknownOrientation) gap(id, 'Original unknown-orientation marker signature has no scalar binding yet')
    const reads: ConnectorPaintRead = Object.freeze({ kind: 'connector', lineStyle: data.lineStyle, endpoints: data.endpoints, stroke: data.stroke, markers: data.markers,
      route: Object.freeze({ geometry, closed: data.route.closed }), hasJoins,
      markerRegions(parent?: SceneTransform) {
        if (unknownOrientation) return []
        return connectorMarkerReadRegions(data, { endpoints: anchors(), midpoints: [], geometrySignature: (): never => { throw new TypeError('Known marker orientation must not read a geometry signature') } }, parent)
      },
    })
    const hidden = data.lineStyle === 'invisible'
    const bounds = hidden ? undefined : connectorPaintReadBounds(data, { bounds: geometry.bounds, hasJoins,
      anchors, midpoints: () => [], singleCubic() {
        if (route.kind !== 'path' || route.commands.length !== 1 || data.stroke.lineCap !== 'butt' || data.stroke.nonScaling) return undefined
        const command = route.commands[0]
        if (command?.kind !== 'cubic') return undefined
        return ribbonCubicPointBounds(point(route.start), point(command.control1), point(command.control2), point(command.end), Number.parseFloat(String(data.stroke.width)) / 2)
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
    const parent = entry.context.parentMatrix, groupOpacity = entry.context.groupOpacity
    const parentTransform: SceneTransform | undefined = parent ? { kind: 'matrix', a: parent[0], b: parent[1], c: parent[2], d: parent[3], e: parent[4], f: parent[5] } : undefined
    const events = recorded.events.slice(entry.eventStart, entry.eventEnd)
    let reads: DirectPaintReadSource, hidden = groupOpacity === 0, bounds: Rectangle | undefined, measurement: 'prepared' | undefined, ownTransform: SceneTransform | undefined, ownBounds: (() => Rectangle | undefined) | undefined
    if (entry.kind === 'document') { reads = Object.freeze({ kind: 'document' }); hidden = true }
    else if (entry.kind === 'text') {
      const event = events[0], op = event?.kind === 'leaf' ? recorded.labelList.operations[event.index] : undefined
      if (!op || op.kind !== 'prepared-text') { gap(entry.id, 'Actual source text has no scalar/block binding'); reads = Object.freeze({ kind: 'text', paint: {} }) }
      else {
        const block = recorded.labelList.texts[op.text]!, at = op.primitive.index, points = recorded.geometry.points
        if (op.rotation !== undefined) ownTransform = Object.freeze({ kind: 'rotate', angle: op.rotation, cx: points.x[at]!, cy: points.y[at]! })
        reads = Object.freeze({ kind: 'text', paint: op.paint }); measurement = 'prepared'
        hidden = groupOpacity === 0 || !textPaints(block.lineBlocks.some(line => line.runs.some(run => run.text.trim() !== '')), op.paint)
        if (!hidden) {
          const extent = paintedStrokeExtent(op.paint, false), metrics = preparedTextLayout(block, block.fontSize, block.lineHeight, op.baselineShift ?? .35)
          const local = preparedTextSourceBounds(block, metrics, points.x[at]!, points.y[at]!, block.fontSize, op.anchor, true, header.colors.font)
          if (extent !== undefined) {
            const transform = composedTransform(directPaintParentTransform(parent, () => ownTransform), ownTransform)
            bounds = paintedBox(local, extent, false, transform)
            ownBounds = () => paintedBox(local, extent, false, undefined)
          }
        }
      }
    } else if (entry.kind === 'shape') {
      const children = events.filter(event => event.kind === 'leaf' || event.kind === 'surface').map(shape)
      if (!children.length || children.some(child => !child)) { gap(entry.id, 'Actual source shape has an unfinished scalar/command binding'); reads = Object.freeze({ kind: 'document' }) }
      else {
        const pieces = children.filter((child): child is NonNullable<typeof child> => child !== undefined), first = pieces[0]!
        const summary = events[0]?.compound?.sourcePaint ?? first.paint, paints = events[0]?.compound?.sourceChildPaints
        hidden = groupOpacity === 0 || [summary, ...paints ?? []].every(paint => !shapePaints(paint))
        let geometry = first.geometry
        if (pieces.length > 1) {
          const components = Object.freeze(pieces.map(piece => piece.geometry)), local = (): Rectangle | undefined => {
            let result: Rectangle | undefined
            for (const child of pieces) { const next = child.geometry.bounds(); if (!next) return undefined; result = unionSceneBounds(result, next) }
            return result
          }
          geometry = Object.freeze({ kind: 'compound', bounds: local, children: components, outline: () => ['compound', '{"kind":"compound","children":[' + components.map((child, at) => {
              const fields = events[at]?.compound?.sourceGeometryFields
              if (!fields) throw new TypeError('Actual compound child lost its original source signature programme')
              return geometrySignature(child, fields)
            }).join(',') + ']}'],
            paintedBounds: (paint: MarkPaint, transform?: SceneTransform) => shapePaintReadBounds({ kind: () => 'compound', bounds: local, stroke: (box, extent, _cap, nonScaling, matrix) => paintedBox(box, extent, nonScaling, matrix) }, paint, paints, undefined, transform),
          })
        }
        reads = Object.freeze({ kind: 'shape', geometry, paint: summary, ...(paints ? { childPaints: paints } : {}) })
        if (!hidden) bounds = geometry.paintedBounds(summary, parentTransform)
      }
    } else {
      const binding = events[0] && connector(events[0], entry.id, parentTransform)
      if (!binding) { gap(entry.id, 'Actual connector scalar/marker binding is unfinished'); reads = Object.freeze({ kind: 'document' }) }
      else { reads = binding.reads; bounds = binding.bounds; hidden = groupOpacity === 0 || binding.hidden }
    }
    const status = hidden ? 'non-painting' : measured(bounds) ? 'measured' : 'unmeasured'
    const observation = source.observations[entry.order]
    const primitive: Omit<ScenePaintGeometry, 'order'> = Object.freeze({ key: entry.key, id: entry.id, role: entry.role, kind: entry.kind, owner: entry.owner, ancestors: entry.ancestors, coverage: status,
      ...(measured(bounds) && !hidden ? { bounds: Object.freeze(bounds) } : {}), ...(!hidden && !measured(bounds) ? { reason: 'missing-paint-geometry' } : {}),
      ...(entry.context.conditional || !Number.isFinite(groupOpacity) || observation?.observed !== true ? { visibility: 'conditional' as const } : {}), ...(groupOpacity < 1 ? { groupOpacity } : {}), ...(entry.kind === 'text' ? { text: Object.freeze({ measurement: measurement ?? 'unavailable' }) } : {}),
    })
    recorder.read(primitive, reads, directPaintOccurrenceMatrix(parent, () => ownTransform), parent === undefined && ownTransform === undefined, ownBounds)
  }
  for (const entry of input.program.occurrences) occurrence(entry)
  const inspection = recorder.finish()
  retainDirectPaintReadEmission(inspection, { operations: source.operations, exhausted: source.exhausted, uncertain: source.uncertain, header }, primitive => source.observations[primitive.order]?.observed === true)
  readConstructedGraphPaintInputs(output)
  return Object.freeze({ inspection, complete: false, gaps: Object.freeze(gaps) })
}

/** Development full-controller adapter. Incomplete bindings are explicit output
 * gaps; no bounded substitute or final output digest/status is promoted. */
export function certifyWrittenGraphPaint(output: WrittenGraphDocument): PaintLayoutCertification {
  const read = inspectWrittenGraphPaint(output), input = readConstructedGraphPaintInputs(output), source = input.sourceEmission
  const result = certifyPaintReads(source.header, read.inspection, input.program.visitLabels, { outputGaps: read.gaps, outputSupported: !input.recorded.header.colors.shadow })
  const message = 'Written operation binding and final output-security/digest qualification are incomplete'
  // Development scope cannot consume an original failure slot or change the
  // original report-safety refusal at the issue cap. Genuine binding gaps
  // still enter the original controller above.
  const issues = result.status !== 'failed' && result.issues.length < MAX_ISSUES
    ? Object.freeze([...result.issues, Object.freeze({ code: 'OUTPUT_SCOPE' as const, id: 'written-graph', message })]) : result.issues
  return Object.freeze({ ...result, status: result.status === 'passed' ? 'unverified' : result.status, issues,
    limitations: Object.freeze([...result.limitations, message]),
  })
}
