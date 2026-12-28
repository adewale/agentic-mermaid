import type { FamilyOperations } from '../agent/families.ts'
import { mermaidThemeConfigDiagnostics, resolveDiagramColors, resolveThemeColors } from '../color-resolver.ts'
import type { MermaidRuntimeConfig } from '../mermaid-source.ts'
import { configSection, diagnoseFamilyConfig } from '../shared/family-config-diagnostics.ts'
import { boolean, rule, type ConfigValueRule } from '../shared/config-value-rules.ts'
import type { DiagramColors } from '../theme.ts'
import { FLOWCHART_VALUE_RULES } from '../flowchart/config-diagnostics.ts'
import type { RenderOptions } from '../types.ts'

const VALUE_RULES: Record<string, ConfigValueRule> = {
  automaticLaneOrdering: boolean, ignoreCrossLaneEdges: boolean, optimizeRanksByCrossings: boolean,
  lineHops: rule('a boolean, "arc" or "gap"', value => typeof value === 'boolean' || value === 'arc' || value === 'gap'),
}

/** Mermaid's `swimlane` section tunes its own lane layout. A key whose value
 * asks for what this renderer already draws (source lane order, the lane
 * layout, no hops, the classic look) is honoured silently; `theme` is
 * honoured as the diagram's theme, as Mermaid scopes it; every other value is
 * named, since this renderer cannot draw it. `ignoreCrossLaneEdges` and
 * `optimizeRanksByCrossings` steer Mermaid's ranker, which this renderer does
 * not use: steps follow the authored flow (docs/design/families/swimlane.md). */
export const diagnoseSwimlaneConfig: NonNullable<FamilyOperations['configDiagnostics']> = context => {
  const diagnostics = [...diagnoseFamilyConfig('swimlane', context, VALUE_RULES)]
  // A Swimlane reads the `flowchart` section's spacing and wrapping width as
  // a Flowchart does, so a value it ignores is named as there.
  const flowchart = configSection(context.root, 'flowchart')
  for (const [key, rule] of Object.entries(FLOWCHART_VALUE_RULES)) {
    if (flowchart && key in flowchart && !rule.valid(flowchart[key])) diagnostics.push({ code: 'INEFFECTIVE_CONFIG', field: `flowchart.${key}`, message: `flowchart.${key} must be ${rule.expected}; the invalid value has no effect.` })
  }
  const config = configSection(context.root, 'swimlane')
  if (!config) return diagnostics
  const named = (key: string, message: string): void => { diagnostics.push({ code: 'INEFFECTIVE_CONFIG', field: `swimlane.${key}`, message }) }
  const valid = (key: string) => key in config && (VALUE_RULES[key]?.valid(config[key]) ?? true)
  if (valid('automaticLaneOrdering') && config.automaticLaneOrdering === true) named('automaticLaneOrdering', 'swimlane.automaticLaneOrdering has no effect: lanes are always drawn in the order they are written.')
  for (const key of ['ignoreCrossLaneEdges', 'optimizeRanksByCrossings']) {
    if (valid(key)) named(key, `swimlane.${key} has no effect: it tunes Mermaid's own ranker, and this renderer places every task on the step after the task that hands off to it, in authored order.`)
  }
  if (valid('lineHops') && config.lineHops !== false) named('lineHops', 'swimlane.lineHops has no effect: crossing routes are drawn without hops.')
  if ('layout' in config && config.layout !== 'swimlane') named('layout', `swimlane.layout ${JSON.stringify(config.layout)} has no effect: a Swimlane diagram is always drawn in lanes.`)
  if ('look' in config && config.look != null && config.look !== 'classic') named('look', `swimlane.look ${JSON.stringify(config.look)} has no effect here; choose looks with the style option (style 'hand-drawn', CLI --style hand-drawn).`)
  for (const diagnostic of mermaidThemeConfigDiagnostics({ theme: config.theme })) diagnostics.push({ ...diagnostic, field: 'swimlane.theme', message: diagnostic.message.replace(/^Mermaid theme/, 'swimlane.theme') })
  return diagnostics
}

/** Mermaid applies a diagram's own config section over the top-level keys,
 * so `swimlane.theme` chooses the theme of a Swimlane diagram. Explicit
 * colours and theme variables still win, as they do over a top-level theme. */
export function swimlaneThemeColors(config: MermaidRuntimeConfig, options: RenderOptions, font: string | undefined): Partial<DiagramColors> | undefined {
  const theme = configSection(config, 'swimlane')?.theme
  if (typeof theme !== 'string' || !resolveThemeColors(theme)) return undefined
  const { bg, fg, line, accent, muted, surface, border } = resolveDiagramColors(options, { ...config, theme }, font)
  return Object.fromEntries(Object.entries({ bg, fg, line, accent, muted, surface, border }).filter(([, value]) => value !== undefined))
}

/** Mermaid draws a flowchart whose layout is `swimlane` (top level, or its
 * own `flowchart` section, which Mermaid applies over the top level) with the
 * Swimlane layout: Swimlane differs from Flowchart only in its layout, so its
 * top-level subgraphs are lanes. */
export function flowchartUsesSwimlaneLayout(config: MermaidRuntimeConfig): boolean {
  const scoped = configSection(config, 'flowchart')
  return (scoped && 'layout' in scoped ? scoped.layout : config.layout) === 'swimlane'
}
