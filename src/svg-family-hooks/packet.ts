import { type BrowserSvgFamilyHooks, layoutResult, positionedView, scene } from '../browser-lazy/family.ts'
import { resolvePacketConfig } from '../packet/config.ts'
import { diagnosePacketConfig } from '../packet/config-diagnostics.ts'
import { layoutPacketDiagram } from '../packet/layout.ts'
import { parsePacketDrawing } from '../packet/parser.ts'
import { projectPacketPositioned } from '../packet/projection.ts'
import { lowerPacketScene } from '../packet/renderer.ts'

export const PACKET_SVG_HOOKS = {
  configDiagnostics: diagnosePacketConfig,
  normalizeRequest: ctx => ({ familyConfig: { visual: resolvePacketConfig(ctx.source.frontmatter) } }),
  layout: ctx => layoutResult(layoutPacketDiagram(parsePacketDrawing(ctx.source, ctx.source.accessibility), ctx.renderOptions, (ctx.familyConfig as { visual?: ReturnType<typeof resolvePacketConfig> } | undefined)?.visual ?? resolvePacketConfig(), ctx.styleFace)),
  projectPositioned: positionedView(projectPacketPositioned),
  lowerScene: scene(lowerPacketScene),
} satisfies BrowserSvgFamilyHooks
