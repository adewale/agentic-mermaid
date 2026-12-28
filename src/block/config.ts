import { boolean, clampedNumber, type ConfigValueRule } from '../shared/config-value-rules.ts'

/** The `block` keys this renderer reads, and the values it admits; its
 * diagnostics read the same table. `padding`, the least gap between blocks,
 * is drawn at most 200 apart. */
export const BLOCK_VALUE_RULES: Readonly<Record<string, ConfigValueRule>> = {
  padding: clampedNumber('a finite number from 0 through 200', value => (typeof value === 'number' && value >= 0 ? value : undefined), 0, 200),
  useMaxWidth: boolean,
}
