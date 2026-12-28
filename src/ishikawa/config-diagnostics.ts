import type { FamilyOperations } from '../agent/families.ts'
import { boolean, spacing, type ConfigValueRule } from '../shared/config-value-rules.ts'
import { diagnoseFamilyConfig } from '../shared/family-config-diagnostics.ts'

/** The `ishikawa` keys this renderer reads, and the values it admits; the
 * layout hook reads the same table. */
export const ISHIKAWA_VALUE_RULES: Readonly<Record<string, ConfigValueRule>> = { diagramPadding: spacing, useMaxWidth: boolean }

export const diagnoseIshikawaConfig: NonNullable<FamilyOperations['configDiagnostics']> = context => diagnoseFamilyConfig('ishikawa', context, ISHIKAWA_VALUE_RULES)
