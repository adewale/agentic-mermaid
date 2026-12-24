import { diagnoseBlockConfig } from '../block/config-diagnostics.ts'
import { layoutResult, positionedView, scene, type BrowserSvgFamilyHooks } from '../browser-lazy/family.ts'
import { lowerBlockScene, projectBlockPositioned } from '../block/renderer.ts'
import { basaltLayout } from '../basalt/families/installed.ts'

export const BLOCK_SVG_HOOKS = {
  configDiagnostics: diagnoseBlockConfig,
  layout: ctx => layoutResult(basaltLayout('block', ctx)),
  projectPositioned: positionedView(projectBlockPositioned),
  lowerScene: scene(lowerBlockScene),
} satisfies BrowserSvgFamilyHooks
