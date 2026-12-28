import type { FamilyOperations } from '../agent/families.ts'
import { diagnoseFamilyConfig } from '../shared/family-config-diagnostics.ts'
import { positive, positiveSpacing, type ConfigValueRule } from '../shared/config-value-rules.ts'

/** The `flowchart` keys the renderer reads (resolveFlowchartRenderOptions). */
export const FLOWCHART_VALUE_RULES: Readonly<Record<string, ConfigValueRule>> = { nodeSpacing: positiveSpacing, rankSpacing: positiveSpacing, wrappingWidth: positive }

export const diagnoseFlowchartConfig: NonNullable<FamilyOperations['configDiagnostics']> = context =>
  diagnoseFamilyConfig('flowchart', context, FLOWCHART_VALUE_RULES)
