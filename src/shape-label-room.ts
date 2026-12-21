// ============================================================================
// Label room: where a shape's own drawing leaves its label
// ============================================================================
//
// Kept apart from shape-outline.ts so the positioned view, which every family
// loads, reads label placement without loading the flowchart shape drawings.

import type { Point, PositionedNode } from './types.ts'

/** How a semantic shape keeps its own ink off its label. Node sizing, the
 * outline and label placement all read this one declaration, so the label
 * region a shape is sized for is the region its decoration leaves free.
 *  - `inset`: decoration occupies bands along the box edges; the label is
 *    centred in what remains, and sizing adds the bands to the padded label.
 *  - `symbol`: a fixed-size symbol too small (or too intricate) to hold text
 *    sits at the box centre; the label sits beside it, across the flow so no
 *    attached edge runs through it, with the mirror-image space reserved on
 *    the other side so the symbol stays on the box centre that routes align to.
 *  - `triangle`: the label rides along the wide edge, and the triangle grows
 *    until its slanted sides clear the label's far corners.
 *  - `scaled`: the outline's sides reach in by a share of the width (a
 *    cloud's lobes); the box widens until the label clears that share. */
export type ShapeLabelRoom =
  | { kind: 'inset'; top: number; right: number; bottom: number; left: number }
  | { kind: 'scaled'; side: number }
  | { kind: 'symbol'; width: number; height: number }
  | { kind: 'triangle'; apex: 'top' | 'bottom' }

export const DIVIDED_BAND = 12
export const PANE_BAND = 10
export const BRACE_DEPTH = 12
export const H_CYL_CAP = 10
/** How far a manual input's top edge rises from left to right. */
export const MANUAL_INPUT_RISE = 12
/** Each sheet behind a stacked shape is offset by this much up and right. */
export const STACK_OFFSET = 8
export const DOCUMENT_STACK_OFFSET = 5
/** How far a document's wavy foot reaches up into its sheet: the wave runs
 * 8 above the foot and its upward bow rises half its 10 control offset more. */
export const DOCUMENT_WAVE = 13
/** A tagged document's flatter wave: 8 above the foot, bowing 4 more. */
const TAGGED_DOCUMENT_WAVE = 12
/** A lined document's rule runs this far below its top edge. */
const DOCUMENT_RULE = 8
/** A paper tape's waves reach 11 in from its top and bottom edges: each runs
 * 6 in and bows half its 10 control offset further. */
const TAPE_WAVE = 11
/** cylinder()'s cap radius, and how far below the top rim a disk's band runs. */
const CYLINDER_CAP = 7
export const DISK_BAND = 6
/** How far a stored-data symbol's sides curve, and a display's point and
 * curved end reach, in from the box. */
export const STORED_DATA_CURVE = 10
export const DISPLAY_POINT = 16
export const DISPLAY_END = 14
/** Space between a symbol and the label beside it. */
export const SYMBOL_LABEL_GAP = 6
/** A triangle's label row sits this far inside its wide edge. */
const TRIANGLE_LABEL_PAD_Y = 10
/** Clearance between a label and a slanted or curved side reaching in. */
const LABEL_CLEARANCE = 8
/** A cloud's side lobes meet this share of its width in from each side. */
export const CLOUD_SIDE = .12
/** The label row's share of the triangle's height. */
const TRIANGLE_LABEL_SHARE = 0.4

const inset = (top: number, right: number, bottom: number, left: number): ShapeLabelRoom => ({ kind: 'inset', top, right, bottom, left })
const symbol = (width: number, height: number): ShapeLabelRoom => ({ kind: 'symbol', width, height })

export const LABEL_ROOM: Readonly<Record<string, ShapeLabelRoom>> = {
  'div-rect': inset(DIVIDED_BAND, 0, 0, 0),
  'win-pane': inset(PANE_BAND, 0, 0, PANE_BAND),
  'brace': inset(0, 0, 0, BRACE_DEPTH),
  'brace-r': inset(0, BRACE_DEPTH, 0, 0),
  // The far cap shows only its outer half; the near cap shows whole.
  'h-cyl': inset(0, H_CYL_CAP * 2, 0, H_CYL_CAP),
  'sl-rect': inset(MANUAL_INPUT_RISE, 0, 0, 0),
  // The label sits on the front sheet.
  'st-rect': inset(STACK_OFFSET, STACK_OFFSET, 0, 0),
  // ...above the front sheet's wavy foot, which dips into the sheet.
  'docs': inset(DOCUMENT_STACK_OFFSET * 2, DOCUMENT_STACK_OFFSET * 2, DOCUMENT_WAVE, 0),
  // A document's label sits above its wavy foot (and below a lined one's
  // rule); a paper tape's between its two waves.
  'doc': inset(0, 0, DOCUMENT_WAVE, 0),
  'lin-doc': inset(DOCUMENT_RULE, 0, DOCUMENT_WAVE, 0),
  'tag-doc': inset(0, 0, TAGGED_DOCUMENT_WAVE, 0),
  'flag': inset(TAPE_WAVE, 0, TAPE_WAVE, 0),
  // Below the top cap and the disk's band, above the bottom cap's front.
  'lin-cyl': inset(CYLINDER_CAP * 2 + DISK_BAND, 0, CYLINDER_CAP, 0),
  // Symbols drawn on a box, not on their stand-in geometry (a cylinder, a
  // hexagon, a rounded box): sized as one.
  'datastore': inset(0, 0, 0, 0),
  'bow-rect': inset(0, STORED_DATA_CURVE, 0, STORED_DATA_CURVE),
  'curv-trap': inset(0, DISPLAY_END, 0, DISPLAY_POINT),
  'notch-pent': inset(0, 0, 0, 0),
  'hourglass': symbol(30, 30),
  'bolt': symbol(24, 36),
  'sm-circ': symbol(14, 14),
  'f-circ': symbol(14, 14),
  'fr-circ': symbol(18, 18),
  'cross-circ': symbol(24, 24),
  'fork': symbol(70, 8),
  'cloud': { kind: 'scaled', side: CLOUD_SIDE },
  'tri': { kind: 'triangle', apex: 'top' },
  'flip-tri': { kind: 'triangle', apex: 'bottom' },
}

