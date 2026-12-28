import type { FamilyOperations } from '../agent/families.ts'
import { diagnoseFamilyConfig, configSection } from '../shared/family-config-diagnostics.ts'
import { XYCHART_VALUE_RULES, XY_AXIS_VALUE_RULES } from './config.ts'
import type { ConfigDiagnostic } from '../types.ts'

export const diagnoseXyChartConfig: NonNullable<FamilyOperations['configDiagnostics']> = context => {
  const diagnostics: ConfigDiagnostic[] = diagnoseFamilyConfig('xychart', context, XYCHART_VALUE_RULES)
  const config = configSection(context.root, context.config.section)
  const warn = (field: string, expected: string): void => {
    diagnostics.push({ code: 'INEFFECTIVE_CONFIG', field, message: `${field} must be ${expected}; the invalid value has no effect.` })
  }
  // The chart also reads these two from the top of the config when its own
  // section does not set them.
  const root = context.root && typeof context.root === 'object' && !Array.isArray(context.root) ? context.root as Record<string, unknown> : undefined
  for (const key of ['useMaxWidth', 'useWidth'] as const) {
    if (root && root[key] !== undefined && !(config && key in config) && !XYCHART_VALUE_RULES[key]!.valid(root[key])) warn(key, XYCHART_VALUE_RULES[key]!.expected)
  }
  if (!config) return diagnostics
  for (const axis of ['xAxis', 'yAxis'] as const) {
    const value = config[axis]
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue
    const axisConfig = value as Record<string, unknown>
    for (const key of Object.keys(axisConfig).sort()) {
      const valueRule = XY_AXIS_VALUE_RULES[key]
      if (!valueRule) warn(`xyChart.${axis}.${key}`, 'a documented axis-config field')
      else if (!valueRule.valid(axisConfig[key])) warn(`xyChart.${axis}.${key}`, valueRule.expected)
      else if (key === 'labelRotation') diagnostics.push({
        code: 'INEFFECTIVE_CONFIG',
        field: `xyChart.${axis}.${key}`,
        message: `xyChart ${axis}.${key} is accepted for Mermaid compatibility but has no effect on this renderer.`,
      })
    }
  }
  return diagnostics
}
