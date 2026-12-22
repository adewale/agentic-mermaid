import { LayoutCertificationError } from '../layout/certification-error.ts'
import { mergeUncertifiedLayout } from '../layout/uncertified-layout.ts'
import type { CertificationFinding } from '../layout/certification.ts'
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


export interface SwimlaneFinalParts<Node, Group, Edge, Title> {
  readonly width: number; readonly height: number
  readonly nodes: Node[]; readonly groups: Group[]; readonly edges: Edge[]
  readonly title?: Title
  readonly fields: Array<readonly [string, unknown]>
}
/** The original whole final-assembly read order and header safety policy.
 * Materialization and mutable-source enrollment remain with each real owner. */
export function assembleSwimlaneFinal<Node, Group, Edge, Title>(read: {
  width(): number; height(): number; nodes(): Node[]; groups(): Group[]; edges(): Edge[]; title?: () => Title
}, safety: 'report' | 'strict' | undefined, inspect: (parts: SwimlaneFinalParts<Node, Group, Edge, Title>) => CertificationFinding[]) {
  const width = read.width(), height = read.height(), nodes = read.nodes(), groups = read.groups(), edges = read.edges()
  const fields: Array<readonly [string, unknown]> = [['width', width], ['height', height], ['nodes', nodes], ['groups', groups], ['edges', edges]]
  let title: Title | undefined
  if (read.title) { title = read.title(); fields.push(['title', title]) }
  const parts = { width, height, nodes, groups, edges, ...(fields.length > 5 ? { title } : {}), fields }
  const findings = inspect(parts)
  if (findings.length && (safety === 'strict' || findings.some(finding => !finding.drawable))) {
    throw new LayoutCertificationError([{ strategy: 'swimlane:header-bands', violations: findings.map(finding => finding.text) }])
  }
  const uncertified = mergeUncertifiedLayout(undefined, 'swimlane:header-bands', findings.map(finding => finding.drawable!))
  return { ...parts, uncertified }
}
