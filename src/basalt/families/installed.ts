import type { FamilyLayoutContext } from '../../agent/family-registry.ts'
import type { DrawingProducer } from '../../scene/drawing.ts'
import type { PositionedDiagram } from '../../types.ts'
import { basaltGraphKitSelected } from '../../render-options-snapshot.ts'

// The graph-kit families Basalt lays out through their own `layout` hook, so
// every consumer of a layout (SVG, PNG, strict, sketch looks, Scene, verify,
// layout JSON with or without debug) reads the one result. Each family's
// `install.ts` registers it here (Flowchart and State's is
// basalt/flowchart-state-layout.ts). A family no entry installs stays on the
// current pipeline, and its Basalt code stays out of that entry's bundle;
// Flowchart and State have no other layout, so every entry that lays them out
// installs theirs (decision 71). The
// family hooks (src/svg-family-hooks) ask this module, which imports only the
// switch: a terminal-only entry loads the hooks and not the layouts.
export type BasaltFamilyId = 'agentflow' | 'architecture' | 'block' | 'c4' | 'class' | 'er' | 'flowchart' | 'state' | 'swimlane' | 'usecase'

export interface BasaltFamily<P extends PositionedDiagram> {
  readonly layout: (ctx: FamilyLayoutContext) => P
  /** The drawing of that layout, when it is Basalt's own. */
  readonly draw?: DrawingProducer<P>
}

const families = new Map<BasaltFamilyId, BasaltFamily<never>>()
// ER can still be laid out by the current pipeline, so its layout is drawn by
// the pipeline that made it.
const laidOut = new WeakSet<object>()

export function installBasaltFamily<P extends PositionedDiagram>(id: BasaltFamilyId, family: BasaltFamily<P>): void {
  families.set(id, family as unknown as BasaltFamily<never>)
}

/** Whether Basalt lays this family out: the entry installs it and the switch
 * selects the kit. */
export function basaltServes(id: BasaltFamilyId): boolean { return families.has(id) && basaltGraphKitSelected() }

export function basaltFamily<P extends PositionedDiagram>(id: BasaltFamilyId): BasaltFamily<P> {
  const family = families.get(id)
  if (!family) throw new Error(`No Basalt layout is loaded for ${id}: this entry does not import src/basalt/families/${id}/install.ts`)
  return family as unknown as BasaltFamily<P>
}

export function basaltLayout<P extends PositionedDiagram>(id: BasaltFamilyId, ctx: FamilyLayoutContext): P {
  const positioned = basaltFamily<P>(id).layout(ctx)
  laidOut.add(positioned)
  return positioned
}

/** The drawing of a family that has no other. */
export function basaltDrawing<P extends PositionedDiagram>(id: BasaltFamilyId): DrawingProducer<P> {
  return (marks, ctx) => basaltFamily<P>(id).draw!(marks, ctx)
}

/** Basalt's drawing of a layout it made; undefined for the current pipeline's. */
export function basaltDrawingOf<P extends PositionedDiagram>(id: BasaltFamilyId, positioned: P): DrawingProducer<P> | undefined {
  return laidOut.has(positioned) ? basaltFamily<P>(id).draw : undefined
}
