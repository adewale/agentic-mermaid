import type { FamilyLayoutResult } from '../../agent/families.ts'
import { ordinaryGraphicalStagingEligible } from '../../graphical-staging-policy.ts'
import { effectiveFamilyLayoutContext } from '../../layout/family-layout-context.ts'
import { resolvedRenderExecutionPlanOf, type ResolvedRenderRequest } from '../../render-contract.ts'
import { ordinarySceneAssertionsEnabled } from '../../scene/assertions.ts'
import type { PaintLayoutCertification } from '../../scene/paint-certification.ts'
import { withCertificationAsked } from '../../shared/certification-ask.ts'
import { captureRenderScope } from '../../shared/render-scope.ts'
import { withRequestLocalCaches } from '../../shared/request-local.ts'
import { retainedRows } from '../../shared/retained-layout.ts'
import { withTextMeasurementExecution } from '../../text-measurement-profile.ts'
import type { PositionedGraph } from '../../types.ts'
import { agentflowRouteSource } from '../families/agentflow/layout.ts'
import { swimlaneGraph } from '../families/swimlane/layout.ts'
import { withWrittenGraphSvgPaint, writeRouteGraphSvg } from '../svg/graph-document.ts'
import type { RouteDrawingData } from '../svg/route-graph-source.ts'
import { authoredWidthsWritable } from './authored-widths.ts'
import { withResolvedRouteGraphRequest } from './resolved-produce.ts'

/** Would the ordinary SVG request take the graph writer rather than the
 * positioned producer? The writer declines unsupported authored widths. */
function stagedGraph(request: ResolvedRenderRequest): boolean {
  switch (resolvedRenderExecutionPlanOf(request).family.id) {
    case 'agentflow': return !ordinarySceneAssertionsEnabled(request) && !request.renderOptions.graphLayout?.viewport
      && authoredWidthsWritable(agentflowRouteSource(effectiveFamilyLayoutContext(request)).graph)
    case 'swimlane': return !ordinarySceneAssertionsEnabled(request) && authoredWidthsWritable(swimlaneGraph(effectiveFamilyLayoutContext(request)))
    default: return withResolvedRouteGraphRequest(request, scope => authoredWidthsWritable(scope.source()))
  }
}

type Proof = PaintLayoutCertification | (() => PaintLayoutCertification | undefined)

/** Keep the common proof for non-graph families. A staged SVG read needs
 * only its own writer's proof, so leave the layout proof unevaluated unless
 * the writer declines this source. Capture the retained rows and geometry
 * receipts alone. The layout object would also keep the Scene and paint
 * inspection alive after the layout proof had been read. */
export function verifiedSvgCertification(request: ResolvedRenderRequest, layout: FamilyLayoutResult, svg: string, ordinary: Proof): Proof {
  if (!ordinaryGraphicalStagingEligible(request, 'flowchart', 'state', 'agentflow', 'swimlane')) return ordinary
  const position = layout.positioned as PositionedGraph
  const data = retainedRows<RouteDrawingData>(position, position.nodes)
  const geometry = { uncertifiedLayout: layout.uncertifiedLayout, layoutCost: position.layoutCost }
  if (typeof ordinary !== 'function') return stagedProof(request, data, geometry, svg) ?? ordinary
  const scope = captureRenderScope()
  return () => scope(() => withCertificationAsked('report', () => withRequestLocalCaches(() =>
    stagedProof(request, data, geometry, svg) ?? ordinary())))
}

/** The verified request's one selected layout is also the ordinary SVG
 * writer's input. Write from the actual retained rows, including any viewport
 * and title, then check both the writer's own limits and final byte equality.
 * The Scene proof alone can differ in both work counters and viewport. */
function stagedProof(request: ResolvedRenderRequest, data: RouteDrawingData, geometry: Parameters<typeof withWrittenGraphSvgPaint>[1], svg: string): PaintLayoutCertification | undefined {
  return withTextMeasurementExecution(resolvedRenderExecutionPlanOf(request).textMeasurement, () => {
    if (!stagedGraph(request)) return undefined
    const output = writeRouteGraphSvg(data, request)
    return withWrittenGraphSvgPaint(output, geometry, (paint, secure) => {
      if (secure().svg !== svg || !paint) throw new Error('Verified drawing could not reproduce the ordinary SVG')
      return paint
    })
  })
}
