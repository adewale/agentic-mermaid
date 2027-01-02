// ============================================================================
// ASCII renderer — type definitions
//
// Ported from AlexanderGrooff/mermaid-ascii (Go).
// These types model the grid-based coordinate system, 2D text canvas,
// and graph structures used by the ASCII/Unicode renderer.
// ============================================================================

import type { GraphEdgeInkStyle } from '../shared/edge-ink.ts'
import type { NodeShape, EdgeMarker, RouteClass } from '../types.ts'
import type { TerminalBounds, TerminalDocument } from './terminal-document.ts'
import type { OccupancyMap } from './occupancy.ts'

// Re-export shared graph types for convenience
export type { NodeShape, EdgeMarker }

/**
 * Shape type for ASCII rendering — maps parser shapes to ASCII renderers.
 * Most shapes from the parser are supported, with fallback to 'rectangle'.
 */
export type AsciiNodeShape = NodeShape

/** Logical grid coordinate — nodes occupy 3x3 blocks on this grid. */
export interface GridCoord {
  x: number
  y: number
}

/** Character-level coordinate on the 2D text canvas. */
export interface DrawingCoord {
  x: number
  y: number
}

/**
 * Direction constants model positions on a node's 3x3 grid block.
 * Each node occupies grid cells [x..x+2, y..y+2].
 * Directions are offsets into that block, used for edge attachment points.
 *
 *   (0,0) UL   (1,0) Up   (2,0) UR
 *   (0,1) Left (1,1) Mid  (2,1) Right
 *   (0,2) LL   (1,2) Down (2,2) LR
 */
export interface Direction {
  readonly x: number
  readonly y: number
}

export const Up: Direction         = { x: 1, y: 0 }
export const Down: Direction       = { x: 1, y: 2 }
export const Left: Direction       = { x: 0, y: 1 }
export const Right: Direction      = { x: 2, y: 1 }
export const UpperRight: Direction = { x: 2, y: 0 }
export const UpperLeft: Direction  = { x: 0, y: 0 }
export const LowerRight: Direction = { x: 2, y: 2 }
export const LowerLeft: Direction  = { x: 0, y: 2 }
export const Middle: Direction     = { x: 1, y: 1 }

/** All named directions for iteration. */
export const ALL_DIRECTIONS: readonly Direction[] = [
  Up, Down, Left, Right, UpperRight, UpperLeft, LowerRight, LowerLeft, Middle,
]

/** Sparse terminal drawing in display-cell coordinates. */
export type Canvas = TerminalDocument

/** A node in the ASCII graph, positioned on the grid. */
export interface AsciiNode {
  /** Unique identity key — the original node ID from the parser (e.g. "A", "B"). */
  name: string
  /** Human-readable label for rendering inside the box (e.g. "Web Server"). */
  displayLabel: string
  /** Node shape from the parser (e.g. "rectangle", "diamond", "circle"). */
  shape: AsciiNodeShape
  /** Canonical v11 shape name from the typed model (MermaidNode.semanticShape),
   * which selects the node's terminal cue (shapes/corners.ts). */
  semanticShape?: string
  borders?: string
  index: number
  gridCoord: GridCoord | null
  drawingCoord: DrawingCoord | null
  drawing: Canvas | null
  drawn: boolean
  /** Private allocation envelope for an empty container; never painted as a node. */
  containerAnchor?: true
  /** The room this node holds for annotations beside another node or a
   * container (placeSeats); it takes no edges and paints only those. */
  seat?: {
    annotations: AsciiSeat
    across: 'x' | 'y'
    /** Cells the room takes, along the flow, from the gap tracks before and
     * after its own (in the grid as placed, before an RL mirror; spillSeats). */
    spill?: { before: number; after: number }
  }
  styleClassName: string
  styleClass: AsciiStyleClass
}

/**
 * Annotations (State notes) on one side of a node or container, across the
 * flow it is laid out in: beside it in a top-down flow, below (`right`) or
 * above (`left`) it in a left-right flow. Placement gives them a grid spot
 * next to their target, and the cells between the two, before any edge is
 * routed (placeSeats), so no edge, label, card or frame takes their room.
 * `paint` draws them into their boxes (one per item, in drawing cells)
 * beside `target`, its card or frame, before any edge is drawn; `ports` are
 * the target's cells where edges with allocated ports (a self-loop on the
 * seat's face) will start or end.
 */
