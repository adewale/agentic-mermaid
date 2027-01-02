// The layout a Flowchart or State quality gate judges: the one the public
// API draws, through the request and positioning seam every entry uses. A gate
// that called an engine directly would keep passing on an engine nothing ships.
import '../../src/agent/index.ts'
import { positionResolvedFamily } from '../../src/positioning.ts'
import { resolvedRenderExecutionPlanOf, resolveRenderRequest } from '../../src/render-contract.ts'
import type { PositionedGraph } from '../../src/types.ts'

export function publicGraphLayout(source: string): PositionedGraph {
  const request = resolveRenderRequest(source, {}, 'layout'), family = resolvedRenderExecutionPlanOf(request).family.id
  if (family !== 'flowchart' && family !== 'state') throw new Error(`publicGraphLayout reads Flowchart and State, not ${family}`)
  return positionResolvedFamily(family, request).positioned as PositionedGraph
}
