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

/** The canvas joined with every unconditional painted envelope: the one union
 * that sizes a viewport, whether the drawing's own viewport or a writer's
 * emitted one, from the envelopes recorded as it was drawn. `paints` names
 * the primitives that count; by default every one not conditional. */
export function paintEnvelopeExtrema<P extends EnvelopePrimitive>(width: number, height: number, primitives: readonly P[], paints: (primitive: P) => boolean = primitive => primitive.visibility !== 'conditional'): Readonly<{ x0: number; y0: number; x1: number; y1: number }> {
  let x0 = 0, y0 = 0, x1 = width, y1 = height
  for (const primitive of primitives) {
    const b = primitive.bounds
    if (!b || !paints(primitive)) continue
    x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.right); y1 = Math.max(y1, b.bottom)
  }
  return { x0, y0, x1, y1 }
}

// Primitives conditional only because the paint work allowance did not
// observe them, by inspection. They still paint; only a certificate reads the
// allowance (plan decision 45).
const unobservedPaint = new WeakMap<object, ReadonlySet<string>>()

/** Record, as a drawing is inspected, the keys of its primitives the work
 * allowance left unobserved. */
export function retainUnobservedPaint(inspection: object, keys: ReadonlySet<string>): void {
  if (keys.size) unobservedPaint.set(inspection, keys)
}

/** Whether a primitive of this inspection paints: not conditional, or
 * conditional only because the work allowance did not observe it. */
export function drawnPaint(inspection: object): (primitive: EnvelopePrimitive & { readonly key?: string }) => boolean {
  const unobserved = unobservedPaint.get(inspection)
  if (!unobserved) return primitive => primitive.visibility !== 'conditional'
  // A connector's label primitives carry its occurrence key and a suffix.
  const leafKey = (key: string) => { const at = key.indexOf('.label.'); return at < 0 ? key : key.slice(0, at) }
  return primitive => primitive.visibility !== 'conditional' || (primitive.key !== undefined && unobserved.has(leafKey(primitive.key)))
}

/** The viewport a drawing is written with: its canvas, widened to hold every
 * painted envelope unless the viewport is fixed. The drawing path computes it
 * on every render, whatever the work allowance observed; a certificate asked
 * for later reports the same one. */
export function paintViewport(width: number, height: number, inspection: Readonly<{ primitives: readonly (EnvelopePrimitive & { readonly key?: string })[] }>, fixedViewport = false): Readonly<{ repaired: boolean; viewport: PaintViewport }> {
  const extrema = paintEnvelopeExtrema(width, height, inspection.primitives, drawnPaint(inspection))
  return paintViewportFromExtrema(width, height, extrema.x0, extrema.y0, extrema.x1, extrema.y1, fixedViewport)
}
