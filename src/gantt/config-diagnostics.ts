import type { FamilyOperations } from '../agent/families.ts'
import { diagnoseFamilyConfig } from '../shared/family-config-diagnostics.ts'
import { GANTT_VALUE_RULES } from './parser.ts'

export const diagnoseGanttConfig: NonNullable<FamilyOperations['configDiagnostics']> = context =>
  diagnoseFamilyConfig('gantt', context, GANTT_VALUE_RULES)
