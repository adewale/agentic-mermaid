import type { FamilyLayoutContext } from '../../../agent/family-registry.ts'
import type { PositionedErDiagram } from '../../../er/types.ts'
import { runElkGraphBackend } from '../../../layout/backend.ts'
import type { ErWork } from './labels.ts'
import { admitErModel, type ErModel } from './model.ts'
import { boxOf, measureErEntities, pathPoints, placeEr } from './place.ts'
import type { DrawingDocument, DrawingFactory } from '../../../scene/drawing.ts'
import { drawBasaltEr, type ErPaintContext } from './paint.ts'
import { commitErLayout, type ErLayout, positionedErView } from './positioned.ts'
import { createGeometrySlab } from '../../core/slab.ts'
import { type ErPlacement, extractErLayout, finishErGeometry, layoutErGroupsOnly, prepareErText, withErTitle } from './route.ts'

export type { ErModel } from './model.ts'
export { type ErLayout, positionedErView } from './positioned.ts'

/** Internal entry, not wired into the public API: the er family on Basalt's
 * own stages, from admission through placement, routing and finishing. */
export function layoutBasaltEr(ctx: FamilyLayoutContext): { model: ErModel; layout: ErLayout; positioned: PositionedErDiagram } {
  const model = admitErModel(ctx), layout = layoutErModel(model)
  return { model, layout, positioned: positionedErView(layout) }
}

export function layoutErModel(model: ErModel): ErLayout {
  const { diagram, options, style, styleFace } = model, work: ErWork = { operations: 0 }
  if (diagram.entities.length === 0) {
    const empty = (): PositionedErDiagram => withErTitle({ width: 0, height: 0, accessibilityTitle: diagram.accessibilityTitle, accessibilityDescription: diagram.accessibilityDescription, entities: [], relationships: [], groups: [] }, diagram.title, style)
    const shape = runElkGraphBackend(options, () => diagram.groups.length ? finishErGeometry(withErTitle(prepareErText(layoutErGroupsOnly(diagram, style, styleFace, work), style, styleFace), diagram.title, style), style, styleFace, work) : empty())
    return commitErLayout(model, createGeometrySlab('raw-pixel', model.identities), shape)
  }
  const sizes = measureErEntities(model)
  return runElkGraphBackend(options, () => {
    const solve = placeEr(model, sizes, work), slab = solve.slab
    const placement: ErPlacement = {
      width: solve.width, height: solve.height,
      entities: solve.entities.map(({ id, box }) => ({ id, ...boxOf(slab, box) })),
      routes: new Map([...solve.routes].map(([index, path]) => [index, pathPoints(slab, path)])),
    }
    const positioned = withErTitle(prepareErText(extractErLayout(placement, diagram, sizes, style, styleFace, work), style, styleFace), diagram.title, style)
    return commitErLayout(model, slab, finishErGeometry(positioned, style, styleFace, work), solve)
  })
}

/** The er drawing of a Basalt layout, for any drawing factory: the direct
 * writer or the Scene. */
export function basaltErDrawing(layout: ErLayout) {
  const positioned = positionedErView(layout)
  return <T>(marks: DrawingFactory<T>, ctx: ErPaintContext): DrawingDocument<T> => drawBasaltEr(marks, positioned, ctx)
}
