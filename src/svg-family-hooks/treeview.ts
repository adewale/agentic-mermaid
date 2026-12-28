import { statementsAlone } from '../shared/statement-reader.ts'
import { type BrowserSvgFamilyHooks, layoutResult, positionedView, scene } from '../browser-lazy/family.ts'
import { diagnoseFamilyConfig } from '../shared/family-config-diagnostics.ts'
import { TREEVIEW_VALUE_RULES } from '../treeview/config.ts'
import { layoutTreeviewDiagram } from '../treeview/layout.ts'
import { parseTreeviewDiagram } from '../treeview/parser.ts'
import { projectTreeviewPositioned } from '../treeview/projection.ts'
import { lowerTreeviewScene } from '../treeview/renderer.ts'

export const TREEVIEW_SVG_HOOKS = {
  statements: statementsAlone(() => true),
  configDiagnostics: context => diagnoseFamilyConfig('treeview', context, TREEVIEW_VALUE_RULES),
  layout: ctx =>
    layoutResult(layoutTreeviewDiagram(parseTreeviewDiagram(ctx.source.authoredFamilyBody ?? ctx.source.familyBody), ctx.renderOptions, ctx.styleFace, typeof ctx.source.frontmatter.title === 'string' ? ctx.source.frontmatter.title : undefined, ctx.source.config.treeView as Record<string, unknown> | undefined)),
  projectPositioned: positionedView(projectTreeviewPositioned),
  lowerScene: scene(lowerTreeviewScene),
} satisfies BrowserSvgFamilyHooks
