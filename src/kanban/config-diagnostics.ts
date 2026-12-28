import type { FamilyOperations } from '../agent/families.ts'
import { configSection, diagnoseFamilyConfig } from '../shared/family-config-diagnostics.ts'
import { KANBAN_VALUE_RULES, kanbanTicketUrl } from './config.ts'

export const diagnoseKanbanConfig: NonNullable<FamilyOperations['configDiagnostics']> = context => {
  const result = diagnoseFamilyConfig('kanban', context, KANBAN_VALUE_RULES)
  const base = configSection(context.root, 'kanban')?.ticketBaseUrl
  if (typeof base === 'string' && base && !kanbanTicketUrl(base, 'TICKET')) result.push({ code: 'INEFFECTIVE_CONFIG', field: 'kanban.ticketBaseUrl', message: 'kanban.ticketBaseUrl is not a safe inert link; ticket text is preserved without navigation.' })
  return result
}
