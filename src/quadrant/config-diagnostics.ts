import type { FamilyOperations } from '../agent/families.ts'
import { diagnoseFamilyConfig } from '../shared/family-config-diagnostics.ts'
import { QUADRANT_VALUE_RULES } from './config.ts'

export const diagnoseQuadrantConfig: NonNullable<FamilyOperations['configDiagnostics']> = context =>
  diagnoseFamilyConfig('quadrant', context, QUADRANT_VALUE_RULES)
