import type { FamilyOperations } from '../agent/families.ts'
import { diagnoseFamilyConfig } from '../shared/family-config-diagnostics.ts'
import { JOURNEY_VALUE_RULES } from './layout.ts'

export const diagnoseJourneyConfig: NonNullable<FamilyOperations['configDiagnostics']> = context =>
  diagnoseFamilyConfig('journey', context, JOURNEY_VALUE_RULES)
