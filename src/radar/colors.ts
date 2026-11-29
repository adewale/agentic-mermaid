// Radar series colors. Curves overlap as translucent areas, so peers must
// differ in hue, not only in shade: the shared categorical palette's small
// same-family ladder (accent shades) left four official-example series as
// near-identical blues, and black beside near-black navy in a monochrome look.
import { categoricalPalette } from '../shared/categorical-palette.ts'
import { pieSliceColors, type PiePaletteInputs } from '../pie/palette.ts'

/** The smallest count the shared palette spreads around the hue wheel. */
const HUE_WHEEL_MIN = 7

/** Fill colors for `count` curves, in source order. One curve keeps the
 * accent; two to six take evenly spaced members of the shared hue wheel,
 * which keeps its background-visibility and pairwise-separation floors.
 * Authored cScale0..11 colors stay exact. Deterministic. */
export function radarSeriesColors(count: number, inputs: PiePaletteInputs = {}): string[] {
  if (count < 2) return pieSliceColors(count, inputs)
  const wheel = Math.max(count, HUE_WHEEL_MIN)
  const spread = categoricalPalette(wheel, { ...(inputs.accent ? { accent: inputs.accent } : {}), ...(inputs.bg ? { bg: inputs.bg } : {}) })
  const derived = Array.from({ length: count }, (_unused, index) => spread[Math.round(index * wheel / count)]!)
  const overrides = inputs.overrides
  return overrides?.length ? derived.map((color, index) => overrides[index % 12] ?? color) : derived
}
