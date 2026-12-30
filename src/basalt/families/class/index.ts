import type { FamilyLayoutContext } from '../../../agent/family-registry.ts'
import { ClassLayoutWorkLimitError } from '../../../class/errors.ts'
import { resolveDiagramColors } from '../../../color-resolver.ts'
import { LayoutCertificationError } from '../../../layout/certification-error.ts'
import { runElkGraphBackend } from '../../../layout/backend.ts'
import { observeWork } from '../../../performance-observations.ts'
import { retainedRows, retainLayout } from '../../../shared/retained-layout.ts'
import { admitClassModel, type ClassModel } from './model.ts'
import { assertClassMarkerInk, unfinishedMarkerInk } from './marker-ink.ts'
import { type ClassPlacement, classMarkersAdmitted, classSketchMarkers, emptyClassPlacement, placeClass, placePass } from './place.ts'
import { positionedClassView } from './positioned.ts'
import { HeaderRouteCapacityError } from './checks.ts'
import { finishClass } from './route.ts'
import { type ClassWork, classMarkerHeaderInsets, createClassWork } from './surfaces.ts'
import type { PositionedClassDiagram } from '../../../class/types.ts'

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
        const colors = () => resolveDiagramColors(model.options, model.options.mermaidConfig ?? {})
        if (classMarkersAdmitted(model)) run.placement.markerInk = assertClassMarkerInk(run.placement, colors(), work)
        // Markers that are not admitted are never passed: a sketch backend's
        // are checked, another backend's are not read.
        else if (model.diagram.relationships.some(rel => rel.markerAt !== 'none')) run.placement.markerInk = classSketchMarkers(model) ? assertClassMarkerInk(run.placement, colors(), work, false) : 'unverified'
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

/** The class layout of every entry: the positioned view of its placement,
 * which stays retained for the drawing. */
export function basaltClassLayout(ctx: FamilyLayoutContext): PositionedClassDiagram {
  return retainedClassLayout(admitClassModel(ctx))
}
/** The positioned view of a model's placement, retained for the drawing with
 * the marker-ink check when it did not pass, which its certificate reads. */
export function retainedClassLayout(model: ClassModel): PositionedClassDiagram {
  const placement = layoutClassModel(model), verdict = placement.markerInk, view = positionedClassView(placement)
  // A cover report layout safety draws is the layout's uncertified receipt.
  if (typeof verdict === 'object') view.uncertifiedLayout = { status: 'uncertified', strategy: 'class-marker-meaning', attempts: 1, violations: [{ kind: 'markerCovers', targets: verdict.targets, detail: verdict.covered }] }
  return retainLayout(view, ['classes', 'relationships', 'notes', 'namespaces', 'title', 'accessibilityTitle', 'accessibilityDescription'], placement, verdict && verdict !== 'passed' ? [unfinishedMarkerInk(verdict)] : [])
}
/** The Basalt placement a positioned class view was made from. A host may
 * return the view with another canvas, which is drawn; the drawing reads
 * everything else from the placement, so a view with other contents, or with
 * contents edited in place, is refused. */
export function retainedClassPlacement(view: PositionedClassDiagram): ClassPlacement {
  const placement = retainedRows<ClassPlacement>(view, view.classes)
  return view.width === placement.width && view.height === placement.height ? placement : { ...placement, width: view.width, height: view.height }
}
