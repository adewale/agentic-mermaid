import type { FamilyOperations } from '../agent/families.ts'
import type { ConfigDiagnostic } from '../types.ts'
import { configSection, diagnoseFamilyConfig } from '../shared/family-config-diagnostics.ts'
import { FLOWCHART_VALUE_RULES } from '../flowchart-config.ts'

export const diagnoseFlowchartConfig: NonNullable<FamilyOperations['configDiagnostics']> = context =>
  diagnoseFamilyConfig('flowchart', context, FLOWCHART_VALUE_RULES)

/** The `flowchart` section's value diagnostics for a family that reads it
 * through resolveFlowchartRenderOptions without owning it (Swimlane,
 * AgentFlow): a value it ignores is named as a Flowchart names it. */
export function flowchartSectionDiagnostics(root: unknown): ConfigDiagnostic[] {
  const section = configSection(root, 'flowchart')
  if (!section) return []
  return Object.entries(FLOWCHART_VALUE_RULES)
    .filter(([key, rule]) => key in section && !rule.valid(section[key]))
    .map(([key, rule]) => ({ code: 'INEFFECTIVE_CONFIG', field: `flowchart.${key}`, message: `flowchart.${key} must be ${rule.expected}; the invalid value has no effect.` }))
}
