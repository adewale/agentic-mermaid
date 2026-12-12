// ============================================================================
// Corner character lookup table for shape rendering
// ============================================================================
//
// All shapes are rendered as rectangles with distinctive corner characters
// to indicate shape type. This eliminates diagonal characters while keeping
// shapes visually distinguishable.

import type { AsciiNodeShape } from '../types.ts'

/**
 * Corner characters for a shape in both Unicode and ASCII modes.
 */
export interface CornerChars {
  /** Top-left corner */
  tl: string
  /** Top-right corner */
  tr: string
  /** Bottom-left corner */
  bl: string
  /** Bottom-right corner */
  br: string
}

/**
 * Shape corner configuration with both Unicode and ASCII variants.
 */
export interface ShapeCorners {
  unicode: CornerChars
  ascii: CornerChars
}

/**
 * Corner character lookup table for all shape types.
 *
 * Design principles:
 * - All shapes use orthogonal box structure (no diagonals)
 * - Corner characters indicate shape semantics
 * - ASCII fallbacks use available punctuation
 */
export const SHAPE_CORNERS: Record<AsciiNodeShape, ShapeCorners> = {
  // Standard rectangular shapes
  rectangle: {
    unicode: { tl: '┌', tr: '┐', bl: '└', br: '┘' },
    ascii: { tl: '+', tr: '+', bl: '+', br: '+' },
  },
  service: {
    unicode: { tl: '┌', tr: '┐', bl: '└', br: '┘' },
    ascii: { tl: '+', tr: '+', bl: '+', br: '+' },
  },
  rounded: {
    unicode: { tl: '╭', tr: '╮', bl: '╰', br: '╯' },
    ascii: { tl: '.', tr: '.', bl: "'", br: "'" },
  },

  // Circular shapes - use circle markers at corners
  circle: {
    unicode: { tl: '◯', tr: '◯', bl: '◯', br: '◯' },
    ascii: { tl: 'o', tr: 'o', bl: 'o', br: 'o' },
  },
  // Ellipse is authored apart from circle `((text))`, so its cue differs.
  ellipse: {
    unicode: { tl: '⬭', tr: '⬭', bl: '⬭', br: '⬭' },
    ascii: { tl: 'O', tr: 'O', bl: 'O', br: 'O' },
  },
  doublecircle: {
    unicode: { tl: '◎', tr: '◎', bl: '◎', br: '◎' },
    ascii: { tl: '@', tr: '@', bl: '@', br: '@' },
  },

  // Diamond - decision nodes
  diamond: {
    unicode: { tl: '◇', tr: '◇', bl: '◇', br: '◇' },
    ascii: { tl: '<', tr: '>', bl: '<', br: '>' },
  },

  // Hexagon - process nodes (crop corners — monospace-safe, distinct from rectangle)
  hexagon: {
    unicode: { tl: '⌜', tr: '⌝', bl: '⌞', br: '⌟' },
    ascii: { tl: '*', tr: '*', bl: '*', br: '*' },
  },

  // Stadium/pill shape
  stadium: {
    unicode: { tl: '(', tr: ')', bl: '(', br: ')' },
    ascii: { tl: '(', tr: ')', bl: '(', br: ')' },
  },

  // Subroutine - double vertical bars
  subroutine: {
    unicode: { tl: '╟', tr: '╢', bl: '╟', br: '╢' },
    ascii: { tl: '|', tr: '|', bl: '|', br: '|' },
  },

  // Cylinder/database: rounded ends like `rounded`, told apart by the rims
  // (cylinderRimRows) every terminal cylinder paints inside them.
  cylinder: {
    unicode: { tl: '╭', tr: '╮', bl: '╰', br: '╯' },
    ascii: { tl: '.', tr: '.', bl: "'", br: "'" },
  },

  // Asymmetric/flag - pointer on left side
  asymmetric: {
    unicode: { tl: '▷', tr: '┐', bl: '▷', br: '┘' },
    ascii: { tl: '>', tr: '+', bl: '>', br: '+' },
  },

  // Trapezoid - wider at bottom (top corners slope inward)
  trapezoid: {
    unicode: { tl: '/', tr: '\\', bl: '└', br: '┘' },
    ascii: { tl: '/', tr: '\\', bl: '+', br: '+' },
  },

  // Trapezoid-alt - wider at top (bottom corners slope inward)
  'trapezoid-alt': {
    unicode: { tl: '┌', tr: '┐', bl: '\\', br: '/' },
    ascii: { tl: '+', tr: '+', bl: '\\', br: '/' },
  },

  // Parallelogram leaning right - all four corners sit on '/' slants
  'lean-r': {
    unicode: { tl: '/', tr: '/', bl: '/', br: '/' },
    ascii: { tl: '/', tr: '/', bl: '/', br: '/' },
  },

  // Parallelogram leaning left - all four corners sit on '\' slants
  'lean-l': {
    unicode: { tl: '\\', tr: '\\', bl: '\\', br: '\\' },
    ascii: { tl: '\\', tr: '\\', bl: '\\', br: '\\' },
  },

  // State diagram pseudostates (special handling, not corner-based)
  'state-start': {
    unicode: { tl: '●', tr: '●', bl: '●', br: '●' },
    ascii: { tl: '*', tr: '*', bl: '*', br: '*' },
  },
  'state-end': {
    unicode: { tl: '◉', tr: '◉', bl: '◉', br: '◉' },
    ascii: { tl: '@', tr: '@', bl: '@', br: '@' },
  },

  // Batch 4 state pseudostates: bars are solid boxes; choice shares the
  // diamond corners; history shares the circle markers.
  'state-fork': {
    unicode: { tl: '█', tr: '█', bl: '█', br: '█' },
    ascii: { tl: '#', tr: '#', bl: '#', br: '#' },
  },
  'state-join': {
    unicode: { tl: '█', tr: '█', bl: '█', br: '█' },
    ascii: { tl: '#', tr: '#', bl: '#', br: '#' },
  },
  'state-choice': {
    unicode: { tl: '◇', tr: '◇', bl: '◇', br: '◇' },
    ascii: { tl: '<', tr: '>', bl: '<', br: '>' },
  },
  'state-history': {
    unicode: { tl: '◯', tr: '◯', bl: '◯', br: '◯' },
    ascii: { tl: 'o', tr: 'o', bl: 'o', br: 'o' },
  },
  'state-note': {
    unicode: { tl: '┌', tr: '┐', bl: '└', br: '┘' },
    ascii: { tl: '+', tr: '+', bl: '+', br: '+' },
  },
}