export function shapeLabelRoom(node: Pick<PositionedNode, 'semanticShape'>): ShapeLabelRoom | undefined {
  return node.semanticShape === undefined ? undefined : LABEL_ROOM[node.semanticShape]
}

/** An empty label (`label: ""`) measures one blank line; it takes no room. */
const drawnLabel = (label: { width: number; height: number }) => label.width > 0 ? label : { width: 0, height: 0 }

/** The node box a shape with declared label room needs for a measured label,
 * or undefined when the shape keeps the geometry's own sizing. `padding` is
 * the Style's padding around a label inside an enclosing outline. */
export function shapeLabelRoomSize(
  node: Pick<PositionedNode, 'semanticShape'>,
  measured: { width: number; height: number },
  padding: { x: number; y: number },
  direction: string,
): { width: number; height: number } | undefined {
  const room = shapeLabelRoom(node)
  if (!room) return undefined
  const label = drawnLabel(measured)
  switch (room.kind) {
    case 'inset': return {
      width: Math.max((label.width ? label.width + padding.x * 2 : 0) + room.left + room.right, 60),
      height: Math.max(label.height + padding.y * 2 + room.top + room.bottom, 36),
    }
    case 'scaled': return {
      width: Math.max(Math.ceil((label.width + LABEL_CLEARANCE * 2) / (1 - room.side * 2)), 60),
      height: Math.max(label.height + padding.y * 2, 36),
    }
    case 'symbol': {
      if (label.width === 0) return { width: room.width, height: room.height }
      return direction === 'LR' || direction === 'RL'
        ? { width: Math.max(room.width, label.width), height: room.height + 2 * (SYMBOL_LABEL_GAP + label.height) }
        : { width: room.width + 2 * (SYMBOL_LABEL_GAP + label.width), height: Math.max(room.height, label.height) }
    }
    case 'triangle': {
      if (label.width === 0) return { width: 40, height: 30 }
      // Never taller than wide: a short label keeps a recognisable triangle.
      const height = Math.ceil((label.height + TRIANGLE_LABEL_PAD_Y) / TRIANGLE_LABEL_SHARE)
      return { width: Math.max(Math.ceil((label.width + LABEL_CLEARANCE * 2) / (1 - TRIANGLE_LABEL_SHARE)), height), height }
    }
  }
}

/** Which side of a symbol its label sits on. Sizing reserves the room below a
 * symbol in a horizontal flow and beside it in a vertical one; the positioned
 * box says which was reserved, so placement needs no flow direction. */
function symbolLabelSide(node: Pick<PositionedNode, 'height'>, room: { height: number }, label: { width: number; height: number }): 'below' | 'right' | 'none' {
  if (label.width === 0) return 'none'
  return node.height + 1e-6 >= room.height + 2 * (SYMBOL_LABEL_GAP + label.height) ? 'below' : 'right'
}

/** Centre of a node's label: the middle of the region its shape leaves free. */
export function rectangleLabelCenter(x: number, y: number, width: number, height: number): Point {
  return { x: x + width / 2, y: y + height / 2 }
}
export function shapeLabelCenter(
  node: Pick<PositionedNode, 'semanticShape' | 'x' | 'y' | 'width' | 'height'>,
  measured: { width: number; height: number },
): Point {
  const { x, y, width: w, height: h } = node
  const room = shapeLabelRoom(node)
  const centre = rectangleLabelCenter(x, y, w, h)
  if (!room) return centre
  const label = drawnLabel(measured)
  switch (room.kind) {
    case 'inset': return { x: x + room.left + (w - room.left - room.right) / 2, y: y + room.top + (h - room.top - room.bottom) / 2 }
    case 'scaled': return centre
    case 'symbol': {
      const side = symbolLabelSide(node, room, label)
      if (side === 'below') return { x: centre.x, y: centre.y + room.height / 2 + SYMBOL_LABEL_GAP + label.height / 2 }
      if (side === 'right') return { x: centre.x + room.width / 2 + SYMBOL_LABEL_GAP + label.width / 2, y: centre.y }
      return centre
    }
    case 'triangle': return {
      x: centre.x,
      y: room.apex === 'top' ? y + h - TRIANGLE_LABEL_PAD_Y - label.height / 2 : y + TRIANGLE_LABEL_PAD_Y + label.height / 2,
    }
  }
}

/** Whether a node's label sits beside its symbol, on whatever lies beneath. */
export function labelOutsideShape(node: Pick<PositionedNode, 'semanticShape'>): boolean {
  return shapeLabelRoom(node)?.kind === 'symbol'
}
