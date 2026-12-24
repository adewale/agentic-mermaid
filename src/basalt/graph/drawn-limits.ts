// The Scene's aggregate budgets for a drawing Basalt writes. Every other
// surface builds Scene marks, whose validator refuses a drawing that outgrows
// its points, nodes, text or serialized bytes (DIAGRAM_WORK_LIMIT). Basalt
// writes SVG without marks, so it describes each written mark to that same
// validator, which does all the charging. That walk is skipped when an upper
// bound for every limit in the validator's table already rules a refusal out.
import { visitGraphMarkerDefinitionsParts } from '../../scene/drawing.ts'
import type { PaintGeometryRead } from '../../scene/inspection.ts'
import type { Geometry, MarkerDescriptor, SceneNode } from '../../scene/ir.ts'
import { serializeMarkerResources } from '../../scene/marker-resources.ts'
import { createDirectSceneValidator, SCENE_VALIDATION_LIMITS as LIMITS, sceneAdmissionError } from '../../scene/scene-validation-core.ts'
import { indentLines } from '../../scene/serialization.ts'
import { sanitizeDisplayLines } from '../../shared/text-controls.ts'
import { buildShadowDefs, type DiagramColors } from '../../theme.ts'
import type { CompiledCommonHeader } from '../svg/common-header.ts'
import type { Token } from '../svg/graph-document.ts'

// A trusted drawing is charged for how many points it holds, not where they
// are, so a list needs only its length and a single point only its presence.
const POINT = { x: 0, y: 0 } as const
const UNCHARGED: Geometry = { kind: 'rect', x: 0, y: 0, width: 0, height: 0 }
const points = (length: number): { x: number; y: number }[] => new Array(length)

/** The validator's limits table with each limit replaced by the most a drawing
 * can come to: a node or point count, bytes, or the largest single item. */
export type DrawnGraphBounds = Readonly<Record<keyof typeof LIMITS, number>>

/** Whether these bounds rule every refusal out. */
export function withinDrawnGraphLimits(bound: DrawnGraphBounds): boolean {
  return (Object.keys(LIMITS) as (keyof typeof LIMITS)[]).every(limit => bound[limit] <= LIMITS[limit])
}
/** Describe every drawn mark to the validator, which refuses the first that
 * crosses a limit. The order is the direct Scene writer's, so both name the
 * same mark: a group follows its children, and its composed bytes follow it. */
export function chargeDrawnGraph(parts: readonly Token[], drawing: Readonly<{ header: CompiledCommonHeader; finalHeader: Parameters<typeof createDirectSceneValidator>[0]; resources: ReadonlyMap<string, MarkerDescriptor>; colors: DiagramColors; markerId(source: string): string }>): void {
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
