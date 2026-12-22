import type { MermaidGraph, PositionedEdge } from '../types.ts'
import type { ResolvedRenderStyle } from '../styles.ts'
import { resolveEdgeInlineStyle } from '../color-resolver.ts'
import { graphClassNames } from '../shared/graph-classes.ts'
import { graphTextBlock } from '../graph-text.ts'
import { resolveLabelContent } from '../shared/display-text.ts'

const ownSourceKeys = Reflect.ownKeys, sourceDescriptor = Object.getOwnPropertyDescriptor, sourceGet = Reflect.get, defineSourceData = Object.defineProperty

export type SwimlaneFieldWrite = (key: PropertyKey, value: unknown) => void

/** The original initial edge field programme, before any route is produced. */
export function swimlaneEdgeFields(graph: MermaidGraph, edge: MermaidGraph['edges'][number], edgeIndex: number, style: ResolvedRenderStyle, write: SwimlaneFieldWrite): void {
  // Object spread reads enumerable own string and symbol values in this order.
  for (const key of ownSourceKeys(edge)) if (sourceDescriptor(edge, key)?.enumerable) write(key, sourceGet(edge, key))
  write('edgeIndex', edgeIndex)
  write('points', [])
  if (graph.linkCurves?.size) write('curve', edge.curve ?? graph.linkCurves.get(edgeIndex) ?? graph.linkCurves.get('default'))
  if (edge.label !== undefined) write('labelBlock', graphTextBlock(resolveLabelContent(edge.label, edge.labelContent), style, 'edge'))
  write('inlineStyle', resolveEdgeInlineStyle(edgeIndex, graph))
  write('classNames', edge.id ? graphClassNames(graph.classAssignments.get(edge.id)) : [])
}

/** Compatibility materialization belongs to the original source adapter. */
export function positionedSwimlaneEdge(graph: MermaidGraph, edge: MermaidGraph['edges'][number], edgeIndex: number, style: ResolvedRenderStyle): PositionedEdge {
  const result = {}
  swimlaneEdgeFields(graph, edge, edgeIndex, style, (key, value) => defineSourceData(result, key, { value, enumerable: true, configurable: true, writable: true }))
  return result as PositionedEdge
}

export const SWIMLANE_ROUTING_FAILURE = 'Swimlane routing: '

/** Which authored lane gaps remain open across an actual production retry. */
export type SwimlaneGapPlan = { readonly kept: ReadonlySet<number> | 'all'; readonly dropped: ReadonlySet<number> }

/** Original retry controller. Every callback is a whole genuine production;
 * failed attempts are discarded before the next source recipe executes. */
export function produceSwimlane<Result>(graph: Pick<MermaidGraph, 'edges'>, produce: (channelled: ReadonlySet<string>, gaps: SwimlaneGapPlan) => Result): Result {
  try {
    return produce(new Set(), { kept: new Set(), dropped: new Set() })
  } catch (error) {
    // Where closing the gap between two lanes leaves a route no clear way,
    // every lane keeps the gap before it.
    if (!(error instanceof Error) || !error.message.startsWith(SWIMLANE_ROUTING_FAILURE)) throw error
    try {
      return produce(new Set(), { kept: 'all', dropped: new Set() })
    } catch (again) {
      // Where a pair side by side still finds no clear way, every pair takes
      // its outside channels.
      if (!(again instanceof Error) || !again.message.startsWith(SWIMLANE_ROUTING_FAILURE)) throw again
      const pairs = new Set(graph.edges.map(edge => [edge.source, edge.target].sort().join('\0')))
      return produce(pairs, { kept: 'all', dropped: new Set() })
    }
  }
}
