import type { MermaidGraph } from '../../types.ts'
import { isImmutablePixelTextPart } from '../../shared/prepared-text.ts'
import { resolveRouteDataField as data, retainRouteDataFields as retain } from './route/model.ts'

/** Capture the canonical authored metadata before the callback can expose new
 * getters. Retain references/descriptors, never a second graph or geometry.
 * Map iteration uses the intrinsic so verification cannot invoke a replacement.
 * Genuine immutable text parts already own their entire descendant closure. */
export function retainGraphProductionSource(graph: MermaidGraph): () => void {
  const guards: Array<() => void> = [], seen = new Set<object>()
  const changed = (): never => { throw new TypeError('Direct graph production source changed') }
  const record = (value: object, fields: readonly string[] = []): void => {
    if (seen.has(value) || isImmutablePixelTextPart(value)) return
    seen.add(value)
    const keys = Reflect.ownKeys(value), enumerable = keys.filter(key => Object.getOwnPropertyDescriptor(value, key)!.enumerable)
    const keep = retain(value, [...new Set([...keys, ...fields])], true)
    guards.push(() => {
      keep()
      const actual = Reflect.ownKeys(value), visible = actual.filter(key => Object.getOwnPropertyDescriptor(value, key)!.enumerable)
      if (actual.length !== keys.length || actual.some((key, at) => key !== keys[at]) || visible.length !== enumerable.length || visible.some((key, at) => key !== enumerable[at])) changed()
    })
    for (const key of keys) metadata(data(value, key).value)
  }
  const metadata = (value: unknown): void => {
    if (!value || typeof value !== 'object' || seen.has(value) || isImmutablePixelTextPart(value)) return
    if (value instanceof Map) {
      // All canonical graph maps are actual Maps, with source-ordered entries.
      const entries = [...Map.prototype.entries.call(value)], methods = ['get', 'has', 'keys', 'values', 'entries', 'forEach', Symbol.iterator]
      const keep = retain(value, [...Reflect.ownKeys(value), ...methods], true)
      const ownKeys = Reflect.ownKeys(value), size = Object.getOwnPropertyDescriptor(Map.prototype, 'size')
      seen.add(value)
      guards.push(() => {
        keep()
        const keys = Reflect.ownKeys(value), currentSize = Object.getOwnPropertyDescriptor(Map.prototype, 'size')
        if (keys.length !== ownKeys.length || keys.some((key, at) => key !== ownKeys[at]) || currentSize?.get !== size?.get || currentSize?.set !== size?.set) changed()
        const actual = [...Map.prototype.entries.call(value)]
        if (actual.length !== entries.length || actual.some((entry, at) => entry[0] !== entries[at]![0] || entry[1] !== entries[at]![1])) changed()
      })
      for (const [key, member] of entries) { metadata(key); metadata(member) }
    } else if (Array.isArray(value)) {
      // These are the operations consumed by placement, route metadata and
      // source classification, including ArraySpeciesCreate's constructor.
      const methods = [Symbol.iterator, 'constructor', 'entries', 'keys', 'values', 'map', 'flatMap', 'forEach', 'filter', 'find', 'findIndex', 'some', 'every', 'includes', 'indexOf', 'slice', 'reduce', 'concat', 'join', 'sort', 'reverse', 'at']
      guards.push(retain(value, methods))
      record(value)
    } else record(value)
  }
  // Absent optional fields are facts too: introducing a getter on one must be
  // rejected before ordinary source producers get a chance to read it.
  const nodeFields = ['id', 'label', 'labelContent', 'labelBlock', 'shape', 'borders', 'floatingNoteId', 'semanticShape', 'authoredShape', 'markdownLabel', 'icon', 'image', 'imageFrame', 'iconForm', 'href']
  const edgeFields = ['source', 'target', 'id', 'label', 'labelContent', 'style', 'hasArrowStart', 'hasArrowEnd', 'startMarker', 'endMarker', 'curve', 'animate', 'animation', 'length']
  const groupFields = ['id', 'label', 'labelContent', 'stateComposite', 'nodeIds', 'children', 'direction', 'concurrencyRegion', 'titleOffset', 'headerMinHeight']
  // Capture the descriptor roster first; traversals below are still before
  // use(), over the internally prepared canonical source.
  for (const node of Map.prototype.values.call(graph.nodes)) guards.push(retain(node, nodeFields))
  for (const edge of graph.edges) guards.push(retain(edge, edgeFields))
  for (const styles of [graph.classDefs, graph.nodeStyles, graph.linkStyles]) for (const value of Map.prototype.values.call(styles)) guards.push(retain(value, ['fill', 'stroke', 'stroke-width', 'rx', 'ry']))
  const groups = (values: MermaidGraph['subgraphs']): void => { for (const group of values) { guards.push(retain(group, groupFields)); groups(group.children) } }
  groups(graph.subgraphs)
  guards.push(retain(graph, ['direction', 'nodes', 'edges', 'subgraphs', 'classDefs', 'classAssignments', 'nodeStyles', 'linkStyles', 'linkCurves', 'stateNotes', 'floatingStateNotes']))
  metadata(graph)
  return () => { for (const guard of guards) guard() }
}

