// The Scene's aggregate budgets for a drawing Basalt writes. Every other
// surface builds Scene marks, whose validator refuses a drawing that outgrows
// its points, nodes, text or serialized bytes (DIAGRAM_WORK_LIMIT). Basalt
// writes SVG without marks, so it describes each recorded node to that same
// validator, which does all the charging. That walk is skipped when an upper
// bound for every limit in the validator's table already rules a refusal out.
import { visitProjectedConnectorPoints, type ConnectorPathProjectionSegment } from '../../scene/connector-geometry.ts'
import { visitGraphMarkerDefinitionsParts } from '../../scene/drawing.ts'
import type { PaintGeometryRead } from '../../scene/inspection.ts'
import type { Geometry, MarkerDescriptor, SceneNode } from '../../scene/ir.ts'
import { serializeMarkerResources } from '../../scene/marker-resources.ts'
import { createDirectSceneValidator, LONG_PATH_DATA, SCENE_VALIDATION_LIMITS as LIMITS, sceneAdmissionError } from '../../scene/scene-validation-core.ts'
import { indentLines } from '../../scene/serialization.ts'
import { formatSvgNumber } from '../../shared/svg-number.ts'
import { sanitizeDisplayLines } from '../../shared/text-controls.ts'
import { buildShadowDefs, type DiagramColors } from '../../theme.ts'
import type { CompiledCommonHeader } from '../svg/common-header.ts'
import type { Token } from '../svg/one-pass.ts'
import { visitGraphConnectorPathLiteral } from '../svg/connector-literal.ts'
import { writtenGraphEventSvg, type WrittenGraphDocument } from '../svg/graph-document.ts'
import type { DrawnGraphDocument } from '../svg/graph-connectors.ts'
import type { GraphEvent, GraphSourcePaintOccurrence, RecordedGraphDocument } from '../svg/graph-records.ts'

// A trusted drawing is charged for how many points it holds, not where they
// are, so a list needs only its length and a single point only its presence.
const POINT = { x: 0, y: 0 } as const
const UNCHARGED: Geometry = { kind: 'rect', x: 0, y: 0, width: 0, height: 0 }
const points = (length: number): { x: number; y: number }[] => new Array(length)

/** The validator's limits table with each limit replaced by the most a drawing
 * can come to: a node or point count, bytes, or the largest single item. */
export type DrawnGraphBounds = Readonly<Record<keyof typeof LIMITS, number>>

/** Refuse an oversized drawing as the other surfaces do, before its paint is
 * certified and before any byte is returned or cached. A limit with no bound
 * is never ruled out, so the exact walk decides it. */
/** Whether these bounds rule every refusal out. */
export function withinDrawnGraphLimits(bound: DrawnGraphBounds): boolean {
  return (Object.keys(LIMITS) as (keyof typeof LIMITS)[]).every(limit => bound[limit] <= LIMITS[limit])
}
/** `chargeDrawnGraph` over the one-pass writer's own marks, in the same order:
 * a group follows its children, and its composed bytes follow it. */