export interface AsciiSeat {
  of: AsciiNode | AsciiSubgraph
  side: 'left' | 'right'
  items: ReadonlyArray<{ readonly width: number; readonly height: number }>
  paint(document: Canvas, boxes: readonly TerminalBounds[], target: TerminalBounds, ports: readonly DrawingCoord[]): void
}

/** Style class for colored node text (ported from Go's classDef). */
export interface AsciiStyleClass {
  name: string
  styles: Record<string, string>
}

/** Edge line style for ASCII rendering. */
export type AsciiEdgeStyle = 'solid' | 'dotted' | 'thick' | 'invisible'

/** An edge in the ASCII graph, with a routed path. */
export interface AsciiEdge {
  /** Authored edge id, or a stable source-index identity for parallel links. */
  id?: string
  sourceIndex?: number
  inlineStyle?: Record<string, string>
  from: AsciiNode
  to: AsciiNode
  /**
   * Source container when the Mermaid edge targets a subgraph id.
   * Consumed by the converter/grid (grid.ts attachment-point selection) and by
   * draw.ts's getSubgraphAttachmentPoint to choose WHERE on the container the
   * edge anchors. NOT the same as attachFromSubgraph (see below), which only
   * drives border clipping.
   */
  fromSubgraph?: AsciiSubgraph
  /**
   * Target container when the Mermaid edge targets a subgraph id.
   * Mirror of fromSubgraph for the edge target. Consumed by grid.ts and
   * draw.ts's getSubgraphAttachmentPoint for attachment-point selection.
   */
  toSubgraph?: AsciiSubgraph
  text: string
  path: GridCoord[]
  labelLine: GridCoord[]
  startDir: Direction
  endDir: Direction
  /** Shared semantic route intent from classifyRoutes(); consumed by grid placement/routing parity. */
  routeClass: RouteClass
  /** Line style: solid (default), dotted (-.->) or thick (==>) */
  style: AsciiEdgeStyle
  /** The route draws its markers but no line: its stroke has zero width and
   * its markers a fixed size (graphEdgeInk). A stroke that paints nothing at
   * all makes the edge `invisible`. */
  markersOnly?: true
  /** Whether to render a marker at the start (source end) of the edge */
  hasArrowStart: boolean
  /** Whether to render a marker at the end (target end) of the edge */
  hasArrowEnd: boolean
  /** Marker shape at start when hasArrowStart=true. Defaults to 'arrow' if undefined. */
  startMarker?: EdgeMarker
  /** Marker shape at end when hasArrowEnd=true. Defaults to 'arrow' if undefined. */
  endMarker?: EdgeMarker
  /** Incompatible heads sharing a face need distinct cell slots. */
  startPort?: { index: number; count: number }
  endPort?: { index: number; count: number }
  /** Bundle this edge belongs to (if any). Set during bundling analysis. */
  bundle?: EdgeBundle
  /** A shared sibling trunk explicitly allocated by the graph router. */
  sharedTrunk?: string
  /**
   * For bundled edges: path from source/target to the junction point.
   * The full visual path is: pathToJunction + bundle.sharedPath (for fan-in)
   * or bundle.sharedPath + pathToJunction (for fan-out).
   */
  pathToJunction?: GridCoord[]
  /**
   * BUILD-14: when an edge endpoint is a subgraph id (rather than a real node),
   * the edge attaches to the subgraph container, not a phantom node. For
   * layout/routing we anchor the edge on a representative member of the
   * container, but the visible terminus is clipped to the container's border.
   * - attachFromSubgraph: the SOURCE of the edge is a subgraph container.
   * - attachToSubgraph: the TARGET of the edge is a subgraph container.
   *
   * Consumed ONLY by draw.ts's drawContainerEdge, which clips the routed
   * polyline at the container border (clipPolylineAtBorder). Distinct from
   * fromSubgraph/toSubgraph above: those pick the attachment point; these pick
   * where to clip. Both pairs can be set, and they are not interchangeable.
   */
  attachFromSubgraph?: AsciiSubgraph
  attachToSubgraph?: AsciiSubgraph
  /**
   * Physical face slots reserved from complete incident demand before paint.
   * `bendEscape` is the face's approach where the escape runs past it (a
   * self-loop on a left face leads out to its label): the bend lanes the
   * route needs beyond its lead are the approach's, not the longer run's.
   * `loop` marks one of a node's self-loops nested on one face: its far run
   * lies `reach` cells out, and a `lead` label sits on the loop's outward
   * run (otherwise beside its far run, inside the loop).
   */
  cellAllocation?: { startOffset: number; endOffset: number; startEscape?: number; endEscape?: number; bendEscape?: number; loop?: { reach: number; lead: boolean } }
  /** Final cell route and label origin, consumed unchanged by drawing. */
  cellRoute?: { points: DrawingCoord[]; label?: DrawingCoord }
}

