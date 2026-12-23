import { formatSvgNumber } from '../shared/svg-number.ts'

/** Existing source-envelope policy, distinct from a final ink certificate. */
export interface PaintViewport { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
/** Layout arithmetic noise at an otherwise coincident canvas boundary. */
export const PAINT_ARITHMETIC_NOISE = 1e-6

/** Extrema include the original canvas before this exact scalar projection.
 * Outward rounding changes only the viewport, preserving the source aspect. */
export function paintViewportFromExtrema(width: number, height: number, x0: number, y0: number, x1: number, y1: number, fixedViewport = false): Readonly<{ repaired: boolean; viewport: PaintViewport }> {
  x0 = Math.min(0, x0 + PAINT_ARITHMETIC_NOISE); y0 = Math.min(0, y0 + PAINT_ARITHMETIC_NOISE)
  x1 = Math.max(width, x1 - PAINT_ARITHMETIC_NOISE); y1 = Math.max(height, y1 - PAINT_ARITHMETIC_NOISE)
  const repaired = !fixedViewport && (x0 < 0 || y0 < 0 || x1 > width || y1 > height)
  const expanded = { x: Math.floor(x0), y: Math.floor(y0), width: Math.ceil(x1) - Math.floor(x0), height: Math.ceil(y1) - Math.floor(y0) }
  if (repaired && width > 0 && height > 0) {
    const ratio = width / height
    // The aspect-preserving side is reported as the SVG writer emits it, so
    // the receipt's viewport is the written viewBox on every path.
    if (expanded.width / expanded.height > ratio) expanded.height = Number(formatSvgNumber(expanded.width / ratio))
    else expanded.width = Number(formatSvgNumber(expanded.height * ratio))
  }
  return { repaired, viewport: Object.freeze(repaired ? expanded : { x: 0, y: 0, width, height }) }
}