export function chargeOnePassGraph(parts: readonly Token[], drawing: Readonly<{ header: CompiledCommonHeader; finalHeader: Parameters<typeof createDirectSceneValidator>[0]; resources: ReadonlyMap<string, MarkerDescriptor>; colors: DiagramColors; markerId(source: string): string }>): void {
  const validator = createDirectSceneValidator(drawing.finalHeader, { trusted: true, costsOnly: true })
  const charge = (node: object, svg: string): void => { validator.node(node as SceneNode, 0, svg) }
  const visit = (node: Token): { svg: string; depth: number } => {
    if (node.group) {
      const join = node.inline ? '' : '\n'
      let svg = node.open, depth = 1
      for (const child of node.children) {
        const written = visit(child.node)
        depth = Math.max(depth, written.depth + 1)
        svg += node.inline ? written.svg : `\n${indentLines(written.svg, child.indent)}`
      }
      charge({ kind: 'group', children: [] }, `${node.open}${join}</g>`)
      validator.depth(depth)
      validator.serialization(svg += `${join}</g>`)
      return { svg, depth }
    }
    const { reads, costs, svg } = node
    if (node.kind === 'document') {
      if (node.definitions) charge({ kind: 'document', markerResources: [...drawing.resources.values()] }, definitionsSvg(drawing.resources, drawing.colors))
      else charge({ kind: 'document' }, node.role === 'prelude' ? headerSvg(drawing.header) : '</svg>')
    } else if (node.kind === 'text') charge({ kind: 'text', text: costs!.text }, svg)
    else if (reads.kind === 'shape') {
      const uncharged = (read: PaintGeometryRead): Geometry => read.kind === 'polygon' ? { kind: 'polygon', points: points(read.points().length) } : UNCHARGED
      charge({ kind: 'shape', geometry: reads.geometry.kind === 'compound' && reads.geometry.children.length > 1 ? { kind: 'compound', children: reads.geometry.children.map(uncharged) }
        : uncharged(reads.geometry.kind === 'compound' ? reads.geometry.children[0]! : reads.geometry) }, svg)
    } else if (reads.kind === 'connector') {
      // One list for the route and its hit area: the validator charges it once.
      const list = points(costs!.samples!), route = reads.route.geometry, geometry = route.kind === 'path' ? { kind: 'path', d: route.outline()[1], points: list } : { kind: 'polyline', points: list }
      const contours = costs!.contours!.map(contour => ({ ...contour, closed: false, start: POINT, end: POINT }))
      let written = svg
      for (const marker of [node.markerStart, node.markerEnd]) if (marker) written = written.replace(`="url(#${drawing.markerId(marker.id)})"`, `="url(#${marker.id})"`)
      charge({ kind: 'connector', endpoints: { start: { point: POINT }, end: { point: POINT } },
        route: { geometry, contours, startTangent: contours[0]?.startTangent, endTangent: contours.at(-1)?.endTangent, labelAnchors: points(costs!.anchored ? 1 : 0) },
        hit: { geometry }, markers: { start: node.markerStart, mid: [], end: node.markerEnd },
        labels: costs!.text ? [{ text: sanitizeDisplayLines(costs!.text), anchor: POINT }] : [] }, written)
    }
    return { svg, depth: 0 }
  }
  for (const part of parts) visit(part)
  const result = validator.finish()
  if (!result.valid) throw sceneAdmissionError(result.diagnostics, true)
}

export function assertDrawnGraphLimits(output: DrawnGraphDocument): void {
  // The one-pass writer settles its limits while its marks are at hand.
  if ('onePass' in output) return
  const bound: Partial<DrawnGraphBounds> = boundDrawnGraph(output)
  for (const limit of Object.keys(LIMITS) as (keyof typeof LIMITS)[]) {
    if (!(bound[limit]! <= LIMITS[limit])) { chargeDrawnGraph(output); return }
  }
}

// A UTF-16 code unit encodes to at most three UTF-8 bytes.
const BYTES_PER_CHARACTER = 3
// Beside its route and markers, a connector is charged two endpoints, two
// route tangents and at most one label anchor.
const CONNECTOR_POINTS = 5
// A contour is charged its two ends and their two tangents.
const CONTOUR_POINTS = 4
// A path command is a letter and at most six numbers, each of at most 24
// characters, and their separators.
const COMMAND_CHARACTERS = 160

/** An upper bound on what `chargeDrawnGraph` charges against each limit. Every quantity
 * below is charged at most once per event, connector or marker resource, except
 * that a point list charged once may be counted at each use. */
export function boundDrawnGraph(output: WrittenGraphDocument): DrawnGraphBounds {
  const { recorded } = output.inputs
  let points = 0, textCharacters = 0, depth = 0, deepest = 0, longestPath = 0
  for (const marker of recorded.data.resources.values()) points += markerPointCount(marker)
  for (const event of recorded.events) {
    if (event.kind === 'open') deepest = Math.max(deepest, ++depth)
    else if (event.kind === 'close') depth--
    else if (event.kind === 'surface') {
      const surface = recorded.surfaces[event.index]!
      if (surface.kind === 'polygon') points += recorded.geometry.paths.pointCount[surface.path]!
    } else if (event.kind === 'leaf') {
      const operation = recorded.labelList.operations[event.index]!
      if (operation.kind === 'prepared-text') textCharacters += recorded.labelList.texts[operation.text]!.text.length
    } else if (event.kind === 'connector') {
      const operation = event.noteLeader ? recorded.noteLeaders[event.index]! : recorded.operations[event.index]!
      const { read } = recorded.data.connectors.get(operation)!
      points += CONNECTOR_POINTS + read.route.contours.length * CONTOUR_POINTS + read.labels.length + markerPointCount(read.markers.start) + markerPointCount(read.markers.end)
        + ('route' in operation ? routePointCount(recorded, operation.route) : recorded.geometry.paths.pointCount[operation.path]!)
      if ('route' in operation && operation.route.kind === 'path') longestPath = Math.max(longestPath, (operation.route.commands.length + 1) * COMMAND_CHARACTERS)
      // Sanitizing a label never lengthens it.
      for (const label of read.labels) textCharacters += label.text.length
    }
  }
  // The body holds every node but the header and definitions, which are
  // charged as recorded; a compound shape joins its parts with line breaks.
  const serializationBytes = ((output.characters ?? Infinity) + recorded.events.length + headerSvg(recorded.paint.program.header).length + output.components.emission.definitions.characters) * BYTES_PER_CHARACTER
  const { width, height } = recorded.data.finalHeader!
  return {
    maxPoints: points,
    // A group is one opening event; every other node is one occurrence.
    maxNodes: recorded.events.length + recorded.paint.program.occurrences.length,
    maxTextBytes: textCharacters * BYTES_PER_CHARACTER,
    maxAggregateSerializationBytes: serializationBytes,
    // A composed group is a stretch of that same body, less its own indent.
    maxSerializationBytesPerNode: serializationBytes,
    // The writer refuses the finished document itself (`createFinalSvgByteBudget`).
    maxFinalSvgBytes: serializationBytes,
    maxDepth: deepest,
    // Text is not measured in a trusted drawing, only path data, whose
    // commands the validator reads from this length on.
    maxTextLength: longestPath < LONG_PATH_DATA ? longestPath : Infinity,
    // The header, and the path data read above.
    maxExtent: Math.max(width, height),
  }
}