/** A subgraph container with bounding box for rendering. */
export interface AsciiSubgraph {
  /** Mermaid subgraph id (distinct from the display label); used for container-edge references. */
  id: string
  name: string
  nodes: AsciiNode[]
  parent: AsciiSubgraph | null
  children: AsciiSubgraph[]
  minX: number
  minY: number
  maxX: number
  maxY: number
  /** Content-to-frame capacity reserved for incident descendant approaches. */
  insets?: Partial<Record<'left' | 'right' | 'top' | 'bottom', number>>
  /** The axis the subgraph's members are laid out along (LR or TD): its
   * resolved direction (resolvedSubgraphDirections), RL and BT on their axis. */
  direction?: 'LR' | 'TD'
  /** The axes along which the subgraph's direction is reversed (RL, BT)
   * and its parent's is not, or the reverse: placement lays every subgraph
   * forward and then reflects its cells along these axes. */
  reflect?: { readonly x: boolean; readonly y: boolean }
  /** Members are lined up along `direction` in source order
   * (subgraphsLiningUpMembers). */
  linesUp?: true
  /** Its child subgraphs and members, none of which a link touches, are
   * lined up along `direction` in source order (subgraphsLiningUpChildren),
   * each child subgraph one unit. */
  linesUpChildren?: true
  /** State-only synthetic parallel region; drawn as a dashed separator, not a frame. */
  concurrencyRegion?: true
}

/** Configuration for ASCII rendering. */
export interface AsciiConfig {
  /** Sanitized frontmatter title; family-grammar inline titles take precedence. */
  title?: string
  /** Resolved display-cell wrapping budget; never applied to Mermaid source. */
  maxWidth?: number
  targetWidth?: number
  /** true = ASCII chars (+,-,|), false = Unicode box-drawing (┌,─,│). Default: false */
  useAscii: boolean
  /** Horizontal spacing between nodes. Default: 5 */
  paddingX: number
  /** Vertical spacing between nodes. Default: 5 */
  paddingY: number
  /** Padding inside node boxes. Default: 1 */
  boxBorderPadding: number
  /** Logical layout axis. Reverse directions are mirrored after routing. */
  graphDirection: 'LR' | 'TD'
  /** Mirror the completed logical grid on its main axis (RL over LR). */
  reverseDirection?: boolean
  /** The finished TD canvas is flipped top to bottom (BT). Each node's own
   * drawing is kept upright by the flip, so layout reads a node's top and
   * bottom (its authored borders, its bands) at the opposite logical face.
   * Set from the graph's direction unless a caller lays BT out natively. */
  flippedVertically?: boolean
  /** What a link's stroke falls back to in the SVG (the Style's edge colour
   * and width) and how the SVG resolves theme paints (the line and arrow
   * colours), so a link the SVG leaves unpainted is drawn as a hidden link
   * here too. */
  edgeStroke?: GraphEdgeInkStyle
  /** The unstyled arrowhead paint of a family that draws its heads in the
   * line colour until an arrow colour is set (lineArrowheadPaint). */
  lineArrowheadPaint?: string
}

