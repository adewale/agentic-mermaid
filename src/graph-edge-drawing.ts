import { visitGraphMarkerDefinitionsParts, type DrawingFactory } from './scene/drawing.ts'
import type { MarkerDescriptor } from './scene/ir.ts'
import { serializeMarkerResources } from './scene/marker-resources.ts'
import { buildShadowDefs, type DiagramColors } from './theme.ts'

/** The arrowhead definitions of a graph drawing, with its shadow filter. */
export function graphMarkerDefinitions<T>(marks: DrawingFactory<T>, markerResources: readonly MarkerDescriptor[], colors: DiagramColors): T {
  const shadow = buildShadowDefs(colors)
  let svg = ''
  visitGraphMarkerDefinitionsParts(serializeMarkerResources(markerResources), shadow || undefined, part => { svg += part }, part => { svg += part }, part => { svg += part })
  return marks.definitions({ id: 'defs', markerResources }, svg)
}

/** Each drawn edge's Scene id, by its endpoint pair and occurrence in draw
 * order, and its public id: the authored identity, unless a node or group has
 * that id too. An edge without a drawable route has neither. */
export function graphEdgeOccurrences<Ref>(references: readonly Ref[], metadata: (reference: Ref) => { source: string; target: string; id?: string }, pointCount: (reference: Ref) => number, nodeAndGroupIds: ReadonlySet<string>) {
  const edgeOccurrence = new Map<string, number>()
  const result: Array<{ reference: Ref; sceneId: string; publicId: string }> = []
  for (const reference of references) {
    const edge = metadata(reference)
    if (pointCount(reference) < 2) continue
    const pairKey = `${edge.source}->${edge.target}`, k = edgeOccurrence.get(pairKey) ?? 0
    edgeOccurrence.set(pairKey, k + 1)
    const sceneId = `edge:${pairKey}#${k}`
    result.push({ reference, sceneId, publicId: edge.id !== undefined && !nodeAndGroupIds.has(edge.id) ? edge.id : sceneId })
  }
  return result
}