/** Describe every drawn node to the validator, which refuses the first that
 * crosses a limit. The order is the direct Scene writer's, so both name the
 * same node: a group follows its children, and its composed bytes follow it. */
export function chargeDrawnGraph(output: WrittenGraphDocument): void {
  const { recorded } = output.inputs, { components } = output, drawing = recorded.drawing!, eventSvg = writtenGraphEventSvg(output)
  const validator = createDirectSceneValidator(recorded.data.finalHeader!, { trusted: true, costsOnly: true })
  const charge = (node: object, svg: string): void => { validator.node(node as SceneNode, 0, svg) }
  const written = (event: GraphEvent): string => event.kind === 'leaf' ? components.labelLeaves!.leaves[event.index]!
    : event.kind === 'connector' ? connectorSvg(output, event.noteLeader ? recorded.operations.length + event.index : event.index)
      : eventSvg.get(event)!
  const chargeGroup = (start: number, end: number, depth: number): void => {
    const open = recorded.events[start]!
    if (open.kind !== 'open') throw new TypeError('Drawn group lost its opening')
    const join = open.wrapper.kind === 'image' || open.wrapper.kind === 'icon' ? '' : '\n'
    charge({ kind: 'group', children: [] }, `${written(open)}${join}</g>`)
    validator.depth(depth)
    let svg = written(open)
    for (const event of recorded.events.slice(start + 1, end)) {
      const indent = event.indent - open.indent
      svg += `${event.inline ? '' : `\n${' '.repeat(indent)}`}${indentLines(event.kind === 'close' ? '</g>' : written(event), indent).slice(indent)}`
    }
    validator.serialization(`${svg}${join}</g>`)
  }
  const chargeOccurrence = (occurrence: GraphSourcePaintOccurrence): void => {
    const events = recorded.events.slice(occurrence.eventStart, occurrence.eventEnd), first = events[0]
    if (occurrence.kind === 'document') {
      if (occurrence.element === 'definitions') charge({ kind: 'document', markerResources: [...recorded.data.resources.values()] }, definitionsSvg(recorded.data.resources, recorded.colors))
      else charge({ kind: 'document' }, occurrence.element === 'open' ? headerSvg(recorded.paint.program.header) : '</svg>')
    } else if (occurrence.kind === 'text') {
      const operation = first?.kind === 'leaf' ? recorded.labelList.operations[first.index] : undefined
      if (operation?.kind !== 'prepared-text') throw new TypeError('Drawn text lost its recorded block')
      charge({ kind: 'text', text: recorded.labelList.texts[operation.text]!.text }, written(first!))
    } else if (occurrence.kind === 'shape') {
      const children = events.map((event): Geometry => {
        const surface = event.kind === 'surface' ? recorded.surfaces[event.index] : undefined
        return surface?.kind === 'polygon' ? { kind: 'polygon', points: points(recorded.geometry.paths.pointCount[surface.path]!) } : UNCHARGED
      })
      charge({ kind: 'shape', geometry: children.length === 1 ? children[0]! : { kind: 'compound', children } }, events.map(written).join('\n'))
    } else {
      if (first?.kind !== 'connector') throw new TypeError('Drawn connector lost its recorded route')
      const operation = first.noteLeader ? recorded.noteLeaders[first.index]! : recorded.operations[first.index]!
      const { read } = recorded.data.connectors.get(operation)!
      // One list for the route and its hit area: the validator charges it once.
      const list = points('route' in operation ? routePointCount(recorded, operation.route) : recorded.geometry.paths.pointCount[operation.path]!)
      const d = 'route' in operation && operation.route.kind === 'path' ? pathData(recorded, operation.route) : undefined
      const geometry = d === undefined ? { kind: 'polyline', points: list } : { kind: 'path', d, points: list }
      const contours = read.route.contours.map(contour => ({ ...contour, start: POINT, end: POINT }))
      const anchored = !first.noteLeader && drawing.source.edges[drawing.occurrences[first.index]!.reference]!.label !== undefined
      charge({ kind: 'connector', endpoints: { start: { point: POINT }, end: { point: POINT } },
        route: { geometry, contours, startTangent: contours[0]?.startTangent, endTangent: contours.at(-1)?.endTangent, labelAnchors: points(anchored ? 1 : 0) },
        hit: { geometry }, markers: read.markers,
        labels: read.labels.map(label => ({ text: sanitizeDisplayLines(label.text), anchor: POINT })) }, written(first))
    }
  }
  const { occurrences } = recorded.paint.program, opened: { start: number; depth: number }[] = []
  let next = 0
  recorded.events.forEach((event, at) => {
    while (next < occurrences.length && occurrences[next]!.eventStart <= at) chargeOccurrence(occurrences[next++]!)
    if (event.kind === 'open') opened.push({ start: at, depth: 1 })
    else if (event.kind === 'close') {
      const { start, depth } = opened.pop()!, parent = opened.at(-1)
      if (parent) parent.depth = Math.max(parent.depth, depth + 1)
      chargeGroup(start, at, depth)
    }
  })
  while (next < occurrences.length) chargeOccurrence(occurrences[next++]!)
  const result = validator.finish()
  if (!result.valid) throw sceneAdmissionError(result.diagnostics, true)
}

