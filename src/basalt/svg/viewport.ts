import { visitGroupLanePathLiteral, mapGroupLanePathProgram } from '../../scene/group-lane-path.ts'
import { mapSemanticPathProgram } from './semantic-path.ts'
import { createPathBoundsRead, shapePaintBounds, pointEnvelopeBounds, pathEnvelopePaintBounds, preparedTextSourceBounds, transformedBounds, paintedStrokeExtent, expandSceneBounds, geometryBounds, unionSceneBounds, arcEllipseBounds, ribbonCubicPointBounds, connectorPaintEnvelope } from '../../scene/bounds.ts'
import { writtenShapeFields } from '../../scene/marks.ts'
import { topRoundedRectOperands } from '../../scene/svg-writer.ts'
import type { Geometry, MarkerDescriptor, ScenePoint } from '../../scene/ir.ts'
import { formatSvgNumber } from '../../shared/svg-number.ts'
import { shapePaints, textPaints } from '../../scene/inspection.ts'
import { preparedTextLayout } from '../../scene/text-layout.ts'
import { paintViewportFromExtrema, type PaintViewport } from '../../scene/paint-viewport.ts'
import { rectangleFromEdges, type Rectangle } from '../../shared/rectangle.ts'
import type { LeafPaint } from './leaves.ts'
import { assertRecordedGraphSource, hasOriginalViewportRouteSource, readRecordedGraphEmissionWork, readRecordedGraphPaintProgram, type WrittenGraphConnectors, type RecordedGraphDocument, type GraphWrapper, type GraphCompoundOccurrence } from './graph-connectors.ts'

/** Existing direct-emission envelope policy: formatted header/shape geometry,
 * raw paint strings, raw marker descriptors and raw prepared text placement.
 * Never final glyph, marker-ink or computed-style proof. */
export interface GraphSourceViewportPolicy {
  readonly basis: 'existing-paint-envelope'
  readonly source: Readonly<{ identity: symbol; revision: number }>
  readonly expanded: boolean
  /** Unrounded existing occupied-envelope extrema; not observed glyph ink. */
  readonly extrema: Readonly<{ x0: number; y0: number; x1: number; y1: number }>
  readonly viewport: PaintViewport
}

/** Whole authentic source program only. No partial envelope is promoted for
 * unsupported/conditional content; source geometry is never changed here. */
