import { coalesceFlowchartLines } from '../flowchart-lexer.ts'
import { graphLabels } from './graph-labels.ts'
import type { FamilyOperations } from './families.ts'
import type { AnyMutationOp, DiagramBody, FlowchartMutationOp, LayoutWarning, MutationError, ParseError, Result } from './types.ts'
import { err, ok } from './types.ts'
import { buildFlowchartSourceMap, mutateFlowchart, parseFlowchartBody, renderFlowchart } from './flowchart-body.ts'
import { containsFlowchartOpaqueSyntax, flowchartUnsupportedSyntaxWarnings, flowchartUpstreamRejectedSyntaxWarnings } from './flowchart-unsupported.ts'
import { swimlaneFlowchartSource } from '../swimlane/parser.ts'
import { swimlaneUnownedNodes } from '../swimlane/model.ts'
import type { SwimlaneBody } from '../swimlane/types.ts'

export function parseSwimlaneBody(source: string, opaqueSource = source): Result<SwimlaneBody | Extract<DiagramBody, { kind: 'opaque' }>, ParseError[]> {
  const flowchart = swimlaneFlowchartSource(source)
  if (containsFlowchartOpaqueSyntax(flowchart)) return ok({ kind: 'opaque', family: 'swimlane', source: opaqueSource })
  const result = parseFlowchartBody(flowchart, opaqueSource)
  if (!result.ok) return result
  return ok(result.value.kind === 'opaque'
    ? { ...result.value, family: 'swimlane' }
    : { kind: 'swimlane', graph: result.value.graph })
}

export function renderSwimlane(body: SwimlaneBody): string {
  return renderFlowchart(body.graph, 'flowchart').replace(/^flowchart\b/, 'swimlane-beta')
}

export function mutateSwimlane(body: SwimlaneBody, op: FlowchartMutationOp): Result<SwimlaneBody, MutationError> {
  const result = mutateFlowchart({ kind: 'flowchart', graph: body.graph }, op)
  return result.ok ? ok({ kind: 'swimlane', graph: result.value.graph }) : result
}

/** Swimlane source pinned Mermaid rejects. Its Swimlane is Flowchart's
 * grammar under another header (swimlanes/swimlanesDiagram.ts reuses the
 * Flowchart parser whole), so Flowchart's rules read it
 * (flowchartUpstreamRejectedSyntaxWarnings), a `linkStyle` index past the
 * links above its line named as Swimlane's. Bare `swimlane` was the header of
 * Mermaid's unreleased Swimlane preview (mermaid#7791). Pinned Mermaid
 * recognises only `swimlane-beta`, so the authored header is reported on its
 * line; canonical source writes the beta header. */
export function swimlaneUnsupportedSyntaxWarnings(canonicalSource: string, authoredLine?: (canonicalLine: number) => string | undefined): LayoutWarning[] {
  const lines = canonicalSource.split(/\r?\n/)
  const header = lines.findIndex(line => /^\s*swimlane(?:-beta)?(?=[\s;]|$)/i.test(line))
  const bare = /^\s*swimlane(?=[\s;]|$)/i
  const flowchart = flowchartUpstreamRejectedSyntaxWarnings(swimlaneFlowchartSource(canonicalSource))
    .map(warning => warning.code === 'UNSUPPORTED_SYNTAX' && warning.syntax === 'flowchart_link_style_index' ? { ...warning, syntax: 'swimlane_link_style_index' } : warning)
  if (header < 0 || !bare.test(authoredLine?.(header + 1) ?? lines[header]!)) return flowchart
  // Preserved (opaque) source keeps its authored header.
  const written = bare.test(lines[header]!) ? 'the source is preserved as written; use swimlane-beta for upstream portability' : 'canonical serialization writes swimlane-beta'
  return [...flowchart, {
    code: 'UNSUPPORTED_SYNTAX', syntax: 'swimlane_bare_header', line: header + 1,
    message: `The bare swimlane header is read as a Swimlane diagram. Mermaid 12.2.0 recognises only swimlane-beta and rejects this source; ${written}.`,
  }]
}

/** A node written outside every lane has no owner; it is drawn in an
 * untitled lane. A diagram with no lanes at all draws that one lane and is
 * not reported. */
function swimlaneOwnershipWarnings(body: SwimlaneBody): LayoutWarning[] {
  if (!body.graph.subgraphs.length) return []
  return swimlaneUnownedNodes(body.graph).map(node => ({
    code: 'NODE_OUTSIDE_LANE', node,
    message: `Node "${node}" is outside every lane, so no participant owns it; it is drawn in an untitled lane. Declare it inside the subgraph of the lane that does it.`,
  }))
}

export const SWIMLANE_SOURCE_HOOKS = {
  renderSource: () => 'canonical',
  extractLabels: source => { const parsed = parseSwimlaneBody(source); return parsed.ok && parsed.value.kind === 'swimlane' ? graphLabels(parsed.value.graph) : [] },
  parse: ctx => parseSwimlaneBody(ctx.source.familyBody, ctx.opaqueSource),
  serialize: body => {
    if (body.kind !== 'swimlane') throw new Error(`swimlane serializer received body kind ${body.kind}`)
    return renderSwimlane(body)
  },
  statementGroups: coalesceFlowchartLines,
  buildSourceMap: (body, source) => body.kind === 'swimlane'
    ? buildFlowchartSourceMap({ kind: 'flowchart', graph: body.graph }, source)
    : { nodes: new Map(), edges: new Map(), groups: new Map(), labels: new Map() },
  verify: body => body.kind === 'opaque' ? flowchartUnsupportedSyntaxWarnings(swimlaneFlowchartSource(body.source)) : body.kind === 'swimlane' ? swimlaneOwnershipWarnings(body) : [],
} satisfies Pick<FamilyOperations, 'renderSource' | 'parse' | 'serialize' | 'buildSourceMap' | 'statementGroups' | 'verify' | 'mutate' | 'extractLabels'>

export const SWIMLANE_MUTATION_HOOKS: Pick<FamilyOperations, 'mutate'> = {
  mutate: (body, op: AnyMutationOp) => body.kind === 'swimlane'
    ? mutateSwimlane(body, op as FlowchartMutationOp)
    : err({ code: 'INVALID_OP', message: 'Swimlane source contains constructs that cannot be changed through the typed graph model' }),
}
