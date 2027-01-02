// ============================================================================
// What a sketch backend painted, as typed marks, for paint certification.
//
// A sketched look redraws a mark's outline, fill or shaft as new paths. The
// sketch backend reports, for every Scene leaf it drew differently, the marks
// that stand for what it wrote in their place: each sketched path as a path
// mark with exactly the data and paint it wrote, the crisp pieces it kept,
// the invisible carriers and marker twins of a connector, and a label's halo.
// Its markup is written from the same typed values, so this evidence cannot
// drift from the SVG. Certification reads only these marks, never markup.
//
// The sketch backends stay out of the shared core: they register their
// evidence renderer here when they load, and only a render that selected one
// asks for it.
// ============================================================================

import type { ConnectorMark, SceneDoc, ShapeMark, TextMark } from './ir.ts'
import type { StyleBackend, StyleBackendContext } from './backend.ts'

/** One painted mark standing for part of what a sketch drew in place of a
 * Scene leaf. `ink` marks sketched line ink: `stroke` paints along its
 * geometry; `filled` (a freehand ribbon) fills the region its geometry
 * encloses. Line ink under later text needs a halo or an opaque cover even
 * when both belong to one owner: the crisp composition it replaced did not
 * draw there. */
export interface SketchPaintLeaf {
  readonly node: ShapeMark | ConnectorMark | TextMark
  readonly ink?: 'stroke' | 'filled'
}

export interface SketchPaintEvidence {
  /** By the inspection key of the Scene leaf drawn in their place
   * (`scene.<part>(.<child>)*`); a leaf with no entry was drawn as its crisp
   * element. An empty list means the leaf drew nothing. */
  readonly leaves: ReadonlyMap<string, readonly SketchPaintLeaf[]>
  /** Top-level marker twins, removed from their original connector's list
   * and painted once immediately after the indexed part, in root space. */
  readonly after?: ReadonlyMap<number, readonly SketchPaintLeaf[]>
  /** Painted under every part, after the page: a look's ruled or grid lines. */
  readonly backdrop: readonly SketchPaintLeaf[]
  /** Drawing the evidence does not describe; each leaves the proof unverified. */
  readonly unproved: readonly { readonly id: string; readonly message: string }[]
}

/** SVG stroke fields that survive semantic connector lowering into a visible
 * sketch path. Shape sketching leaves these unspecified and retains the
 * long-standing round-cap/round-join defaults. */
export interface SketchStrokeProjection {
  dashArray?: string
  dashOffset?: string | number
  lineCap?: 'butt' | 'round' | 'square'
  lineJoin?: 'arcs' | 'bevel' | 'miter' | 'miter-clip' | 'round'
  miterLimit?: number
  opacity?: string | number
  pathLength?: number
  paintOrder?: string
  mixBlendMode?: 'normal' | 'multiply'
  nonScaling?: boolean
}

/** One path a sketch draws, as typed values. Its markup (`writeSketchInk`)
 * and the paint evidence certification reads are both written from these, so
 * the two cannot differ. `form` fixes which attributes are written, and in
 * what order:
 * - `stroke`: a sketched outline or shaft, with its projected cap, join, dash
 *   and the other stroke fields of `projection`;
 * - `fill`: a filled region with no stroke (a rough solid fill, a wash);
 * - `line`: a plain stroke with SVG's default cap and join (hachure lines, a
 *   wash's darkened edge);
 * - `glaze`: a filled region with its own stroke (a wash over an exact path);
 * - `ribbon`: a stroke drawn as a filled outline, with the `projection`'s
 *   whole opacity, paint order and blend mode. */
export interface SketchInk {
  readonly form: 'stroke' | 'fill' | 'line' | 'glaze' | 'ribbon'
  readonly d: string
  readonly fill: string
  readonly fillOpacity?: string
  readonly stroke: string
  /** Written stroke width; a plain number. */
  readonly strokeWidth?: string
  readonly strokeOpacity?: string
  readonly projection?: SketchStrokeProjection
}

export interface SketchRender {
  readonly svg: string
  readonly evidence: SketchPaintEvidence
}

export type SketchEvidenceRenderer = (doc: SceneDoc, ctx: StyleBackendContext) => SketchRender

const renderers = new WeakMap<StyleBackend, SketchEvidenceRenderer>()

/** Called once by each built-in sketch backend as it is defined. */
export function registerSketchEvidenceRenderer(backend: StyleBackend, renderer: SketchEvidenceRenderer): void {
  renderers.set(backend, renderer)
}

/** The evidence renderer of a built-in sketch backend; undefined for any
 * other backend, including a host's wrapper around a sketch backend. */
export function sketchEvidenceRendererOf(backend: StyleBackend | undefined): SketchEvidenceRenderer | undefined {
  return backend ? renderers.get(backend) : undefined
}