export function graphSourceViewportPolicy(recorded: RecordedGraphDocument, components: WrittenGraphConnectors): GraphSourceViewportPolicy | undefined {
  assertRecordedGraphSource(recorded)
  if (!hasOriginalViewportRouteSource(recorded)) return undefined
  const emission = readRecordedGraphEmissionWork(recorded, components), program = readRecordedGraphPaintProgram(recorded)
  if (emission.missingCaptureFacts || emission.outsideOriginalLimits.length) return undefined
  const eligible = new Set<number>()
  for (const occurrence of program.occurrences) {
    const observed = emission.observations[occurrence.order]
    if (observed?.observed !== true || occurrence.context.conditional || !Number.isFinite(occurrence.context.groupOpacity) || occurrence.context.groupOpacity === 0) continue
    for (let at = occurrence.eventStart; at < occurrence.eventEnd; at++) eligible.add(at)
  }
  const view = recorded.geometry, leaves = recorded.labelList, header = recorded.header
  if (view.unit !== 'raw-pixel' || leaves.geometry !== view) return undefined
  const n = (value: number): number => Number(formatSvgNumber(value))
  const width = emission.header.width, height = emission.header.height
  let x0 = 0, y0 = 0, x1 = width, y1 = height
  const include = (bounds: Rectangle | undefined): boolean => {
    if (!bounds || ![bounds.x, bounds.y, bounds.right, bounds.bottom].every(Number.isFinite) || bounds.x > bounds.right || bounds.y > bounds.bottom) return false
    x0 = Math.min(x0, bounds.x); y0 = Math.min(y0, bounds.y); x1 = Math.max(x1, bounds.right); y1 = Math.max(y1, bounds.bottom)
    return true
  }
  const point = (at: number, owner: number, role: 'route' | 'curve-control' | 'shape-vertex', formatted = false): ScenePoint | undefined => {
    const p = view.points
    if (p.active[at] !== 1 || p.owner[at] !== owner || p.role[at] !== role) return undefined
    const x = p.x[at]!, y = p.y[at]!
    return { x: formatted ? n(x) : x, y: formatted ? n(y) : y }
  }
  const shape = (kind: 'leaf' | 'surface', index: number): Readonly<{ owner: number; geometry?: Geometry; pathEnvelope?: Rectangle; paintBounds?: Rectangle; paint: LeafPaint }> | undefined => {
    if (kind === 'leaf') {
      const op = leaves.operations[index]
      if (!op || op.kind !== 'rect') return undefined
      const at = op.primitive.index, b = view.boxes
      if (b.owner[at] !== op.owner || !['node', 'group', 'label'].includes(b.role[at]!)) return undefined
      return { owner: op.owner, geometry: { kind: 'rect', x: b.x[at]!, y: b.y[at]!, width: b.width[at]!, height: b.height[at]!, ...(op.rx !== undefined ? { rx: op.rx } : {}), ...(op.ry !== undefined ? { ry: op.ry } : {}) }, paint: op.paint }
    }
    const op = recorded.surfaces[index]
    if (!op) return undefined
    if (op.kind === 'group-lane-path') {
      const boxes = view.boxes, reader = createPathBoundsRead()
      const frame = (at: number) => {
        if (boxes.owner[at] !== op.owner || boxes.role[at] !== 'group') throw new TypeError('Lane viewport requires its current owner-bound frame')
        return { x: boxes.x[at]!, y: boxes.y[at]!, width: boxes.width[at]!, height: boxes.height[at]!, right: boxes.right[at]!, bottom: boxes.bottom[at]! }
      }
      let valid = true
      visitGroupLanePathLiteral(mapGroupLanePathProgram(op.program, frame, frame), () => {}, (command, args) => { if (!reader.command(command, args.map(n))) valid = false })
      return valid && reader.bounds ? { owner: op.owner, pathEnvelope: reader.bounds, paint: op.paint } : undefined
    }
    if (op.kind === 'curated-icon') {
      const boxes = view.boxes, pose = op.pose, reader = createPathBoundsRead()
      if (boxes.owner[pose] !== op.owner || boxes.role[pose] !== 'region') return undefined
      for (const event of op.program.events) if (!reader.command(event.command, event.args)) return undefined
      const scale = boxes.width[pose]! / 24
      const paintBounds = reader.bounds && pathEnvelopePaintBounds(reader.bounds, op.paint, undefined, undefined, { kind: 'matrix', a: scale, b: 0, c: 0, d: scale, e: boxes.x[pose]!, f: boxes.y[pose]! })
      return paintBounds ? { owner: op.owner, paintBounds, paint: op.paint } : undefined
    }
    if (op.kind === 'image-landscape') {
      const points = op.vertices.map(at => point(at, op.owner, 'shape-vertex', true))
      if (points.some(p => !p)) return undefined
      const pathEnvelope = pointEnvelopeBounds(points.filter((p): p is ScenePoint => p !== undefined))
      return pathEnvelope ? { owner: op.owner, pathEnvelope, paint: op.paint } : undefined
    }
    if (op.kind === 'semantic-path') {
      const points: ScenePoint[] = []
      const read = (at: number, role: 'shape-vertex' | 'curve-control') => {
        const p = point(at, op.owner, role, true)
        if (!p) throw new TypeError('Stale semantic path operand')
        points.push(p); return p
      }
      const program = mapSemanticPathProgram(op.program, at => read(at, 'shape-vertex'), at => read(at, 'curve-control'), n)
      let pathEnvelope = pointEnvelopeBounds(points)
      if (program.kind === 'delay-path') {
        const start = program.vertices[1], end = program.vertices[2], r = program.radius
        if (r > 0 && (start.x !== end.x || start.y !== end.y)) {
          const arc = arcEllipseBounds(start.x, start.y, end.x, end.y, r, r, 0, 0, 1)
          if (!arc) return undefined
          pathEnvelope = unionSceneBounds(pathEnvelope, arc)
        }
      }
      return pathEnvelope ? { owner: op.owner, pathEnvelope, paint: op.paint } : undefined
    }
    if (op.kind === 'circle' || op.kind === 'ellipse') {
      const e = view.ellipses, at = op.ellipse
      if (e.owner[at] !== op.owner) return undefined
      return { owner: op.owner, geometry: op.kind === 'circle' ? { kind: 'circle', cx: e.cx[at]!, cy: e.cy[at]!, r: e.rx[at]! } : { kind: 'ellipse', cx: e.cx[at]!, cy: e.cy[at]!, rx: e.rx[at]!, ry: e.ry[at]! }, paint: op.paint }
    }
    if (op.kind === 'line') {
      const start = point(op.start, op.owner, 'shape-vertex'), end = point(op.end, op.owner, 'shape-vertex')
      if (!start || !end) return undefined
      return { owner: op.owner, geometry: { kind: 'line', x1: start.x, y1: start.y, x2: end.x, y2: end.y }, paint: op.paint }
    }
    if (op.kind !== 'polygon') return undefined
    const start = view.paths.pointStart[op.path], count = view.paths.pointCount[op.path]
    if (start === undefined || count === undefined || view.paths.owner[op.path] !== op.owner) return undefined
    const points: ScenePoint[] = []
    for (let at = start; at < start + count; at++) { const p = point(at, op.owner, 'shape-vertex'); if (!p) return undefined; points.push(p) }
    return { owner: op.owner, geometry: { kind: 'polygon', points }, paint: op.paint }
  }
  const wrappers: GraphWrapper[] = []
  const owns = (owner: number): boolean => {
    const wrapper = wrappers.at(-1), entry = recorded.identities[owner]
    if (!wrapper) return entry?.role === 'title'
    if (wrapper.kind !== 'edge-label') return wrapper.owner === owner
    // These are the genuine connector relationships captured by the source,
    // not names inferred from a label/diagnostic suffix.
    return entry?.role === 'edge' && entry.from !== undefined && entry.to !== undefined && recorded.identities[entry.from]?.id === wrapper.from && recorded.identities[entry.to]?.id === wrapper.to
  }
  const marker = (id: string | undefined): MarkerDescriptor | undefined => {
    if (id === undefined) return undefined
    const row = recorded.markers.find(resource => resource.id === id)
    if (!row) return undefined
    const geometry: Geometry = row.geometry.kind === 'compound'
      ? { kind: 'compound', children: row.geometry.lines.map(line => ({ kind: 'line', ...line })) }
      : row.geometry.kind === 'polygon' ? { kind: 'polygon', points: row.geometry.points.map(p => ({ x: p.x, y: p.y })) } : row.geometry
    // captureMarker admitted exactly these source fields, with no viewBox,
    // bounds or scale. Keep raw source operands, not serialized resource ink.
    return { id: row.id, shape: row.declaredShape, size: { width: row.width, height: row.height }, ref: { x: row.refX, y: row.refY }, geometry, paint: row.paint, orient: 'auto', ...(row.units !== undefined ? { units: row.units } : {}) }
  }
  const bandBounds = (index: number): Rectangle | undefined => {
    const op = recorded.surfaces[index]
    if (!op || op.kind !== 'top-band' || view.boxes.owner[op.box] !== op.owner || view.boxes.role[op.box] !== 'group') return undefined
    const b = view.boxes, raw = topRoundedRectOperands(b.x[op.box]!, b.y[op.box]!, b.width[op.box]!, b.height[op.box]!, op.radius)
    const p = { x: n(raw.x), y: n(raw.y), right: n(raw.right), bottom: n(raw.bottom), r: n(raw.r), topStart: n(raw.topStart), topEnd: n(raw.topEnd), shoulderY: n(raw.shoulderY) }
    let local = rectangleFromEdges(p.x, p.y, p.right, p.bottom)
    if (raw.r > 0 && p.r > 0) {
      const arcs: readonly (readonly [number, number, number, number])[] = [[p.topEnd, p.y, p.right, p.shoulderY], [p.x, p.shoulderY, p.topStart, p.y]]
      for (const [x, y, endX, endY] of arcs) {
        if (x === endX && y === endY) continue
        const arc = arcEllipseBounds(x, y, endX, endY, p.r, p.r, 0, 0, 1)
        if (!arc) return undefined
        local = unionSceneBounds(local, arc)!
      }
    }
    const extent = paintedStrokeExtent(op.paint, true)
    return extent === undefined ? undefined : expandSceneBounds(local, extent)
  }
  let compound: { metadata: GraphCompoundOccurrence; owner: number; bounds?: Rectangle; childCount: number; paints: LeafPaint[] } | undefined
  for (const [eventIndex, event] of recorded.events.entries()) {
    if (event.kind === 'defs') continue
    if (event.kind === 'open') {
      if (compound) return undefined
      wrappers.push(event.wrapper); continue
    }
    if (event.kind === 'close') { if (compound || !wrappers.length) return undefined; wrappers.pop(); continue }
    if (!eligible.has(eventIndex)) { if (compound) return undefined; continue }
    if (event.kind === 'connector') {
      if (compound) return undefined
      if (event.noteLeader) {
        const op = recorded.noteLeaders[event.index], wrapper = wrappers.at(-1)
        if (!op || wrappers.length !== 1 || wrapper?.kind !== 'note' || wrapper.owner !== op.owner) return undefined
        const start = view.paths.pointStart[op.path], count = view.paths.pointCount[op.path], points: ScenePoint[] = []
        if (start === undefined || count === undefined || count < 2 || view.paths.owner[op.path] !== op.owner) return undefined
        for (let at = start; at < start + count; at++) { const p = point(at, op.owner, 'route', true); if (!p) return undefined; points.push(p) }
        const local = geometryBounds({ kind: 'polyline', points }), extent = paintedStrokeExtent(op.paint, count !== 2)
        if (!local || extent === undefined || !include(connectorPaintEnvelope(local, extent, false, Number.parseFloat(op.paint.strokeWidth), []))) return undefined
        continue
      }
      if (wrappers.length) return undefined
      const op = recorded.operations[event.index]
      if (!op) return undefined
      if (op.metadata.style === 'invisible') continue
      if (!op.stroke) return undefined
      const points: ScenePoint[] = []
      let start: ScenePoint | undefined, end: ScenePoint | undefined, cubic: Rectangle | undefined
      if (op.route.kind === 'polyline') {
        for (const at of op.route.points) { const p = point(at, op.identity, 'route', true); if (!p) return undefined; points.push(p) }
        start = points[0]; end = points.at(-1)
      } else {
        start = point(op.route.start, op.identity, 'route', true)
        if (!start) return undefined
        points.push(start)
        for (const command of op.route.commands) {
          if (command.kind === 'quadratic') { const p = point(command.control, op.identity, 'curve-control', true); if (!p) return undefined; points.push(p) }
          if (command.kind === 'cubic') {
            const first = point(command.control1, op.identity, 'curve-control', true), second = point(command.control2, op.identity, 'curve-control', true), last = point(command.end, op.identity, 'route', true)
            if (!first || !second || !last) return undefined
            points.push(first, second)
            if (op.route.commands.length === 1) cubic = ribbonCubicPointBounds(start, first, second, last, Number.parseFloat(op.stroke.width) / 2)
          }
          end = point(command.end, op.identity, 'route', true)
          if (!end) return undefined
          points.push(end)
        }
      }
      if (!start || !end) return undefined
      const local = geometryBounds({ kind: 'polyline', points }), extent = paintedStrokeExtent({ stroke: op.stroke.color, strokeWidth: op.stroke.width }, op.route.kind !== 'polyline' || op.route.points.length !== 2)
      if (!local || extent === undefined) return undefined
      const markers: Array<{ marker: MarkerDescriptor; anchor: ScenePoint }> = []
      for (const [id, anchor] of [[op.markerStart, start], [op.markerEnd, end]] as const) if (id !== undefined) { const resource = marker(id); if (!resource) return undefined; markers.push({ marker: resource, anchor }) }
      if (!include(connectorPaintEnvelope(local, extent, false, Number.parseFloat(op.stroke.width), markers, cubic))) return undefined
      continue
    }
    const op = event.kind === 'surface' ? recorded.surfaces[event.index] : leaves.operations[event.index]
    if (!op || !owns(op.owner)) return undefined
    if (event.compound) {
      const part = shape(event.kind, event.index), metadata = event.compound
      if (!part) return undefined
      if (metadata.childIndex === 0) { if (compound) return undefined; compound = { metadata, owner: op.owner, childCount: 0, paints: [] } }
      if (!compound || compound.owner !== op.owner || compound.childCount !== metadata.childIndex || compound.metadata.childCount !== metadata.childCount || compound.metadata.diagnosticIdentity.id !== metadata.diagnosticIdentity.id || compound.metadata.sourcePaint !== metadata.sourcePaint) return undefined
      const local = part.pathEnvelope ?? (part.geometry ? geometryBounds(writtenShapeFields({ geometry: part.geometry }).geometry) : undefined)
      if (!local) return undefined
      compound.bounds = unionSceneBounds(compound.bounds, local); compound.childCount++; compound.paints.push(part.paint)
      if (compound.childCount === metadata.childCount) {
        const { sourcePaint } = compound.metadata
        if ([sourcePaint, ...compound.paints].some(shapePaints) && !include(compound.bounds ? pathEnvelopePaintBounds(compound.bounds, sourcePaint, compound.paints) : undefined)) return undefined
        compound = undefined
      }
      continue
    }
    if (compound) return undefined
    if (event.kind === 'surface' && recorded.surfaces[event.index]?.kind === 'top-band') {
      if (shapePaints(op.paint) && !include(bandBounds(event.index))) return undefined
    } else if (event.kind === 'surface' || op.kind === 'rect') {
      const part = shape(event.kind, event.index)
      if (!part || shapePaints(part.paint) && !include(part.paintBounds ?? (part.pathEnvelope ? pathEnvelopePaintBounds(part.pathEnvelope, part.paint) : part.geometry ? shapePaintBounds(writtenShapeFields({ geometry: part.geometry }).geometry, part.paint) : undefined))) return undefined
    } else {
      const textOp = leaves.operations[event.index]
      if (!textOp || textOp.kind !== 'prepared-text') return undefined
      const op = textOp
      const at = op.primitive.index, points = view.points, block = leaves.texts[op.text]
      if (!block || points.owner[at] !== op.owner || points.role[at] !== 'text-anchor' || points.active[at] !== 1) return undefined
      if (!textPaints(block.lineBlocks.some(line => line.runs.some(run => run.text.trim() !== '')), op.paint)) continue
      const extent = paintedStrokeExtent(op.paint, false)
      if (extent === undefined) return undefined
      const metrics = preparedTextLayout(block, block.fontSize, block.lineHeight, op.baselineShift ?? .35)
      const bounds = preparedTextSourceBounds(block, metrics, points.x[at]!, points.y[at]!, block.fontSize, op.anchor, true, header.colors.font)
      const transform = op.rotation === undefined ? undefined : { kind: 'rotate' as const, angle: op.rotation, cx: points.x[at]!, cy: points.y[at]! }
      if (!include(transformedBounds(expandSceneBounds(bounds, extent), transform))) return undefined
    }
  }
  if (compound || wrappers.length) return undefined
  assertRecordedGraphSource(recorded)
  const decision = paintViewportFromExtrema(width, height, x0, y0, x1, y1)
  return Object.freeze({ basis: 'existing-paint-envelope', source: Object.freeze({ identity: view.identity, revision: view.revision }), expanded: decision.repaired, extrema: Object.freeze({ x0, y0, x1, y1 }), viewport: decision.viewport })
}
