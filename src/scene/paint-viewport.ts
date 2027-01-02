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

type EnvelopePrimitive = Readonly<{ visibility?: 'conditional'; bounds?: Readonly<{ x: number; y: number; right: number; bottom: number }> }>
/** A canvas joined with painted envelopes. */
export type PaintExtrema = Readonly<{ x0: number; y0: number; x1: number; y1: number }>

/** Whether a leaf paints only in some state: its own visibility is
 * conditional (a hover target), it sits in a conditional group, or its group
 * opacity is not finite. The drawn viewport holds only unconditional paint.
 * A failed capture (the work allowance spent, or data that could not be
 * copied) is not a condition of paint: the leaf is written all the same. The
 * recorder sets a primitive's `visibility` from this predicate, or from a
 * failed capture, which only a direct drawing has and which folds its own
 * extrema with this predicate (review R28-1). */
export function conditionalPaint(node: Readonly<{ visibility?: 'conditional' }>, conditional: boolean, groupOpacity: number): boolean {
  return conditional || node.visibility === 'conditional' || !Number.isFinite(groupOpacity)
}

/** The canvas joined with every unconditional painted envelope: the one union
 * that sizes a viewport from the envelopes recorded as a drawing was drawn.
 * A Scene inspection records no failed capture, so its `visibility` is
 * `conditionalPaint`'s answer. */
export function paintEnvelopeExtrema(width: number, height: number, primitives: readonly EnvelopePrimitive[]): PaintExtrema {
  let x0 = 0, y0 = 0, x1 = width, y1 = height
  for (const primitive of primitives) {
    const b = primitive.bounds
    if (!b || primitive.visibility === 'conditional') continue
    x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.right); y1 = Math.max(y1, b.bottom)
  }
  return { x0, y0, x1, y1 }
}

/** The viewport a drawing is written with: its canvas, widened to hold the
 * given extrema (by default every unconditional painted envelope of the
 * inspection) unless the viewport is fixed. A direct drawing passes the
 * extrema it folded as it was drawn, which hold every leaf whatever the work
 * allowance observed (review R26-4); a certificate asked for later reports
 * the same viewport. */
export function paintViewport(width: number, height: number, inspection: Readonly<{ primitives: readonly EnvelopePrimitive[] }>, fixedViewport = false, extrema: PaintExtrema = paintEnvelopeExtrema(width, height, inspection.primitives)): Readonly<{ repaired: boolean; viewport: PaintViewport }> {
  return paintViewportFromExtrema(width, height, extrema.x0, extrema.y0, extrema.x1, extrema.y1, fixedViewport)
}
