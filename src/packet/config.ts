import type { MermaidFrontmatterMap } from '../mermaid-source.ts'
import { getFrontmatterMap } from '../mermaid-source.ts'
import { boolean, configValue, oneOf, positiveSpacing, rule, spacing, type ConfigValueRule } from '../shared/config-value-rules.ts'
import type { PacketVisualConfig } from './types.ts'

export const PACKET_CONFIG_KEYS = ['bitsPerRow', 'bitOrder', 'showBits', 'rowHeight', 'bitWidth', 'paddingX', 'paddingY', 'useMaxWidth'] as const
/** The values each `packet` key admits, read by the resolver and the
 * diagnostics alike: sizes and gaps no larger than a Scene can hold. */
export const PACKET_VALUE_RULES: Readonly<Record<(typeof PACKET_CONFIG_KEYS)[number], ConfigValueRule>> = {
  bitsPerRow: rule('a positive safe integer', value => Number.isSafeInteger(value) && Number(value) >= 1),
  bitOrder: oneOf('ascending', 'descending'),
  showBits: boolean,
  rowHeight: positiveSpacing,
  bitWidth: positiveSpacing,
  paddingX: spacing,
  paddingY: spacing,
  useMaxWidth: boolean,
}
export function resolvePacketConfig(frontmatter: MermaidFrontmatterMap = {}): PacketVisualConfig {
  const raw = getFrontmatterMap(frontmatter, ['packet'])
  const value = <T>(key: (typeof PACKET_CONFIG_KEYS)[number]): T | undefined => configValue<T>(PACKET_VALUE_RULES, raw, key)
  return {
    bitsPerRow: value<number>('bitsPerRow') ?? 32,
    bitOrder: value<string>('bitOrder') === 'descending' ? 'descending' : 'ascending',
    showBits: value<boolean>('showBits') !== false,
    rowHeight: value<number>('rowHeight') ?? 32,
    bitWidth: value<number>('bitWidth') ?? 32,
    paddingX: value<number>('paddingX') ?? 5,
    paddingY: value<number>('paddingY') ?? 5,
  }
}
