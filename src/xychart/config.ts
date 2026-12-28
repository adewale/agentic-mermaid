import type {
  ResolvedXYAxisRenderConfig,
  ResolvedXYChartConfig,
  XYAxisRenderConfig,
  XYChartConfig,
} from './types.ts'
import { boolean, configValue, finite, oneOf, positiveSpacing, range, rule, spacing, type ConfigValueRule } from '../shared/config-value-rules.ts'

/** The values each `xyChart` key admits, read by the resolver and the
 * diagnostics alike: sizes and gaps no larger than a Scene can hold. */
export const XYCHART_VALUE_RULES: Readonly<Record<string, ConfigValueRule>> = {
  width: positiveSpacing, height: positiveSpacing, useMaxWidth: boolean, useWidth: positiveSpacing,
  titleFontSize: positiveSpacing, titlePadding: spacing,
  chartOrientation: oneOf('vertical', 'horizontal'), plotReservedSpacePercent: range(0, 100, false),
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

export function resolveXYAxisRenderConfig(config?: XYAxisRenderConfig): ResolvedXYAxisRenderConfig {
  return {
    showLabel: getBoolean(config?.showLabel, DEFAULT_XY_AXIS_CONFIG.showLabel),
    labelFontSize: axisNumber(config, 'labelFontSize'),
    labelPadding: axisNumber(config, 'labelPadding'),
    showTitle: getBoolean(config?.showTitle, DEFAULT_XY_AXIS_CONFIG.showTitle),
    titleFontSize: axisNumber(config, 'titleFontSize'),
    titlePadding: axisNumber(config, 'titlePadding'),
    showTick: getBoolean(config?.showTick, DEFAULT_XY_AXIS_CONFIG.showTick),
    tickLength: axisNumber(config, 'tickLength'),
    tickWidth: axisNumber(config, 'tickWidth'),
    showAxisLine: getBoolean(config?.showAxisLine, DEFAULT_XY_AXIS_CONFIG.showAxisLine),
    axisLineWidth: axisNumber(config, 'axisLineWidth'),
  }
}

export function resolveXYChartRenderConfig(config: XYChartConfig): ResolvedXYChartConfig {
  return {
    width: chartNumber(config, 'width'),
    height: chartNumber(config, 'height'),
    useMaxWidth: getBoolean(config.useMaxWidth, DEFAULT_XY_CHART_CONFIG.useMaxWidth),
    useWidth: configValue<number>(XYCHART_VALUE_RULES, config, 'useWidth'),
    titleFontSize: chartNumber(config, 'titleFontSize'),
    titlePadding: chartNumber(config, 'titlePadding'),
    chartOrientation: config.chartOrientation === 'vertical' || config.chartOrientation === 'horizontal'
      ? config.chartOrientation
      : DEFAULT_XY_CHART_CONFIG.chartOrientation,
    plotReservedSpacePercent: Math.max(10, configValue<number>(XYCHART_VALUE_RULES, config, 'plotReservedSpacePercent') ?? DEFAULT_XY_CHART_CONFIG.plotReservedSpacePercent),
    showDataLabel: getBoolean(config.showDataLabel, DEFAULT_XY_CHART_CONFIG.showDataLabel),
    showDataLabelOutsideBar: getBoolean(config.showDataLabelOutsideBar, DEFAULT_XY_CHART_CONFIG.showDataLabelOutsideBar),
    showTitle: getBoolean(config.showTitle, DEFAULT_XY_CHART_CONFIG.showTitle),
    showLegend: getBoolean(config.showLegend, DEFAULT_XY_CHART_CONFIG.showLegend),
    legendFontSize: chartNumber(config, 'legendFontSize'),
    legendPadding: chartNumber(config, 'legendPadding'),
    xAxis: resolveXYAxisRenderConfig(config.xAxis),
    yAxis: resolveXYAxisRenderConfig(config.yAxis),
  }
}

type XYChartNumberKey = 'width' | 'height' | 'titleFontSize' | 'titlePadding' | 'legendFontSize' | 'legendPadding'
type XYAxisNumberKey = 'labelFontSize' | 'labelPadding' | 'titleFontSize' | 'titlePadding' | 'tickLength' | 'tickWidth' | 'axisLineWidth'

function chartNumber(config: XYChartConfig, key: XYChartNumberKey): number {
  return configValue<number>(XYCHART_VALUE_RULES, config, key) ?? DEFAULT_XY_CHART_CONFIG[key]
}

function axisNumber(config: XYAxisRenderConfig | undefined, key: XYAxisNumberKey): number {
  return configValue<number>(XY_AXIS_VALUE_RULES, config, key) ?? DEFAULT_XY_AXIS_CONFIG[key]
}

function getBoolean(value: boolean | undefined, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}
