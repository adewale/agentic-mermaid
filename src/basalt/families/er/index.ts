import type { FamilyLayoutContext } from '../../../agent/family-registry.ts'
import type { PositionedErDiagram } from '../../../er/types.ts'
import { runElkGraphBackend } from '../../../layout/backend.ts'
import { erRelationshipBlock, type ErWork } from './labels.ts'
import { admitErModel, type ErModel } from './model.ts'
import { measureErEntities, placeEr } from './place.ts'
import type { DrawingDocument, DrawingFactory } from '../../../scene/drawing.ts'
import { drawBasaltEr, type ErPaintContext } from './paint.ts'
import { createErLayout, type ErLayout, positionedErView } from './positioned.ts'
import { createGeometrySlab } from '../../core/slab.ts'
import { extractErLayout, finishErGeometry, layoutErGroupsOnly, prepareErText, withErTitle } from './route.ts'

export type { ErModel } from './model.ts'
export { type ErLayout, positionedErView } from './positioned.ts'

/** Internal entry, not wired into the public API: the er family on Basalt's
 * own stages, from admission through placement, routing and finishing. */
export function layoutBasaltEr(ctx: FamilyLayoutContext): { model: ErModel; layout: ErLayout; positioned: PositionedErDiagram } {
  const model = admitErModel(ctx), layout = layoutErModel(model)
  return { model, layout, positioned: positionedErView(layout) }
}

/** Every stage after admission reads and writes the layout's slab rows;
 * positionedErView projects them. */
export function layoutErModel(model: ErModel): ErLayout {
  const { diagram, options } = model, work: ErWork = { operations: 0 }
  if (diagram.entities.length === 0) {
    return runElkGraphBackend(options, () => {
      const layout = createErLayout(model, createGeometrySlab('raw-pixel', model.identities))
      if (diagram.groups.length) {
        layoutErGroupsOnly(layout, work)
        prepareErText(layout)
        withErTitle(layout, diagram.title)
        finishErGeometry(layout, work)
      } else withErTitle(layout, diagram.title)
      return layout
    })
  }
  // Entity tables and relationship captions are measured once; placement,
  // frame padding and the layout's faces read these blocks.
  const sizes = measureErEntities(model), captions = diagram.relationships.map(rel => erRelationshipBlock(rel, model.style, model.styleFace))
  return runElkGraphBackend(options, () => {
    const solve = placeEr(model, sizes, captions, work), layout = createErLayout(model, solve.slab)
    extractErLayout(layout, solve, sizes, captions, work)
    prepareErText(layout)
    withErTitle(layout, diagram.title)
    finishErGeometry(layout, work)
    return layout
  })
}

/** The er drawing of a Basalt layout, for any drawing factory: the direct
 * writer or the Scene. */
export function basaltErDrawing(layout: ErLayout) {
  const positioned = positionedErView(layout)
  return <T>(marks: DrawingFactory<T>, ctx: ErPaintContext): DrawingDocument<T> => drawBasaltEr(marks, positioned, ctx)
}
