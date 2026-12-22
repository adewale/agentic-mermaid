import { effectiveFamilyLayoutContext } from '../../../layout/family-layout-context.ts'
import { resolvedRenderExecutionPlanOf, type ResolvedRenderRequest } from '../../../render-contract.ts'
import { frontmatterTitle } from '../../../mermaid-source.ts'
import { DEFAULTS } from '../../../layout/geometry.ts'
import { graphTitleProjection } from '../../../layout/graph-title.ts'
import { diagramTitleBand, resolveRenderStyle } from '../../../styles.ts'
import type { ResolvedStateVisualConfig } from '../../../state/config.ts'
import { isImmutablePixelTextPart, isRetainedPixelText, type PixelTextBlock } from '../../../shared/prepared-text.ts'
import { rectangleFromSize } from '../../../shared/rectangle.ts'
import { withTextMeasurementExecution } from '../../../text-measurement-profile.ts'
import { readRouteLayoutInputs, readRouteNoteInputs, readRouteFinalInputs, readRouteProducerAccess, type RouteStorage } from './model.ts'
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
 * request. No parser replay, legacy positioned value or paint receipt enters.
 * Authenticity here belongs to the supplied title preparation. RouteStorage
 * does not retain its original measurement-execution identity: matching source
 * and title style cannot attest that this request measured earlier geometry.
 * The joining request constructor must preserve that pairing; this recipe is
 * not a prior-layout or text-ink certificate. */
export function applyRouteTitle(state: RouteStorage, canvas: number, request: ResolvedRenderRequest): RouteTitle | undefined {
  const plan = resolvedRenderExecutionPlanOf(request)
  if (plan.family.id !== 'flowchart' && plan.family.id !== 'state') throw new TypeError('Direct graph title requires the enrolled graph family')
  if (request.source.originalText !== state.placement.identities.source) throw new TypeError('Title request source differs from the admitted route source')
  readRouteLayoutInputs(state)
  const title = frontmatterTitle(request.source.frontmatter)
  if (title === undefined) return undefined
  const context = effectiveFamilyLayoutContext(request), visual = (context.familyAppearance as { visual?: ResolvedStateVisualConfig } | undefined)?.visual
  const actualStyle = resolveRenderStyle(context.renderOptions, visual?.styleDefaults, context.styleFace), padding = context.renderOptions.padding ?? DEFAULTS.padding
  if (padding !== state.setup.layoutPadding || actualStyle.groupFont !== state.setup.style.groupFont || actualStyle.groupTextTransform !== state.setup.style.groupTextTransform || actualStyle.groupLetterSpacing !== state.setup.style.groupLetterSpacing) throw new TypeError('Title execution style differs from the actual route setup')
  const { geometry, placement } = state, root = placement.nodes[placement.root]
  if (!root || canvas === root.box || geometry.boxes.owner[canvas] !== root.owner || geometry.boxes.role[canvas] !== 'region') throw new TypeError('Title requires this request’s final canvas frame')
  const existingOwner = placement.identities.find('diagram-title', 'title')
  if (existingOwner !== undefined) for (let at = 0; at < geometry.points.owner.length; at++) if (geometry.points.active[at] && geometry.points.owner[at] === existingOwner && geometry.points.role[at] === 'text-anchor') throw new Error('Graph title is already projected')
  // Use the captured execution, including undefined for the default. An
  // ambient host profile must not silently measure a different request.
  const band = withTextMeasurementExecution(plan.textMeasurement, () => diagramTitleBand(title, state.setup.style))
  if (!band?.block || !isRetainedPixelText(band.block) || !isImmutablePixelTextPart(band.block)) throw new TypeError('Title preparation did not retain its genuine immutable block')
  // Host measurement may change source descriptors. Authenticate the actual
  // note roster before translation/refresh can consume authored data again.
  readRouteNoteInputs(state)
  const block = band.block, owner = placement.identities.intern({ id: 'diagram-title', role: 'title' })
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
    const anchor = geometry.appendPoint({ owner, role: 'text-anchor', x: value.title.x, y: value.title.y })
    readRouteLayoutInputs(state)
    state.commit(checkpoint)
    return Object.freeze({ owner, anchor, canvas, text: band.text, block })
  } catch (error) {
    state.rollback(checkpoint)
    throw error
  }
}


/** One actual title phase, retained only while its final geometry stays live.
 * This is source-operation ownership, not layout or paint certification. */
class ProjectedRouteTitle {
  readonly #state: RouteStorage
  readonly #canvas: number
  readonly #request: ResolvedRenderRequest
  readonly #title: RouteTitle | undefined
  readonly #input: ReturnType<typeof readRouteFinalInputs>
  readonly #revision: number

  constructor(state: RouteStorage, canvas: number, request: ResolvedRenderRequest) {
    const input = readRouteFinalInputs(state), producer = readRouteProducerAccess(state), checkpoint = producer.checkpoint()
    try {
      const title = applyRouteTitle(state, canvas, request)
      input.verify()
      this.#state = state
      this.#canvas = canvas
      this.#request = request
      this.#title = title
      this.#input = input
      this.#revision = input.geometry.revision
      producer.commit(checkpoint)
    } catch (error) { producer.rollback(checkpoint); throw error }
    Object.freeze(this)
  }

  static read(value: unknown, request: ResolvedRenderRequest) {
    if (value === null || typeof value !== 'object' || !(#state in value)) throw new TypeError('Final title requires its actual source operation')
    if (value.#request !== request) throw new TypeError('Final title belongs to another request')
    value.#input.verify()
    const current = readRouteFinalInputs(value.#state)
    if (current.geometry.identity !== value.#input.geometry.identity || current.geometry.revision !== value.#revision) throw new TypeError('Final title geometry changed after projection')
    return Object.freeze({ state: value.#state, canvas: value.#canvas, request: value.#request, title: value.#title })
  }
}

export type RouteTitleProjection = ProjectedRouteTitle

/** No caller title, prepared drawing, receipt or verifier enters this owner. */
export function projectRouteGraphTitle(state: RouteStorage, canvas: number, request: ResolvedRenderRequest): RouteTitleProjection {
  return new ProjectedRouteTitle(state, canvas, request)
}

export function readProjectedRouteTitle(value: unknown, request: ResolvedRenderRequest) {
  return ProjectedRouteTitle.read(value, request)
}
