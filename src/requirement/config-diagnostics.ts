import type { FamilyOperations } from '../agent/families.ts'
import { diagnoseFamilyConfig } from '../shared/family-config-diagnostics.ts'
import { REQUIREMENT_VALUE_RULES } from './layout.ts'

export const diagnoseRequirementConfig: NonNullable<FamilyOperations['configDiagnostics']> = context =>
  diagnoseFamilyConfig('requirement', context, REQUIREMENT_VALUE_RULES)
