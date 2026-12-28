import type {
  ResolvedXYAxisRenderConfig,
  ResolvedXYChartConfig,
  XYAxisRenderConfig,
  XYChartConfig,
} from './types.ts'
import { boolean, clampedNumber, configValue, finite, oneOf, positiveSpacing, rule, spacing, type ConfigValueRule } from '../shared/config-value-rules.ts'

/** The values each `xyChart` key admits, read by the resolver and the
 * diagnostics alike: sizes and gaps no larger than a Scene can hold. */
export const XYCHART_VALUE_RULES: Readonly<Record<string, ConfigValueRule>> = {
  width: positiveSpacing, height: positiveSpacing, useMaxWidth: boolean, useWidth: positiveSpacing,
  titleFontSize: positiveSpacing, titlePadding: spacing,
  chartOrientation: oneOf('vertical', 'horizontal'),
  // The plot keeps at least a tenth of the chart.
  plotReservedSpacePercent: clampedNumber('a finite number from 10 through 100', value => (typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 100 ? value : undefined), 10, 100),
  showDataLabel: boolean, showDataLabelOutsideBar: boolean, showTitle: boolean, showLegend: boolean,
  legendFontSize: positiveSpacing, legendPadding: spacing,
  xAxis: rule('an axis-config object', value => Boolean(value) && typeof value === 'object' && !Array.isArray(value)),
  yAxis: rule('an axis-config object', value => Boolean(value) && typeof value === 'object' && !Array.isArray(value)),
}

/** The values each `xyChart.xAxis` / `yAxis` key admits. */
export const XY_AXIS_VALUE_RULES: Readonly<Record<string, ConfigValueRule>> = {
  showLabel: boolean, labelFontSize: positiveSpacing, labelPadding: spacing, labelRotation: finite,
  showTitle: boolean, titleFontSize: positiveSpacing, titlePadding: spacing,
  showTick: boolean, tickLength: spacing, tickWidth: positiveSpacing,
  showAxisLine: boolean, axisLineWidth: positiveSpacing,
}

/** Axis keys accepted for Mermaid compatibility that the drawing does not read. */
export const XY_AXIS_IGNORED_KEYS: ReadonlySet<string> = new Set(['labelRotation'])

/** Keys the chart reads from the top of the config when its own section has
 * no valid value. */
export const XYCHART_TOP_LEVEL_KEYS = ['useMaxWidth', 'useWidth'] as const

/** The one reading of a top-level fallback key: the section's valid value,
 * otherwise the top level's. `ignored` hears of a top-level value read and
 * found invalid. */
export function xyChartFallbackValue<T>(section: unknown, top: unknown, key: typeof XYCHART_TOP_LEVEL_KEYS[number], ignored?: (key: string) => void): T | undefined {
  const own = configValue<T>(XYCHART_VALUE_RULES, section, key)
  if (own !== undefined) return own
  const value = configValue<T>(XYCHART_VALUE_RULES, top, key)
  if (value === undefined && top && typeof top === 'object' && !Array.isArray(top) && (top as Record<string, unknown>)[key] !== undefined) ignored?.(key)
  return value
}

export const DEFAULT_XY_AXIS_CONFIG: ResolvedXYAxisRenderConfig = {
  showLabel: true,
  labelFontSize: 14,
  labelPadding: 5,
  showTitle: true,
  titleFontSize: 16,
  titlePadding: 5,
  showTick: true,
  tickLength: 5,
  tickWidth: 2,
  showAxisLine: true,
  axisLineWidth: 2,
}

export const DEFAULT_XY_CHART_CONFIG: ResolvedXYChartConfig = {
  width: 700,
  height: 500,
  useMaxWidth: true,
  useWidth: undefined,
  titleFontSize: 20,
  titlePadding: 10,
  chartOrientation: 'vertical',
  plotReservedSpacePercent: 50,
  showDataLabel: false,
  showDataLabelOutsideBar: false,
  showTitle: true,
  showLegend: true,
  legendFontSize: 14,
  legendPadding: 5,
  xAxis: { ...DEFAULT_XY_AXIS_CONFIG },
  yAxis: { ...DEFAULT_XY_AXIS_CONFIG },
}

/** Fill the defaults the reader left unset; every value it set is admitted. */
export function resolveXYAxisRenderConfig(config: XYAxisRenderConfig = {}): ResolvedXYAxisRenderConfig {
  return {
    showLabel: config.showLabel ?? DEFAULT_XY_AXIS_CONFIG.showLabel,
    labelFontSize: config.labelFontSize ?? DEFAULT_XY_AXIS_CONFIG.labelFontSize,
    labelPadding: config.labelPadding ?? DEFAULT_XY_AXIS_CONFIG.labelPadding,
    showTitle: config.showTitle ?? DEFAULT_XY_AXIS_CONFIG.showTitle,
    titleFontSize: config.titleFontSize ?? DEFAULT_XY_AXIS_CONFIG.titleFontSize,
    titlePadding: config.titlePadding ?? DEFAULT_XY_AXIS_CONFIG.titlePadding,
    showTick: config.showTick ?? DEFAULT_XY_AXIS_CONFIG.showTick,
    tickLength: config.tickLength ?? DEFAULT_XY_AXIS_CONFIG.tickLength,
    tickWidth: config.tickWidth ?? DEFAULT_XY_AXIS_CONFIG.tickWidth,
    showAxisLine: config.showAxisLine ?? DEFAULT_XY_AXIS_CONFIG.showAxisLine,
    axisLineWidth: config.axisLineWidth ?? DEFAULT_XY_AXIS_CONFIG.axisLineWidth,
  }
}

/** Fill the defaults the reader (`resolveXYChartConfig`) left unset; every
 * value it set is admitted by XYCHART_VALUE_RULES. */
export function resolveXYChartRenderConfig(config: XYChartConfig): ResolvedXYChartConfig {
  const defaults = DEFAULT_XY_CHART_CONFIG
  return {
    width: config.width ?? defaults.width,
    height: config.height ?? defaults.height,
    useMaxWidth: config.useMaxWidth ?? defaults.useMaxWidth,
    useWidth: config.useWidth,
    titleFontSize: config.titleFontSize ?? defaults.titleFontSize,
    titlePadding: config.titlePadding ?? defaults.titlePadding,
    chartOrientation: config.chartOrientation ?? defaults.chartOrientation,
    plotReservedSpacePercent: config.plotReservedSpacePercent ?? defaults.plotReservedSpacePercent,
    showDataLabel: config.showDataLabel ?? defaults.showDataLabel,
    showDataLabelOutsideBar: config.showDataLabelOutsideBar ?? defaults.showDataLabelOutsideBar,
    showTitle: config.showTitle ?? defaults.showTitle,
    showLegend: config.showLegend ?? defaults.showLegend,
    legendFontSize: config.legendFontSize ?? defaults.legendFontSize,
    legendPadding: config.legendPadding ?? defaults.legendPadding,
    xAxis: resolveXYAxisRenderConfig(config.xAxis),
    yAxis: resolveXYAxisRenderConfig(config.yAxis),
  }
}
