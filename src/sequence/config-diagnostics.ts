import type { FamilyOperations } from '../agent/families.ts'
import { diagnoseFamilyConfig } from '../shared/family-config-diagnostics.ts'
import { SEQUENCE_VALUE_RULES } from './config.ts'

export const diagnoseSequenceConfig: NonNullable<FamilyOperations['configDiagnostics']> = context =>
  diagnoseFamilyConfig('sequence', context, SEQUENCE_VALUE_RULES)
