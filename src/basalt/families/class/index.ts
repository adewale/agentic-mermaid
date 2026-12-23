import type { FamilyLayoutContext } from '../../../agent/family-registry.ts'
import { runElkGraphBackend } from '../../../layout/backend.ts'
import { admitClassModel, type ClassModel } from './model.ts'
import { type ClassPlacement, emptyClassPlacement, placeClass, placeClassTitle } from './place.ts'

export type { ClassModel } from './model.ts'
export type { ClassPlacement } from './place.ts'

/** Internal entry, not wired into the public API: the class family's
 * placement on Basalt's own data (cards, frames, routes, text anchors, notes
 * and the title band on the slab), before the finishing repairs. */
export function placeBasaltClass(ctx: FamilyLayoutContext): { model: ClassModel; placement: ClassPlacement } {
  const model = admitClassModel(ctx)
  return { model, placement: placeClassModel(model) }
}

/** Placement alone, before finishing: the ELK pass, the sizing loop, first
 * note and cardinality seats and the title band. */
export function placeClassModel(model: ClassModel): ClassPlacement {
  const diagram = model.diagram
  if (diagram.classes.length === 0 && !diagram.namespaces.length && !diagram.notes.length) return runElkGraphBackend(model.options, () => emptyClassPlacement(model))
  return runElkGraphBackend(model.options, () => {
    const { placement } = placeClass(model)
    placeClassTitle(placement)
    return placement
  })
}
