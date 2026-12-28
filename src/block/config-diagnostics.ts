import type { FamilyOperations } from '../agent/families.ts'
import { diagnoseFamilyConfig } from '../shared/family-config-diagnostics.ts'
import { BLOCK_VALUE_RULES } from './config.ts'

export const diagnoseBlockConfig: NonNullable<FamilyOperations['configDiagnostics']> = context => diagnoseFamilyConfig('block', context, BLOCK_VALUE_RULES)