/** Full ASCII graph state used during layout and rendering. */
export interface AsciiGraph {
  /** Semantic namespace of compound parents, shared by allocation and painting. */
  containerKind?: 'subgraph' | 'cluster'
  nodes: AsciiNode[]
  edges: AsciiEdge[]
  canvas: Canvas
  /** Grid occupancy map — maps "x,y" keys to node references. */
  grid: OccupancyMap<AsciiNode>
  columnWidth: Map<number, number>
  rowHeight: Map<number, number>
  subgraphs: AsciiSubgraph[]
  config: AsciiConfig
  /** Offset applied to all drawing coords to accommodate subgraph borders. */
  offsetX: number
  offsetY: number
  /** Edge bundles for parallel link visualization. Set during bundling analysis. */
  bundles: EdgeBundle[]
  /** Grid coordinates where sibling-edge trunk branches need explicit T-junctions. */
  trunkJunctions: Array<GridCoord & { trunk: string }>
  /** Grow the private affected-unit closure and reproject before publication. */
  reserveRouteUnits?: (edges: ReadonlySet<AsciiEdge>) => boolean
  /** Flat placement was replaced by an atomic compound-tree embedding. */
  compoundRepacked?: true
  /** Room to place for annotations once the nodes are placed (placeSeats). */
  seats?: AsciiSeat[]
}

// ============================================================================
// Coordinate helpers
// ============================================================================

export function gridCoordEquals(a: GridCoord, b: GridCoord): boolean {
  return a.x === b.x && a.y === b.y
}

export function drawingCoordEquals(a: DrawingCoord, b: DrawingCoord): boolean {
  return a.x === b.x && a.y === b.y
}

/** Apply a direction offset to a grid coordinate (move into the 3x3 block). */
export function gridCoordDirection(c: GridCoord, dir: Direction): GridCoord {
  return { x: c.x + dir.x, y: c.y + dir.y }
}

/** Key for storing GridCoord in a Map. */
export function gridKey(c: GridCoord): string {
  return `${c.x},${c.y}`
}

/** Default empty style class. */
export const EMPTY_STYLE: AsciiStyleClass = { name: '', styles: {} }

// ============================================================================
// Character role types for colored output
// ============================================================================

/**
 * Role of a character in the ASCII diagram, used for theming.
 * Each role maps to a different color when colors are enabled.
 */
export type CharRole =
  | 'text'      // Node labels, edge labels
  | 'border'    // Node box borders, subgraph borders
  | 'line'      // Edge lines (paths between nodes)
  | 'arrow'     // Arrowheads (▲▼◄► or ^v<>)
  | 'corner'    // Corner characters at path bends
  | 'junction'  // Junction characters (┬┴├┤ where edges meet boxes)

/**
 * Theme colors for ASCII output — hex color strings.
 * Derived from the SVG theme system for visual consistency.
 */
export interface AsciiTheme {
  /** Text color (node labels, edge labels) */
  fg: string
  /** Box border color (node borders, subgraph borders) */
  border: string
  /** Edge line color (paths between nodes) */
  line: string
  /** Arrowhead color (▲▼◄► or ^v<>) */
  arrow: string
  /** Theme accent color (optional, used by xycharts for series 0) */
  accent?: string
  /** Background color (optional, used by xycharts for dark-mode-aware shading) */
  bg?: string
  /** Corner character color (optional, defaults to line) */
  corner?: string
  /** Junction character color (optional, defaults to border) */
  junction?: string
}

/** Color mode for output. */
export type ColorMode =
  | 'none'      // No colors (plain text)
  | 'ansi16'    // 16-color ANSI (basic terminals)
  | 'ansi256'   // 256-color ANSI (xterm)
  | 'truecolor' // 24-bit RGB (modern terminals)
  | 'html'      // HTML <span> tags with inline color styles (browsers)

// ============================================================================
// Edge bundling types
// ============================================================================

/**
 * Edge bundle — groups edges that share a common source or target.
 * Used to visually merge parallel links before they reach the shared node.
 *
 * For fan-in (A & B --> C): multiple sources converge to one target.
 * For fan-out (A --> B & C): one source diverges to multiple targets.
 */
export interface EdgeBundle {
  /** Bundle type: fan-in = many→one, fan-out = one→many */
  type: 'fan-in' | 'fan-out'
  /** Edges in this bundle */
  edges: AsciiEdge[]
  /** The common node (target for fan-in, source for fan-out) */
  sharedNode: AsciiNode
  /** The non-shared nodes (sources for fan-in, targets for fan-out) */
  otherNodes: AsciiNode[]
  /** Junction point where edges merge/split — set during routing */
  junctionPoint: GridCoord | null
  /** Path from junction to shared node (drawn once for all edges) */
  sharedPath: GridCoord[]
  /** Direction when entering/exiting the junction */
  junctionDir: Direction
  /** Direction when entering/exiting the shared node */
  sharedNodeDir: Direction
}