/**
 * Get corner characters for a shape type.
 */
export function getCorners(shape: AsciiNodeShape, useAscii: boolean): CornerChars {
  const corners = SHAPE_CORNERS[shape] ?? SHAPE_CORNERS.rectangle
  return useAscii ? corners.ascii : corners.unicode
}

/** An interior band painted along one side of a box, inside its border:
 * `rim` is a database rim (cylinderRimRows), `rule` a divider line and
 * `wave` a document's wavy edge. */
export type TerminalBand = 'rim' | 'rule' | 'wave'

/**
 * Everything draw.ts paints for one terminal node shape: its corner glyphs,
 * the box sides it draws, whether the corners are box strokes or glyph
 * marks, a doubled right side (a sheet stacked behind) and interior bands.
 * The label is centred inside the bands; node metrics (shapes/index.ts) and
 * side-face contacts (graph-capacity.ts) reserve the same bands.
 *
 * Strokes stay the same top to bottom (rims come in pairs); every part that
 * differs top to bottom is a glyph mark, which TerminalDocument.flip carries
 * with its node, so a BT node reads as its TD self.
 */
export interface TerminalShapeCue {
  readonly corners: ShapeCorners
  /** Box sides drawn, a subset of `lrtb`; all four when absent. */
  readonly sides?: string
  /** Corners drawn as box strokes, square (`┌`, `+`) or rounded (`╭`, in
   * unicode only); glyph marks from `corners` when absent. */
  readonly strokedCorners?: 'square' | 'rounded'
  /** A sheet behind the box, shown as a doubled right side. */
  readonly stacked?: true
  readonly bands?: Readonly<{ top?: TerminalBand; bottom?: TerminalBand; left?: TerminalBand }>
}

/** Corners from two four-glyph strings, each in tl, tr, bl, br order. */
function cornerSet(unicode: string, ascii: string): ShapeCorners {
  const [tl, tr, bl, br] = [...unicode] as [string, string, string, string]
  const [atl, atr, abl, abr] = [...ascii] as [string, string, string, string]
  return { unicode: { tl, tr, bl, br }, ascii: { tl: atl, tr: atr, bl: abl, br: abr } }
}
const STACKED = cornerSet('┌╖└╜', '+#+#')

/**
 * Terminal cues of the Mermaid v11 shapes whose SVG symbol differs from the
 * bracket geometry they stand on, keyed by canonical name
 * (src/flowchart-shapes.ts) as shape-outline.ts is. A name absent here draws
 * as its geometry: the storage symbols (`h-cyl`, `lin-cyl`, `bow-rect`,
 * `datastore`) as the database, `sm-circ` as the start circle and `fr-circ`
 * as the stop circle, which mean the same. Shapes that share a meaning share
 * a cue: a wavy foot marks every document, a doubled right side every stack.
 */
