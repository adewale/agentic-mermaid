import { type BrowserSvgFamilyHooks, layoutResult, positionedView, scene } from '../browser-lazy/family.ts'
import { layoutUsecaseDiagram } from '../usecase/layout.ts'
import { parseUsecaseDiagram, usecaseStatementEnds } from '../usecase/parser.ts'
import { projectUsecasePositioned } from '../usecase/projection.ts'
import { lowerUsecaseScene } from '../usecase/renderer.ts'
import { basaltGraphKitSelected } from '../render-options-snapshot.ts'
import { basaltLayout } from '../basalt/families/installed.ts'
import type { PositionedUsecase } from '../usecase/types.ts'

export const USECASE_SVG_HOOKS = {
  statementEnds: usecaseStatementEnds,
  layout: ctx => layoutResult(basaltGraphKitSelected('usecase') ? basaltLayout<PositionedUsecase>('usecase', ctx) : layoutUsecaseDiagram(parseUsecaseDiagram(ctx.source.authoredFamilyBody ?? ctx.source.familyBody), ctx.renderOptions, ctx.styleFace, typeof ctx.source.frontmatter.title === 'string' ? ctx.source.frontmatter.title : undefined)),
  projectPositioned: positionedView(projectUsecasePositioned),
  lowerScene: scene(lowerUsecaseScene),
} satisfies BrowserSvgFamilyHooks
