import { DEFAULT_LAYER_SPACING } from './link-rank-gap.ts'

export const DEFAULTS = {
  font: 'Inter',
  padding: 40,
  nodeSpacing: 28,
  layerSpacing: DEFAULT_LAYER_SPACING,
  mergeEdges: true,
  thoroughness: 3,
} as const
