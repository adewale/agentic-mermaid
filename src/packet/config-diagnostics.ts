import type { FamilyOperations } from '../agent/families.ts'
import { diagnoseFamilyConfig } from '../shared/family-config-diagnostics.ts'
import { PACKET_VALUE_RULES } from './config.ts'

export const diagnosePacketConfig: NonNullable<FamilyOperations['configDiagnostics']> = context =>
  diagnoseFamilyConfig('packet', context, PACKET_VALUE_RULES)
