import { parseBlockDiagram } from '../block/parser.ts'
import { statementsAlone } from '../shared/statement-reader.ts'
import { diagnoseBlockConfig } from '../block/config-diagnostics.ts'
import { layoutResult, positionedView, scene, type BrowserSvgFamilyHooks } from '../browser-lazy/family.ts'
import { lowerBlockScene, projectBlockPositioned } from '../block/renderer.ts'
import { basaltLayout } from '../basalt/families/installed.ts'

export const BLOCK_SVG_HOOKS = {
  statements: statementsAlone(text => parseBlockDiagram(`block\n${text}`)),
  configDiagnostics: diagnoseBlockConfig,
  layout: ctx => layoutResult(basaltLayout('block', ctx)),
  projectPositioned: positionedView(projectBlockPositioned),
  lowerScene: scene(lowerBlockScene),
} satisfies BrowserSvgFamilyHooks
