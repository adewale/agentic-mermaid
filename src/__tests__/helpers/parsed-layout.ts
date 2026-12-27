// A Flowchart or State graph that remembers the source it was parsed from, so
// a test that reads the parsed graph can also take the positioned graph
// Basalt's public layout draws for that source.
import { parseMermaid as parseGraph } from '../../parser.ts'
import type { MermaidGraph, PositionedGraph, RenderOptions } from '../../types.ts'
import { resolveRenderRequestForExecution, resolvedRenderExecutionPlanOf } from '../../render-contract.ts'
import { graphLayout } from './placed-routes.ts'

const sources = new WeakMap<MermaidGraph, string>()

export function parseMermaid(source: string): MermaidGraph {
  const graph = parseGraph(source)
  sources.set(graph, source)
  return graph
}

/** Basalt's positioned graph for the source `graph` was parsed from. The
 * graph must be unedited: the layout is of its source, not of the object. */
export function layoutParsed(graph: MermaidGraph, options: RenderOptions = {}): PositionedGraph {
  const source = sources.get(graph)
  if (source === undefined) throw new TypeError('layoutParsed needs a graph from this helper\'s parseMermaid')
  if (!Bun.deepEquals(graph, parseGraph(source))) throw new TypeError('layoutParsed lays out the source; this graph was edited after parsing')
  const family = resolvedRenderExecutionPlanOf(resolveRenderRequestForExecution(source, options, 'svg')).family.id
  if (family !== 'flowchart' && family !== 'state') throw new TypeError(`layoutParsed lays out Flowchart and State, not ${family}`)
  return graphLayout(source, options, family).layout.positioned
}