/** A marker is charged its reference point and its geometry's points. */
function markerPointCount(marker: MarkerDescriptor | undefined): number {
  return marker ? 1 + geometryPointCount(marker.geometry) : 0
}
function geometryPointCount(geometry: Geometry | undefined): number {
  if (geometry?.kind === 'compound') return geometry.children.reduce((sum, child) => sum + geometryPointCount(child), 0)
  return geometry && 'points' in geometry ? geometry.points?.length ?? 0 : 0
}

/** The points a route's geometry holds: a curve is sampled as the Scene samples it. */
function routePointCount(recorded: RecordedGraphDocument, route: RecordedGraphDocument['operations'][number]['route']): number {
  if (route.kind === 'polyline') return route.points.length
  const { x, y } = recorded.geometry.points, point = (at: number) => ({ x: x[at]!, y: y[at]! })
  const segments = route.commands.map((command): ConnectorPathProjectionSegment => command.kind === 'line' ? { kind: 'line', end: point(command.end) }
    : command.kind === 'quadratic' ? { kind: 'quadratic', control: point(command.control), end: point(command.end) }
      : { kind: 'cubic', control1: point(command.control1), control2: point(command.control2), end: point(command.end) })
  let count = 0
  visitProjectedConnectorPoints(point(route.start), segments, () => { count++; return true })
  return count
}

function pathData(recorded: RecordedGraphDocument, route: Extract<RecordedGraphDocument['operations'][number]['route'], { kind: 'path' }>): string {
  const { x, y } = recorded.geometry.points
  let d = ''
  visitGraphConnectorPathLiteral(route, (index, delimiter) => { d += formatSvgNumber(x[index]!) + delimiter + formatSvgNumber(y[index]!) }, part => { d += part })
  return d
}

// The Scene charges its header and definitions before colours are resolved,
// and marker references before the request's id prefix.
function headerSvg({ root, style }: CompiledCommonHeader): string {
  let svg = ''
  root(part => { svg += part })
  return `${svg}\n${style}`
}
function definitionsSvg(resources: ReadonlyMap<string, MarkerDescriptor>, colors: DiagramColors): string {
  let svg = ''
  const write = (part: string): void => { svg += part }
  visitGraphMarkerDefinitionsParts(serializeMarkerResources([...resources.values()]), buildShadowDefs(colors) || undefined, write, write, write)
  return svg
}
function connectorSvg({ inputs: { recorded }, components }: WrittenGraphDocument, index: number): string {
  let svg = components.connectors[index]!
  const source = recorded.operations[index], written = components.observation.operations[index]!
  for (const end of ['markerStart', 'markerEnd'] as const) {
    const id = source?.[end], own = written[end]
    if (id !== undefined && own !== undefined && id !== own) svg = svg.replace(`="url(#${own})"`, `="url(#${id})"`)
  }
  return svg
}
