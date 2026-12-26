// Plan tables: the routing decisions of one drawing, held as small integers
// and rule names before any route coordinate is written. The round-trip
// experiment (decision 75, investigation 1 §9 step 1) builds them from a
// finished drawing and regenerates the drawing from them and the boxes alone.
// Nothing here is on the render path.
import type { ShapeRoutingInput } from '../../../shape-outline.ts'
import type { PortSide } from '../../../types.ts'

export type Axis = 0 | 1
export type Box = readonly [x: number, y: number, width: number, height: number]
export interface PlanOwner { readonly kind: 'node' | 'group'; readonly index: number }

/** What a planner may read: sizes and boxes, never a route coordinate. */
export interface PlanFrame {
  readonly direction: 'TD' | 'TB' | 'BT' | 'LR' | 'RL'
  readonly padding: number
  readonly nodes: readonly { readonly id: string; readonly box: Box; readonly shape: ShapeRoutingInput }[]
  readonly groups: readonly { readonly id: string; readonly box: Box; readonly header: number }[]
  readonly edges: readonly { readonly source: PlanOwner; readonly target: PlanOwner; readonly label?: readonly [width: number, height: number]; readonly marked: readonly [start: boolean, end: boolean] }[]
}
export interface PlanPoint { readonly x: number; readonly y: number }
/** The drawing the tables are read from, and the one they regenerate. */
export interface PlanGeometry {
  readonly routes: readonly (readonly PlanPoint[])[]
  readonly anchors: readonly (PlanPoint | undefined)[]
}
export interface PlanInput extends PlanFrame, PlanGeometry {
  /** The router's recorded slot assignment of each end, where it kept one:
   * a decision, not a coordinate. */
  readonly assignments?: readonly (readonly [PlanAssignment | undefined, PlanAssignment | undefined])[]
}
export interface PlanAssignment { readonly side: PortSide; readonly slot: number; readonly slots: number }

/** Where a coordinate's value comes from. Every rule reads boxes, table
 * integers and earlier coordinates; only `residual` holds a number. */
export type CoordRule =
  /** A box face of the end's owner. */
  | { readonly kind: 'face'; readonly owner: PlanOwner; readonly side: PortSide }
  /** The owner's routing outline, crossed along the end's lane. */
  | { readonly kind: 'outline'; readonly owner: number; readonly side: PortSide; readonly along: number; readonly front: 'box' | 'arrow' | 'bare' }
  /** The centre of the owner's face. */
  | { readonly kind: 'center'; readonly owner: PlanOwner }
  /** Slot `slot` of `slots` spread evenly over the face (Face table). */
  | { readonly kind: 'divide'; readonly owner: PlanOwner; readonly slot: number; readonly slots: number; readonly snap: 0 | 128 | 64 }
  /** The middle of the overlap of two owners' faces: a straight lane's seat. */
  | { readonly kind: 'overlap'; readonly a: PlanOwner; readonly b: PlanOwner }
  /** Slot `slot` of `slots` at a fixed pitch about the face centre. */
  | { readonly kind: 'pitch'; readonly owner: PlanOwner; readonly slot: number; readonly slots: number; readonly pitch: number }
  /** Half-way between two coordinates of the same axis. */
  | { readonly kind: 'mid'; readonly a: number; readonly b: number }
  /** A fixed clearance from one wall of the coordinate's channel: the nearest
   * box face or title band it meets on that side. */
  | { readonly kind: 'wall'; readonly wall: PlanWall; readonly offset: number; readonly caption?: { readonly edge: number; readonly sign: 1 | -1 } }
  /** The middle of a channel: half-way between its two walls (a gap's middle). */
  | { readonly kind: 'between'; readonly lo: PlanWall; readonly hi: PlanWall }
  /** The drawing origin (layout padding), for routes that bound the canvas. */
  | { readonly kind: 'origin' }
  /** The next track or lane after a neighbouring piece in the same channel,
   * one pitch away (stacked tracks, BK's dummy lanes). */
  | { readonly kind: 'next'; readonly coord: number; readonly offset: number }
  /** The same track or lane as another piece (bundle trunk, aligned lane). */
  | { readonly kind: 'same'; readonly coord: number }
  /** A value no rule derives: the finding. */
  | { readonly kind: 'residual'; readonly value: number }

/** A face of a node or group box on one axis: its start, end, or (groups)
 * the bottom of its title band. */
export interface PlanWall { readonly owner: PlanOwner; readonly face: 'start' | 'end' | 'title' }

export type CoordRole = 'end-face' | 'end-lane' | 'track' | 'lane' | 'split'
export interface PlanCoord {
  readonly edge: number
  readonly axis: Axis
  readonly role: CoordRole
  /** First and last vertex this coordinate is shared by, within its edge. */
  readonly from: number
  readonly to: number
  rule: CoordRule
}
/** Each route vertex as two coordinate ids. */
export type PlanRoute = readonly (readonly [x: number, y: number])[]

/** End[e, s]: which owner, which face, which slot on that face. */
export interface PlanEnd {
  readonly edge: number
  readonly at: 0 | 1
  readonly owner: PlanOwner
  readonly side: PortSide
  /** Ordinal among the face's distinct attachment lanes, and their count. */
  readonly slot: number
  readonly slots: number
  /** The router's own slot record for this end, when it differs. */
  readonly assigned?: PlanAssignment
  readonly marked: boolean
}

/** Seat[e]: a caption's run and its position on it. */
export type SeatAlong =
  | { readonly kind: 'mid' }
  | { readonly kind: 'wall'; readonly wall: PlanWall; readonly offset: number; readonly half: -1 | 0 | 1 }
  | { readonly kind: 'between'; readonly lo: PlanWall; readonly hi: PlanWall }
  | { readonly kind: 'coord'; readonly coord: number }
  | { readonly kind: 'residual'; readonly value: number }
export type SeatAcross = { readonly kind: 'on' ; readonly offset: number } | { readonly kind: 'residual'; readonly value: number }
export interface PlanSeat { readonly edge: number; readonly run: number; readonly along: SeatAlong; readonly across: SeatAcross }

/** Track[g]: one gap's ordered tracks and the pieces on each. A view of the
 * coordinates, kept to report how many tracks a gap holds. */
export interface PlanTrack { readonly axis: Axis; readonly coord: number; readonly pieces: readonly { readonly edge: number; readonly interval: readonly [number, number] }[] }

export interface PlanTables {
  readonly ends: readonly PlanEnd[]
  readonly coords: readonly PlanCoord[]
  /** Coordinate ids in the order they resolve. */
  readonly order: readonly number[]
  readonly routes: readonly PlanRoute[]
  readonly seats: readonly (PlanSeat | undefined)[]
  readonly tracks: readonly PlanTrack[]
}
