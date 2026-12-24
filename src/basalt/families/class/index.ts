import type { FamilyLayoutContext } from '../../../agent/family-registry.ts'
import { ClassLayoutWorkLimitError } from '../../../class/errors.ts'
import { resolveDiagramColors } from '../../../color-resolver.ts'
import { LayoutCertificationError } from '../../../layout/certification-error.ts'
import { runElkGraphBackend } from '../../../layout/backend.ts'
import { observeWork } from '../../../performance-observations.ts'
import { admitClassModel, classModel, type ClassModel } from './model.ts'
import { assertClassMarkerInk } from './marker-ink.ts'
import { type ClassPaintContext, drawBasaltClass } from './paint.ts'
import { type ClassPlacement, classMarkersAdmitted, emptyClassPlacement, placeClass, placePass } from './place.ts'
import { positionedClassView } from './positioned.ts'
import { HeaderRouteCapacityError } from './checks.ts'
import { finishClass } from './route.ts'
import { type ClassWork, classMarkerHeaderInsets, createClassWork } from './surfaces.ts'
import type { DrawingDocument, DrawingFactory } from '../../../scene/drawing.ts'
import type { ClassDiagram, PositionedClassDiagram } from '../../../class/types.ts'
import type { InternalStyleFace } from '../../../scene/style-registry.ts'
import type { RenderOptions } from '../../../types.ts'
import { assertClassDiagramWork } from '../../../shared/family-work-limits.ts'

/** The class family on Basalt's own data through finishing and marker admission (cards, frames,
 * routes, text anchors, notes and the title band on the slab). */
export function layoutClassModel(model: ClassModel): ClassPlacement {
  const diagram = model.diagram, work = createClassWork()
  try {
    if (diagram.classes.length === 0 && !diagram.namespaces.length && !diagram.notes.length) return runElkGraphBackend(model.options, () => emptyClassPlacement(model))
    return runElkGraphBackend(model.options, () => {
      return finishWithinLoop(model, work)
    })
  } catch (error) {
    const failure = error instanceof HeaderRouteCapacityError ? new LayoutCertificationError(error.attempts) : error
    if (failure instanceof LayoutCertificationError && work.exhausted) throw new ClassLayoutWorkLimitError({ cause: failure })
    throw failure
  } finally {
    // The admission ledger's spend, reported as the positioned path does.
    observeWork('class-layout-admission', work.operations)
  }
}

/** Finish the sizing loop's placement. A converged pass whose only failures
 * are routes entering namespace headers spends one of the loop's remaining
 * passes on wider header insets, measured on that pass's unfinished
 * placement; the refusals of earlier passes are reported with the last. */
function finishWithinLoop(model: ClassModel, work: ClassWork): ClassPlacement {
  const failures: LayoutCertificationError[] = []
  let run = placeClass(model, work)
  try {
    for (;;) {
      try {
        finishClass(run.placement, work)
        if (classMarkersAdmitted(model)) run.placement.markerInk = assertClassMarkerInk(run.placement, resolveDiagramColors(model.options, model.options.mermaidConfig ?? {}), work)
        return run.placement
      } catch (error) {
        if (!run.converged || work.exhausted || !(error instanceof HeaderRouteCapacityError)) throw error
        failures.push(error)
        const current = run.state.headerInsets, retry = classMarkerHeaderInsets(placePass(model, run.state), current, work, true)
        if (![...retry].some(([id, inset]) => inset > (current.get(id) ?? model.style.groupPaddingY))) throw error
        run = placeClass(model, work, { state: { ...run.state, headerInsets: retry }, pass: run.pass + 1 })
      }
    }
  } catch (error) {
    const prior = failures.filter(previous => previous !== error)
    if (!prior.length || !(error instanceof LayoutCertificationError)) throw error
    const failure = new LayoutCertificationError([...prior.flatMap(previous => previous.attempts), ...error.attempts])
    failure.cause = error instanceof HeaderRouteCapacityError ? new LayoutCertificationError(error.attempts) : error
    throw failure
  }
}

/** The class drawing of a Basalt placement, for any drawing factory: the
 * direct writer or the Scene. */
export function basaltClassDrawing(placement: ClassPlacement) {
  return <T>(marks: DrawingFactory<T>, ctx: ClassPaintContext): DrawingDocument<T> => drawBasaltClass(marks, placement, ctx)
}

const placements = new WeakMap<object, { placement: ClassPlacement; positioned: PositionedClassDiagram }>()
/** The class layout of every entry: the positioned view of its placement,
 * which stays retained for the drawing. */
export function basaltClassLayout(ctx: FamilyLayoutContext): PositionedClassDiagram {
  return retainedView(layoutClassModel(admitClassModel(ctx)))
}
/** The class layout of a parsed diagram, for callers that hold one. */
export function layoutClassOnBasalt(diagram: ClassDiagram, options: RenderOptions = {}, styleFace?: Readonly<InternalStyleFace>, paintBackendId?: string): PositionedClassDiagram {
  assertClassDiagramWork(diagram)
  return retainedView(layoutClassModel(classModel(diagram, options, '', styleFace, paintBackendId)))
}
function retainedView(placement: ClassPlacement): PositionedClassDiagram {
  const positioned = positionedClassView(placement)
  placements.set(positioned.classes, { placement, positioned })
  return positioned
}
/** The Basalt placement a positioned class view was made from. A layout hook
 * may return the view with another canvas, which is drawn; the drawing reads
 * everything else from the placement, so a view with other contents is
 * refused. */
export function retainedClassPlacement(view: PositionedClassDiagram): ClassPlacement {
  const kept = placements.get(view.classes)
  if (!kept || (['relationships', 'notes', 'namespaces', 'title'] as const).some(key => view[key] !== kept.positioned[key])) throw new Error('Not a Basalt class layout')
  const { placement } = kept
  return view.width === placement.width && view.height === placement.height ? placement : { ...placement, width: view.width, height: view.height }
}
