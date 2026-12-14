/**
 * The layout grid: positioned geometry lies on multiples of 1/128 px.
 *
 * A multiple of 1/128 is exact in binary and has a short exact decimal
 * spelling (at most seven fractional digits), so sums and differences of grid
 * values are again grid values, computed without roundoff, and a centre is
 * exact at 1/256. The SVG writer (`formatSvgNumber`) spells such a value in
 * full, so a written face equals the written sum of its box's written fields.
 * Positions round to the nearest grid line. A size fitted to measured content
 * rounds up, never narrower than what it holds, to a multiple of 1/64: its
 * half is then a grid value too, so boxes centred on one line keep their
 * edges on the grid. The owner is the ELK boundary (`src/elk-instance.ts`).
 */
const DIVISIONS = 128

/** The nearest layout grid value (ties toward +Infinity). Non-finite values are kept. */
export function snapToLayoutGrid(value: number): number {
  if (!Number.isFinite(value)) return value
  const snapped = Math.round(value * DIVISIONS) / DIVISIONS
  return snapped === 0 ? 0 : snapped
}

/** The least size not below `value` whose half is a layout grid value. Non-finite values are kept. */
export function fitSizeToLayoutGrid(value: number): number {
  if (!Number.isFinite(value)) return value
  const snapped = Math.ceil(value * DIVISIONS / 2) / (DIVISIONS / 2)
  return snapped === 0 ? 0 : snapped
}
