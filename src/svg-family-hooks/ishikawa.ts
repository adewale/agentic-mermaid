import { statementsAlone } from '../shared/statement-reader.ts'
import { layoutResult, positionedView, scene, type BrowserSvgFamilyHooks } from '../browser-lazy/family.ts'
import { parseIshikawaDiagram } from '../ishikawa/parser.ts'
import { layoutIshikawaDiagram } from '../ishikawa/layout.ts'
import { lowerIshikawaScene } from '../ishikawa/renderer.ts'
import { projectIshikawaPositioned } from '../ishikawa/projection.ts'
import { diagnoseIshikawaConfig, ISHIKAWA_VALUE_RULES } from '../ishikawa/config-diagnostics.ts'
import { configValue } from '../shared/config-value-rules.ts'

export const ISHIKAWA_SVG_HOOKS = {
  statements: statementsAlone(() => true),
  configDiagnostics: diagnoseIshikawaConfig,
  layout: ctx => {
    return layoutResult(
      layoutIshikawaDiagram(
        parseIshikawaDiagram(ctx.source.authoredFamilyBody ?? ctx.source.familyBody),
        ctx.renderOptions,
        ctx.styleFace,
        typeof ctx.source.frontmatter.title === 'string' ? ctx.source.frontmatter.title : undefined,
        configValue<number>(ISHIKAWA_VALUE_RULES, ctx.source.config.ishikawa, 'diagramPadding'),
      ),
    )
  },
  projectPositioned: positionedView(projectIshikawaPositioned),
  lowerScene: scene(lowerIshikawaScene),
} satisfies BrowserSvgFamilyHooks
