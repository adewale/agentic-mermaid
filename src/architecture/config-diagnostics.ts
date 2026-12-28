import type { FamilyOperations } from '../agent/families.ts'
import { diagnoseFamilyConfig } from '../shared/family-config-diagnostics.ts'
import { ARCHITECTURE_VALUE_RULES } from './config.ts'

export const diagnoseArchitectureConfig: NonNullable<FamilyOperations['configDiagnostics']> = context =>
  diagnoseFamilyConfig('architecture', context, ARCHITECTURE_VALUE_RULES)
