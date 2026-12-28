import type { FamilyOperations } from '../agent/families.ts'
import { diagnoseFamilyConfig } from '../shared/family-config-diagnostics.ts'
import { spacing, boolean, type ConfigValueRule } from '../shared/config-value-rules.ts'

const VALUE_RULES: Record<string, ConfigValueRule> = { nodeSpacing: spacing, rankSpacing: spacing, hierarchicalNamespaces: boolean }

export const diagnoseClassConfig: NonNullable<FamilyOperations['configDiagnostics']> = context =>
  diagnoseFamilyConfig('class', context, VALUE_RULES)
