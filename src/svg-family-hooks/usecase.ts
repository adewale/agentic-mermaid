import { statementsAlone } from '../shared/statement-reader.ts'
import { type BrowserSvgFamilyHooks, layoutResult, positionedView, scene } from '../browser-lazy/family.ts'
import { parseUsecaseDiagram, usecaseStatementEnds } from '../usecase/parser.ts'
import { projectUsecasePositioned } from '../usecase/projection.ts'
import type { PositionedUsecase } from '../usecase/types.ts'
import { sceneLowering } from '../scene/drawing.ts'
import { basaltDrawing, basaltLayout } from '../basalt/families/installed.ts'

export const USECASE_SVG_HOOKS = {
  statements: statementsAlone(text => parseUsecaseDiagram(`usecase-beta\n${text}`)),
  statementEnds: usecaseStatementEnds,
  layout: ctx => layoutResult(basaltLayout('usecase', ctx)),
  projectPositioned: positionedView(projectUsecasePositioned),
  lowerScene: scene(sceneLowering<PositionedUsecase>(basaltDrawing('usecase'))),
} satisfies BrowserSvgFamilyHooks
