import type { FamilyLayoutContext } from '../../agent/family-registry.ts'
import type { DrawingProducer } from '../../scene/drawing.ts'
import type { PositionedDiagram } from '../../types.ts'
import { basaltGraphKitSelected } from '../../render-options-snapshot.ts'

// The graph-kit families Basalt lays out through their own `layout` hook, so
// every consumer of a layout (SVG, PNG, strict, sketch looks, Scene, verify,
// layout JSON with or without debug) reads the one result. Each family's
// `install.ts` registers it here (Flowchart and State's is
// basalt/flowchart-state-layout.ts). None has another layout, so every entry
// that lays a family out installs it, and the Basalt code of one it does not
// install stays out of its bundle (decision 71, and ER's cutover). The
// family hooks (src/svg-family-hooks) ask this module, which imports only the
// switch: a terminal-only entry loads the hooks and not the layouts.
export type BasaltFamilyId = 'agentflow' | 'architecture' | 'block' | 'c4' | 'class' | 'er' | 'flowchart' | 'state' | 'swimlane' | 'usecase'

export interface BasaltFamily<P extends PositionedDiagram> {
  readonly layout: (ctx: FamilyLayoutContext) => P
  /** The drawing of that layout, when it is Basalt's own. */
  readonly draw?: DrawingProducer<P>
}

const families = new Map<BasaltFamilyId, BasaltFamily<never>>()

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
  return basaltFamily<P>(id).layout(ctx)
}

/** The drawing of a family that has no other. */
export function basaltDrawing<P extends PositionedDiagram>(id: BasaltFamilyId): DrawingProducer<P> {
  return (marks, ctx) => basaltFamily<P>(id).draw!(marks, ctx)
}
