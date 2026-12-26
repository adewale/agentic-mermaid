import { withResolvedRouteGraphRequest } from '../../basalt/graph/resolved-produce.ts'
import type { RouteStorage } from '../../basalt/graph/route/model.ts'
import type { ParallelTracks } from '../../layout/rank-reservations.ts'
import { resolveRenderRequestForExecution, type RenderExecutionResolutionOptions, type ResolvedRenderRequest } from '../../render-contract.ts'
import type { PositionedGraph, RenderOptions } from '../../types.ts'
import type { FamilyLayoutResult } from '../../agent/family-registry.ts'
import { positionResolvedFamily } from '../../positioning.ts'
import { lowerPositionedFamilyScene } from '../../graphical-render.ts'
import type { SceneDoc } from '../../scene/ir.ts'

export interface PlacedRoutes {
  readonly state: RouteStorage
  readonly tracks?: ParallelTracks
  readonly request: ResolvedRenderRequest
}

/** A Flowchart or State source's first candidate as Basalt's producer places
 * it, with its direct routes extracted and no routing stage run. `use` runs
 * inside the request's scopes, where the state owns its layout inputs. Each
 * call places afresh, so a test may run stages on the state and roll them back. */
export function withPlacedRoutes<T>(source: string, use: (placed: PlacedRoutes) => T, options: RenderOptions = {}, resolution: RenderExecutionResolutionOptions = {}): T {
  const request = resolveRenderRequestForExecution(source, options, 'svg', undefined, resolution)
  return withResolvedRouteGraphRequest(request, scope => scope.withProducer(producer => {
    const { routes, tracks } = producer.place(producer.options)
    return use({ state: routes, ...(tracks ? { tracks } : {}), request })
  }))
}
export function placedRoutes(source: string, options: RenderOptions = {}, resolution: RenderExecutionResolutionOptions = {}): PlacedRoutes {
  return withPlacedRoutes(source, placed => placed, options, resolution)
}

/** A Flowchart or State source's positioned graph and Scene, as its family
 * hook lays it out and Basalt draws it. */
export function graphLayout(source: string, options: RenderOptions = {}, family: 'flowchart' | 'state' = /^\s*(---[\s\S]*?---\s*)?stateDiagram/.test(source) ? 'state' : 'flowchart'): { readonly request: ResolvedRenderRequest; readonly layout: FamilyLayoutResult<PositionedGraph> } {
  const request = resolveRenderRequestForExecution(source, options, 'svg')
  return { request, layout: positionResolvedFamily(family, request) as FamilyLayoutResult<PositionedGraph> }
}
export function graphScene(source: string, options: RenderOptions = {}): SceneDoc {
  const { request, layout } = graphLayout(source, options)
  return lowerPositionedFamilyScene(request, layout)
}
