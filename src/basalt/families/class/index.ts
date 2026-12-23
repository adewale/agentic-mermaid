import type { FamilyLayoutContext } from '../../../agent/family-registry.ts'
import { ClassLayoutWorkLimitError } from '../../../class/errors.ts'
import { LayoutCertificationError } from '../../../layout/certification-error.ts'
import { runElkGraphBackend } from '../../../layout/backend.ts'
import { admitClassModel, type ClassModel } from './model.ts'
import { type ClassPlacement, emptyClassPlacement, placeClass, placeClassTitle } from './place.ts'
import { finishClass } from './route.ts'
import { createClassWork } from './surfaces.ts'

export type { ClassModel } from './model.ts'
export type { ClassPlacement } from './place.ts'
export { ClassDecline } from './route.ts'

/** Internal entry, not wired into the public API: the class family on
 * Basalt's own data through finishing (cards, frames, routes, text anchors,
 * notes and the title band on the slab). Throws ClassDecline for input whose
 * header-route repair or self-contact construction would act. */
export function layoutBasaltClass(ctx: FamilyLayoutContext): { model: ClassModel; placement: ClassPlacement } {
  const model = admitClassModel(ctx)
  return { model, placement: layoutClassModel(model) }
}

export function layoutClassModel(model: ClassModel): ClassPlacement {
  const diagram = model.diagram
  if (diagram.classes.length === 0 && !diagram.namespaces.length && !diagram.notes.length) return runElkGraphBackend(model.options, () => emptyClassPlacement(model))
  const work = createClassWork()
  try {
    return runElkGraphBackend(model.options, () => {
      const { placement } = placeClass(model, work)
      finishClass(placement, work)
      return placement
    })
  } catch (error) {
    if (error instanceof LayoutCertificationError && work.exhausted) throw new ClassLayoutWorkLimitError({ cause: error })
    throw error
  }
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
