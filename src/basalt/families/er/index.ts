import type { FamilyLayoutContext } from '../../../agent/family-registry.ts'
import type { ErDiagram, PositionedErDiagram } from '../../../er/types.ts'
import type { RenderOptions } from '../../../types.ts'
import type { InternalStyleFace } from '../../../scene/style-registry.ts'
import { runElkGraphBackend } from '../../../layout/backend.ts'
import type { ErWork } from './labels.ts'
import { admitErModel, erModel, type ErModel } from './model.ts'
import { measureErEntities, placeEr } from './place.ts'
import type { DrawingDocument, DrawingFactory } from '../../../scene/drawing.ts'
import { drawBasaltEr, type ErPaintContext } from './paint.ts'
import { createErLayout, type ErLayout, positionedErView } from './positioned.ts'
import { createGeometrySlab } from '../../core/slab.ts'
import { extractErLayout, finishErGeometry, layoutErGroupsOnly, prepareErText, withErTitle } from './route.ts'

export type { ErModel } from './model.ts'
export { type ErLayout, positionedErView } from './positioned.ts'

/** The er family on Basalt's own stages, from admission through placement,
 * routing and finishing. */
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
  const sizes = measureErEntities(model)
  return runElkGraphBackend(options, () => {
    const solve = placeEr(model, sizes, work), layout = createErLayout(model, solve.slab)
    extractErLayout(layout, solve, sizes, work)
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

/** Each positioned view the family hook returned, with the layout it was
 * projected from, so the drawing reads the layout's own rows. */
const layouts = new WeakMap<object, ErLayout>()

/** The ER layout of every entry (the family hook's). */
export function basaltErLayout(ctx: FamilyLayoutContext): PositionedErDiagram {
  const { layout, positioned } = layoutBasaltEr(ctx)
  layouts.set(positioned, layout)
  return positioned
}

/** The drawing of a positioned view basaltErLayout returned; undefined for
 * any other view (a copy the position cache made), which the positioned ER
 * renderer draws. */
export function retainedErDrawing(positioned: object): ReturnType<typeof basaltErDrawing> | undefined {
  const layout = layouts.get(positioned)
  return layout && basaltErDrawing(layout)
}

/** The ER layout of a parsed diagram, for callers that hold one. */
export function layoutErOnBasalt(diagram: ErDiagram, options: RenderOptions = {}, styleFace?: Readonly<InternalStyleFace>): PositionedErDiagram {
  return positionedErView(layoutErModel(erModel(diagram, options, '', styleFace)))
}
