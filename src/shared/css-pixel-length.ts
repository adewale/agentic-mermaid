/** The existing Scene finite scalar length grammar: a number or lowercase px.
 * No CSS evaluation or unit conversion; callers own range policy. */
const NUMBER_OR_PX = /^([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)(?:px)?$/
export function cssPixelLength(value: string): number | undefined {
  const match = value.trim().match(NUMBER_OR_PX)
  const number = match ? Number(match[1]) : Number.NaN
  return Number.isFinite(number) ? number : undefined
}
