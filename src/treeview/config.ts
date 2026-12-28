import { boolean, range, type ConfigValueRule } from '../shared/config-value-rules.ts'

/** The `treeView` keys the SVG and terminal renderers read, and the values
 * they admit; the diagnostics read the same table. */
export const TREEVIEW_VALUE_RULES: Readonly<Record<string, ConfigValueRule>> = {
  paddingY: range(0, 1000),
  rowIndent: range(1, 1000),
  showIcons: boolean,
}
