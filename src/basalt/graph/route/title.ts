import { effectiveFamilyLayoutContext } from '../../../layout/family-layout-context.ts'
import { resolvedRenderExecutionPlanOf, type ResolvedRenderRequest } from '../../../render-contract.ts'
import { frontmatterTitle } from '../../../mermaid-source.ts'
import { DEFAULTS } from '../../../layout/geometry.ts'
import { graphTitleProjection } from '../../../layout/graph-title.ts'
import { diagramTitleBand } from '../../../styles.ts'
import { type PixelTextBlock } from '../../../shared/prepared-text.ts'
import { rectangleFromSize } from '../../../shared/rectangle.ts'
import { withTextMeasurementExecution } from '../../../text-measurement-profile.ts'
import { type RouteStorage } from './model.ts'
import { refreshRouteStateNoteDrawing } from './notes.ts'
import { translateRouteRows } from './origin.ts'

/** Source title recipe; typography/ink remain unverified until actual emission.
 * Geometry is the same request slab, text is the actual retained preparation.
 * Dense semantic owner differs from the eventual DOM/diagnostic spelling. */
export interface RouteTitle {
  readonly owner: number
  readonly anchor: number
  readonly canvas: number
  readonly text: string
  readonly block: PixelTextBlock
}

/** Apply once after untitled canvas finalization using the actual admitted
 * request. The title is the request's frontmatter title unless the family
 * names its own (Use Case's `title` statement). No parser replay, legacy positioned value or paint receipt enters.
 * Authenticity here belongs to the supplied title preparation. RouteStorage
 * does not retain its original measurement-execution identity: matching source
 * and title style cannot attest that this request measured earlier geometry.
 * The joining request constructor must preserve that pairing; this recipe is
 * not a prior-layout or text-ink certificate. */
export function applyRouteTitle(state: RouteStorage, canvas: number, request: ResolvedRenderRequest, title = frontmatterTitle(request.source.frontmatter)): RouteTitle | undefined {
  if (title === undefined) return undefined
  const padding = effectiveFamilyLayoutContext(request).renderOptions.padding ?? DEFAULTS.padding
  // Use the captured execution, including undefined for the default. An
  // ambient host profile must not silently measure a different request.
  return withTextMeasurementExecution(resolvedRenderExecutionPlanOf(request).textMeasurement, () => projectRouteTitle(state, canvas, title, padding))
}

/** The title's band above the untitled canvas, measured in the caller's text
 * measurement scope. */
export function projectRouteTitle(state: RouteStorage, canvas: number, title: string | undefined, padding: number): RouteTitle | undefined {
  if (title === undefined) return undefined
  const { geometry, placement } = state, root = placement.nodes[placement.root]!
  const band = diagramTitleBand(title, state.setup.style)!
  // Host measurement may change source descriptors. Authenticate the actual
  // note roster before translation/refresh can consume authored data again.

  const block = band.block!, owner = placement.identities.intern({ id: 'diagram-title', role: 'title' })
  const checkpoint = state.checkpoint()
  try {
    const projection = graphTitleProjection(band, geometry.boxes.width[canvas]!, geometry.boxes.height[canvas]!, padding, dy => {
      translateRouteRows(state, 0, dy)
      for (const [at, note] of state.notes.entries()) {
        const box = state.box(note.box)
        state.setNoteBox(at, rectangleFromSize(box.x, box.y + dy, box.width, box.height))
      }
      const groups: number[] = []
      const flatten = (at: number): void => { groups.push(at); for (const child of state.groups[at]!.children) flatten(child) }
      for (const at of state.groupRoots) flatten(at)
      refreshRouteStateNoteDrawing(state, groups, state.notes.map((_, at) => at))
    })
    const value = projection.canvas
    geometry.setBox(canvas, { owner: root.owner, role: 'region', ...rectangleFromSize(0, 0, value.width, value.height) })
    const anchor = state.appendPoint({ owner, role: 'text-anchor', x: value.title.x, y: value.title.y })

    state.commit(checkpoint)
    return { owner, anchor, canvas, text: band.text, block }
  } catch (error) {
    state.rollback(checkpoint)
    throw error
  }
}


export interface RouteTitleProjection { readonly state: RouteStorage; readonly canvas: number; readonly request: ResolvedRenderRequest; readonly title: RouteTitle | undefined }

export function projectRouteGraphTitle(state: RouteStorage, canvas: number, request: ResolvedRenderRequest): RouteTitleProjection {
  const checkpoint = state.checkpoint()
  try {
    const title = applyRouteTitle(state, canvas, request)
    state.commit(checkpoint)
    return { state, canvas, request, title }
  } catch (error) { state.rollback(checkpoint); throw error }
}
