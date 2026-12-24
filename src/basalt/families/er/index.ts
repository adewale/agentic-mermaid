import type { FamilyLayoutContext } from '../../../agent/family-registry.ts'
import type { ErDiagram, PositionedErDiagram } from '../../../er/types.ts'
import type { RenderOptions } from '../../../types.ts'
import type { InternalStyleFace } from '../../../scene/style-registry.ts'
import { runElkGraphBackend } from '../../../layout/backend.ts'
import { erRelationshipBlock, type ErWork } from './labels.ts'
import { admitErModel, erModel, type ErModel } from './model.ts'
import { measureErEntities, placeEr } from './place.ts'
import { createErLayout, type ErLayout, positionedErView } from './positioned.ts'
import { createGeometrySlab } from '../../core/slab.ts'
import { extractErLayout, finishErGeometry, layoutErGroupsOnly, prepareErText, withErTitle } from './route.ts'

/** The er family on Basalt's own stages, from admission through placement,
 * routing and finishing. */
export function layoutBasaltEr(ctx: FamilyLayoutContext): PositionedErDiagram {
  return positionedErView(layoutErModel(admitErModel(ctx)))
}

/** Every stage after admission reads and writes the layout's slab rows;
 * positionedErView projects them. */
function layoutErModel(model: ErModel): ErLayout {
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

/** The ER layout of a parsed diagram, for callers that hold one. */
export function layoutErOnBasalt(diagram: ErDiagram, options: RenderOptions = {}, styleFace?: Readonly<InternalStyleFace>): PositionedErDiagram {
  return positionedErView(layoutErModel(erModel(diagram, options, '', styleFace)))
}