export const SEMANTIC_SHAPE_CUES: Readonly<Record<string, TerminalShapeCue>> = {
  'doc': { corners: SHAPE_CORNERS.rectangle, strokedCorners: 'square', bands: { bottom: 'wave' } },
  'lin-doc': { corners: SHAPE_CORNERS.rectangle, strokedCorners: 'square', bands: { top: 'rule', bottom: 'wave' } },
  'tag-doc': { corners: cornerSet('◤┐└┘', '/+++'), bands: { bottom: 'wave' } },
  'docs': { corners: STACKED, stacked: true, bands: { bottom: 'wave' } },
  'st-rect': { corners: STACKED, stacked: true },
  'flag': { corners: SHAPE_CORNERS.rectangle, strokedCorners: 'square', bands: { top: 'wave', bottom: 'wave' } },
  'div-rect': { corners: SHAPE_CORNERS.rectangle, strokedCorners: 'square', bands: { top: 'rule' } },
  'win-pane': { corners: SHAPE_CORNERS.rectangle, strokedCorners: 'square', bands: { top: 'rule', left: 'rule' } },
  'lin-rect': { corners: SHAPE_CORNERS.rectangle, strokedCorners: 'square', bands: { left: 'rule' } },
  'tag-rect': { corners: cornerSet('┌┐└◢', '+++/') },
  'notch-rect': { corners: cornerSet('◸┐└┘', '/+++') },
  'notch-pent': { corners: cornerSet('◸◹└┘', '/\\||') },
  'sl-rect': { corners: cornerSet('_╱└┘', '_/++') },
  'tri': { corners: cornerSet('/\\/\\', '/\\/\\') },
  'flip-tri': { corners: cornerSet('\\/\\/', '\\/\\/') },
  'hourglass': { corners: cornerSet('\\//\\', '\\//\\') },
  'delay': { corners: cornerSet('┌╮└╯', "+.+'") },
  'curv-trap': { corners: cornerSet('/╮\\╯', "/.\\'") },
  'cloud': { corners: cornerSet('◜◝◟◞', '~~~~') },
  'bang': { corners: cornerSet('✱✱✱✱', '!!!!') },
  'bolt': { corners: cornerSet('↯↯↯↯', 'ZZZZ') },
  'fork': { corners: SHAPE_CORNERS['state-fork'] },
  'f-circ': { corners: cornerSet('●●●●', '&&&&') },
  'cross-circ': { corners: cornerSet('⊗⊗⊗⊗', 'XXXX') },
  'brace': { corners: cornerSet('⎧┐⎩┘', '/+\\+'), sides: 'l' },
  'brace-r': { corners: cornerSet('┌⎫└⎭', '+\\+/'), sides: 'r' },
  'braces': { corners: cornerSet('⎧⎫⎩⎭', '/\\\\/'), sides: 'lr' },
  'text': { corners: SHAPE_CORNERS.rectangle, sides: '' },
}

/** The cue draw.ts paints for a node: its v11 shape's own cue, else its
 * geometry's corners, with the database's rims and the stroked corners of
 * the rectangle and the rounded box. */
export function terminalShapeCue(shape: AsciiNodeShape, semanticShape?: string): TerminalShapeCue {
  const semantic = semanticShape === undefined ? undefined : SEMANTIC_SHAPE_CUES[semanticShape]
  if (semantic) return semantic
  let cue = GEOMETRY_CUES.get(shape)
  if (!cue) {
    cue = {
      corners: SHAPE_CORNERS[shape] ?? SHAPE_CORNERS.rectangle,
      ...(shape === 'rectangle' || shape === 'service' ? { strokedCorners: 'square' as const }
        : shape === 'rounded' || shape === 'cylinder' ? { strokedCorners: 'rounded' as const } : {}),
      ...(shape === 'cylinder' ? { bands: { top: 'rim' as const, bottom: 'rim' as const } } : {}),
    }
    GEOMETRY_CUES.set(shape, cue)
  }
  return cue
}
const GEOMETRY_CUES = new Map<AsciiNodeShape, TerminalShapeCue>()

/** Interior rows (top, bottom) or columns (left) a cue's bands take inside
 * its border. */
export function terminalBandInsets(cue: TerminalShapeCue): Readonly<{ top: number; bottom: number; left: number }> {
  return { top: cue.bands?.top ? 1 : 0, bottom: cue.bands?.bottom ? 1 : 0, left: cue.bands?.left ? 1 : 0 }
}

/** Rows a graph node keeps at each end of its box for its cue's bands, and
 * the column for a left band. A band at one end (a document's foot, a
 * divided process's rule) keeps a row at the other end too, so the label sits
 * on the box's centre row, where a plain neighbour's side contact meets it,
 * and no centre-row side contact can meet a band. */
export function terminalNodeBandInsets(cue: TerminalShapeCue): Readonly<{ top: number; bottom: number; left: number }> {
  const bands = terminalBandInsets(cue), end = Math.max(bands.top, bands.bottom)
  return { top: end, bottom: end, left: bands.left }
}

/**
 * Rows of a terminal cylinder's two rims for a box whose borders are the rows
 * `top` and `bottom`: directly inside each border, spanning the interior
 * columns. Every terminal database (flowchart nodes in draw.ts as their cue's
 * `rim` bands, block cells and C4 databases through paintTerminalCylinder)
 * paints these with the cylinder corners, so one vocabulary marks a database
 * and keeps it distinct from `rounded`.
 */
export function cylinderRimRows(top: number, bottom: number): readonly [number, number] {
  return [top + 1, bottom - 1]
}
