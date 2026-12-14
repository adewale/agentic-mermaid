// ============================================================================
// What a stroke join can paint, over every renderer we ship SVG to.
//
// A proof of separation needs the most ink a join can paint (its reach); a
// proof that a stroke covers something needs the least (its cover). The
// renderers disagree on two values the scene accepts: Chromium and Firefox
// do not implement `miter-clip` or `arcs` and compute both to `miter`
// (which bevels past the limit), while resvg clips a `miter-clip` at the
// limit and draws `arcs` as a miter. Every join value the scene validator
// admits has its entry here, and every proof reads joins through it.
// ============================================================================

/** The join values a scene may carry (`scene-validation-core.ts`). */
export type StrokeJoin = 'arcs' | 'bevel' | 'miter' | 'miter-clip' | 'round'

/**
 * - `reach`: `half` (round or bevel: within half the width of the vertex),
 *   `miter` (the miter tip while within the limit, else a bevel), or
 *   `clipped` (the miter tip within the limit, else cut at the limit).
 * - `cover`: `disc` (round: the whole disc of half the width), `miter` (the
 *   miter while within the limit, else only the bevel), or `chord` (the
 *   bevel's triangle only).
 */
export interface StrokeJoinModel { readonly reach: 'half' | 'miter' | 'clipped'; readonly cover: 'disc' | 'miter' | 'chord' }

const MODELS: Readonly<Record<StrokeJoin, StrokeJoinModel>> = {
  round: { reach: 'half', cover: 'disc' },
  bevel: { reach: 'half', cover: 'chord' },
  miter: { reach: 'miter', cover: 'miter' },
  // resvg clips at the limit (reaching past a bevel); the browsers miter.
  'miter-clip': { reach: 'clipped', cover: 'miter' },
  // resvg and the browsers all draw a miter.
  arcs: { reach: 'miter', cover: 'miter' },
}

/** The model of a join value; undefined for a value no renderer is known to
 * draw (a proof then keeps its most conservative bound). */
export function strokeJoinModel(join: string | undefined): StrokeJoinModel | undefined {
  return Object.hasOwn(MODELS, join ?? 'miter') ? MODELS[(join ?? 'miter') as StrokeJoin] : undefined
}

/** Whether a join may reach past half the width (some miter is drawn). */
export function joinMayMiter(join: string | undefined): boolean {
  return strokeJoinModel(join)?.reach !== 'half'
}

/** How far a join reaches from its vertex, in units of half the width, at a
 * bend whose two segments meet at angle theta, given sin(theta / 2) (0 at a
 * cusp, 1 straight on). Near the limit either outcome is possible, so the
 * larger reach is kept. Undefined for an unknown join or limit. */
export function joinReachRatio(join: string | undefined, limit: number, sine: number): number | undefined {
  const model = strokeJoinModel(join)
  if (!model || !(limit >= 1) || !Number.isFinite(limit) || !(sine >= 0) || !Number.isFinite(sine)) return undefined
  if (model.reach === 'half') return 1
  const ratio = sine > 0 ? 1 / sine : Infinity
  if (ratio <= limit * (1 + 1e-9)) return Math.max(1, ratio)
  return model.reach === 'clipped' ? limit : 1
}

/** How far from its vertex a join is sure to cover, toward the inside of the
 * turn's outer side, as a fraction of half the width: the whole disc (1)
 * for a round join or a miter surely within its limit, else the bevel's
 * chord, which stands sin(theta / 2) of half the width from the vertex. */
export function joinCoverRatio(join: string | undefined, limit: number, sine: number): number {
  const model = strokeJoinModel(join)
  if (!model || !(sine >= 0) || !Number.isFinite(sine)) return 0
  if (model.cover === 'disc') return 1
  if (model.cover === 'miter' && limit >= 1 && Number.isFinite(limit) && sine * limit >= 1 + 1e-9) return 1
  return Math.min(1, sine)
}

/** The smallest device scale (device pixels per user unit) at which the
 * certificate's stroke-join proofs hold; certificates state it as
 * `minimumDeviceScale`. Skia's stroker (Chromium; tiny-skia in resvg) skips
 * a segment shorter than 1/16384 of a device pixel and joins its
 * neighbours, so which segments are drawn depends on the device scale. */
export const MIN_DEVICE_SCALE = 1 / 16

/** A segment longer than this (user units) is stroked at every device scale
 * of MIN_DEVICE_SCALE or more, as it exceeds 1 / (16384 * MIN_DEVICE_SCALE)
 * = 1/1024; one this short or shorter may be stroked or skipped. A
 * zero-length one is always skipped. */
export const SKIPPABLE_SEGMENT = 1e-3

/** SKIPPABLE_SEGMENT in a frame drawn `scale` user units per local unit
 * (a marker's units, a transformed primitive's own coordinates): a frame
 * drawn smaller reaches the device skip at longer local lengths. */
export function skippableSegment(scale = 1): number {
  return scale >= 1 ? SKIPPABLE_SEGMENT : scale > 0 ? SKIPPABLE_SEGMENT / scale : Infinity
}

/** The least a linear map [a, b, c, d] stretches any length: its smaller
 * singular value. */
export function leastStretch([a, b, c, d]: readonly number[]): number {
  return Math.abs(Math.hypot(a! + d!, b! - c!) - Math.hypot(a! - d!, b! + c!)) / 2
}

/** A polygon or polyline's vertices as the renderers stroke them: exact
 * repeats dropped, a closed ring's closing repeat included, so each vertex
 * joins its real neighbours. `uncertain[i]` says a segment at vertex `i` is
 * shorter than `skippable` (SKIPPABLE_SEGMENT in user units): its join there
 * may be either, so a proof gives it neither a miter's exact reach nor any
 * cover. */
export function strokeRing<P extends { x: number; y: number }>(points: readonly P[], closed: boolean, skippable = SKIPPABLE_SEGMENT): { points: P[]; uncertain: boolean[] } {
  const kept: P[] = []
  for (const p of points) if (!kept.length || p.x !== kept.at(-1)!.x || p.y !== kept.at(-1)!.y) kept.push(p)
  if (closed) while (kept.length > 1 && kept.at(-1)!.x === kept[0]!.x && kept.at(-1)!.y === kept[0]!.y) kept.pop()
  const n = kept.length
  const short = (a: P, b: P) => Math.hypot(b.x - a.x, b.y - a.y) <= skippable
  const uncertain = kept.map((v, i) => (closed || i > 0) && n > 1 && short(kept[(i + n - 1) % n]!, v) || (closed || i < n - 1) && n > 1 && short(v, kept[(i + 1) % n]!))
  return { points: kept, uncertain }
}
