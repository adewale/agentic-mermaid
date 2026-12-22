import { enrollOwnedFamily } from '../experimental/owned-family.ts'
import { inheritDirectDrawing, adaptOwnedSceneLowering } from '../scene/drawing.ts'
import type {
  FamilyDescriptor,
  FamilyLayoutResult,
  FamilyPositionedProjectionContext,
  FamilyPositionedView,
} from '../agent/families.ts'
import type { PositionedDiagram, RenderContext } from '../types.ts'

export type BrowserSvgFamilyHooks = Pick<
  FamilyDescriptor,
  'normalizeRequest' | 'configDiagnostics' | 'statementEnds' | 'layout' | 'layoutReadsPaintBackend' | 'lowerScene' | 'renderStagedSvg'
> & Required<Pick<FamilyDescriptor, 'projectPositioned'>>

type BrowserFamilyDescriptorData = Omit<
  FamilyDescriptor,
  keyof BrowserSvgFamilyHooks | 'contractVersion' | 'capabilityEvidence'
>

export function positionedView<TPositioned extends PositionedDiagram>(
  projector: (ctx: FamilyPositionedProjectionContext<TPositioned>) => FamilyPositionedView,
): NonNullable<FamilyDescriptor['projectPositioned']> {
  return ctx => projector(ctx as FamilyPositionedProjectionContext<TPositioned>)
}

export function scene<TPositioned extends PositionedDiagram>(
  lowerer: (ctx: RenderContext<TPositioned>) => ReturnType<NonNullable<FamilyDescriptor['lowerScene']>>,
): NonNullable<FamilyDescriptor['lowerScene']> {
  return adaptOwnedSceneLowering(lowerer, inheritDirectDrawing(lowerer, ctx => lowerer(ctx as RenderContext<TPositioned>)))
}

export function layoutResult<TPositioned extends PositionedDiagram>(
  positioned: TPositioned,
  extra: Omit<FamilyLayoutResult<TPositioned>, 'positioned'> = {},
): FamilyLayoutResult<TPositioned> {
  return { positioned, ...extra }
}

/** Assemble the SVG-only descriptor loaded by the async browser entry.
 * Agent editing and ASCII stay out of these chunks. Each family retains its
 * pure positioned view so final geometry is certified before lowering. */
export function createBrowserFamilyDescriptor(
  data: BrowserFamilyDescriptorData,
  hooks: BrowserSvgFamilyHooks,
): FamilyDescriptor {
  const descriptor: FamilyDescriptor = Object.freeze({
    ...data,
    ...hooks,
    contractVersion: 2,
    capabilityEvidence: Object.freeze([]),
  })
  enrollOwnedFamily(descriptor)
  return descriptor
}

function basaltOnly(): never {
  throw new TypeError('This request needs the positioned graph path, which the lazy browser build does not ship for Flowchart and State')
}

/** Flowchart and State draw SVG through Basalt only in the lazy build. The
 * positioned hooks keep the descriptor's scene shape and refuse when reached. */
export function basaltOnlyHooks(hooks: Pick<FamilyDescriptor, 'configDiagnostics' | 'statementEnds' | 'normalizeRequest' | 'renderStagedSvg'>): BrowserSvgFamilyHooks {
  return { ...hooks, layout: basaltOnly, projectPositioned: basaltOnly, lowerScene: basaltOnly }
}
