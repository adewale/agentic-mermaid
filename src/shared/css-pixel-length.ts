/** The existing Scene finite scalar length grammar: a number or lowercase px.
 * No CSS evaluation or unit conversion; callers own range policy. */
const NUMBER_OR_PX = /^([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)(?:px)?$/
export function cssPixelLength(value: string): number | undefined {
  const match = value.trim().match(NUMBER_OR_PX)
  const number = match ? Number(match[1]) : Number.NaN
  return Number.isFinite(number) ? number : undefined
}

/** Raised when Basalt's writer meets an authored width it cannot write. The
 * render then takes the positioned path, whose Scene check draws or refuses
 * the width by the one rule every other output has. */
export class UnwrittenStrokeWidth extends Error {}

/** An authored width as Basalt's writer takes it: a nonnegative number or px length. */
export function writerStrokeWidth(authored: string | undefined): string | undefined {
  if (authored !== undefined && !((cssPixelLength(authored) ?? -1) >= 0)) throw new UnwrittenStrokeWidth(authored)
  return authored
}
