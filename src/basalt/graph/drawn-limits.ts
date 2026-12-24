// The Scene's aggregate budgets for a drawing Basalt writes. Every other
// surface builds Scene marks, whose validator refuses a drawing that outgrows
// its points, nodes, text or serialized bytes (DIAGRAM_WORK_LIMIT). Basalt
// writes SVG without marks, so it describes each recorded node to that same
// validator, which does all the charging.
import { visitProjectedConnectorPoints, type ConnectorPathProjectionSegment } from '../../scene/connector-geometry.ts'
import { visitGraphMarkerDefinitionsParts } from '../../scene/drawing.ts'
import type { Geometry, SceneNode } from '../../scene/ir.ts'
import { serializeMarkerResources } from '../../scene/marker-resources.ts'
import { createDirectSceneValidator, sceneAdmissionError } from '../../scene/scene-validation-core.ts'
import { sanitizeDisplayLines } from '../../shared/text-controls.ts'
import { buildShadowDefs } from '../../theme.ts'
import type { WrittenGraphDocument } from '../svg/graph-document.ts'
import type { GraphEvent, RecordedGraphDocument } from '../svg/graph-records.ts'

// A trusted drawing is charged for how many points it holds, not where they
// are, so a list needs only its length and a single point only its presence.
const POINT = { x: 0, y: 0 } as const
const UNCHARGED: Geometry = { kind: 'rect', x: 0, y: 0, width: 0, height: 0 }
const points = (length: number): { x: number; y: number }[] => new Array(length)

/** Refuse an oversized drawing as the other surfaces do, before its paint is
 * certified and before any byte is returned or cached. */
export function assertDrawnGraphLimits(output: WrittenGraphDocument): void {
  const { recorded } = output.inputs, { components, eventSvg } = output, drawing = recorded.drawing!
  const validator = createDirectSceneValidator(recorded.data.finalHeader!, { trusted: true })
  const charge = (node: object, svg: string): void => { validator.node(node as SceneNode, 0, svg) }
  const written = (event: GraphEvent): string => event.kind === 'leaf' ? components.labelLeaves!.leaves[event.index]!
    : event.kind === 'connector' ? connectorSvg(output, event.noteLeader ? recorded.operations.length + event.index : event.index)
      : eventSvg.get(event)!
  for (const event of recorded.events) {
    if (event.kind !== 'open') continue
    const join = event.wrapper.kind === 'image' || event.wrapper.kind === 'icon' ? '' : '\n'
    charge({ kind: 'group', children: [] }, `${written(event)}${join}</g>`)
  }
  for (const occurrence of recorded.paint.program.occurrences) {
    const events = recorded.events.slice(occurrence.eventStart, occurrence.eventEnd), first = events[0]
    if (occurrence.kind === 'document') {
      if (occurrence.element === 'definitions') charge({ kind: 'document', markerResources: [...recorded.data.resources.values()] }, definitionsSvg(recorded))
      else charge({ kind: 'document' }, occurrence.element === 'open' ? headerSvg(recorded) : '</svg>')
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
      const geometry = { kind: 'polyline', points: points('route' in operation ? routePointCount(recorded, operation.route) : recorded.geometry.paths.pointCount[operation.path]!) }
      const contours = read.route.contours.map(contour => ({ ...contour, start: POINT, end: POINT }))
      const anchored = !first.noteLeader && drawing.source.edges[drawing.occurrences[first.index]!.reference]!.label !== undefined
      charge({ kind: 'connector', endpoints: { start: { point: POINT }, end: { point: POINT } },
        route: { geometry, contours, startTangent: contours[0]?.startTangent, endTangent: contours.at(-1)?.endTangent, labelAnchors: points(anchored ? 1 : 0) },
        hit: { geometry }, markers: read.markers,
        labels: read.labels.map(label => ({ text: sanitizeDisplayLines(label.text), anchor: POINT })) }, written(first))
    }
  }
  const result = validator.finish()
  if (!result.valid) throw sceneAdmissionError(result.diagnostics, true)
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

// The Scene charges its header and definitions before colours are resolved,
// and marker references before the request's id prefix.
function headerSvg(recorded: RecordedGraphDocument): string {
  const { root, style } = recorded.paint.program.header
  let svg = ''
  root(part => { svg += part })
  return `${svg}\n${style}`
}
function definitionsSvg(recorded: RecordedGraphDocument): string {
  let svg = ''
  const write = (part: string): void => { svg += part }
  visitGraphMarkerDefinitionsParts(serializeMarkerResources([...recorded.data.resources.values()]), buildShadowDefs(recorded.colors) || undefined, write, write, write)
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
