import type { FamilyOperations } from '../agent/families.ts'
import { diagnoseFamilyConfig } from '../shared/family-config-diagnostics.ts'
import { KANBAN_VALUE_RULES } from './config.ts'

export const diagnoseKanbanConfig: NonNullable<FamilyOperations['configDiagnostics']> = context => {
  // A ticket link drawableLinkTarget refuses is reported per card
  // (LINK_NOT_DRAWN), as every family's link is.
  return diagnoseFamilyConfig('kanban', context, KANBAN_VALUE_RULES)
}
