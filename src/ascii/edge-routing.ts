// ============================================================================
// ASCII renderer — direction system and edge path determination
//
// Ported from AlexanderGrooff/mermaid-ascii cmd/direction.go + cmd/mapping_edge.go.
// Handles direction constants, edge attachment point selection,
// and dual-path comparison for optimal edge routing.
// ============================================================================

import type { GridCoord, Direction, AsciiEdge, AsciiGraph } from './types.ts'
import {
  Up, Down, Left, Right, UpperRight, UpperLeft, LowerRight, LowerLeft, Middle,
  gridCoordDirection, gridKey,
} from './types.ts'
import { getPath, mergePath } from './pathfinder.ts'
import { getEffectiveDirection, getNodeSubgraph } from './subgraph-membership.ts'
import { visualWidth } from './width.ts'
import { maxLineWidth } from './multiline-utils.ts'
import { graphEndpointOf } from './graph-capacity.ts'

// ============================================================================
// Direction utilities
// ============================================================================

export function getOpposite(d: Direction): Direction {
  if (d === Up) return Down
  if (d === Down) return Up
  if (d === Left) return Right
  if (d === Right) return Left
  if (d === UpperRight) return LowerLeft
  if (d === UpperLeft) return LowerRight
  if (d === LowerRight) return UpperLeft
  if (d === LowerLeft) return UpperRight
  return Middle
}

/** Compare directions by value (not reference). */
export function dirEquals(a: Direction, b: Direction): boolean {
  return a.x === b.x && a.y === b.y
}

/**
 * Determine 8-way direction from one coordinate to another.
 * Uses the coordinate difference to pick one of 8 cardinal/ordinal directions.
 */
export function determineDirection(from: { x: number; y: number }, to: { x: number; y: number }): Direction {
  if (from.x === to.x) {
    return from.y < to.y ? Down : Up
  } else if (from.y === to.y) {
    return from.x < to.x ? Right : Left
  } else if (from.x < to.x) {
    return from.y < to.y ? LowerRight : UpperRight
  } else {
    return from.y < to.y ? LowerLeft : UpperLeft
  }
}

// ============================================================================
// Start/end direction selection for edges
// ============================================================================

/** Self-reference routing (node points to itself). */
function selfReferenceDirection(graphDirection: string): [Direction, Direction, Direction, Direction] {
  if (graphDirection === 'LR') return [Right, Down, Down, Right]
  return [Down, Right, Right, Down]
}

/**
 * Determine preferred and alternative start/end directions for an edge.
 * Returns [preferredStart, preferredEnd, alternativeStart, alternativeEnd].
 *
 * The edge routing tries both pairs and picks the shorter path.
 * Direction selection depends on relative node positions and graph direction (LR vs TD).
 */
export function determineStartAndEndDir(
  edge: AsciiEdge,
  graphDirection: string,
): [Direction, Direction, Direction, Direction] {
  if (edge.from === edge.to) return selfReferenceDirection(graphDirection)

  const d = determineDirection(edge.from.gridCoord!, edge.to.gridCoord!)

  let preferredDir: Direction
  let preferredOppositeDir: Direction
  let alternativeDir: Direction
  let alternativeOppositeDir: Direction

  const isBackwards = graphDirection === 'LR'
    ? (dirEquals(d, Left) || dirEquals(d, UpperLeft) || dirEquals(d, LowerLeft))
    : (dirEquals(d, Up) || dirEquals(d, UpperLeft) || dirEquals(d, UpperRight))

  if (dirEquals(d, LowerRight)) {
    if (graphDirection === 'LR') {
      preferredDir = Down; preferredOppositeDir = Left
      alternativeDir = Right; alternativeOppositeDir = Up
    } else {
      preferredDir = Right; preferredOppositeDir = Up
      alternativeDir = Down; alternativeOppositeDir = Left
    }
  } else if (dirEquals(d, UpperRight)) {
    if (graphDirection === 'LR') {
      preferredDir = Up; preferredOppositeDir = Left
      alternativeDir = Right; alternativeOppositeDir = Down
    } else {
      preferredDir = Right; preferredOppositeDir = Down
      alternativeDir = Up; alternativeOppositeDir = Left
    }
  } else if (dirEquals(d, LowerLeft)) {
    if (graphDirection === 'LR') {
      preferredDir = Down; preferredOppositeDir = Down
      alternativeDir = Left; alternativeOppositeDir = Up
    } else {
      preferredDir = Left; preferredOppositeDir = Up
      alternativeDir = Down; alternativeOppositeDir = Right
    }
  } else if (dirEquals(d, UpperLeft)) {
    if (graphDirection === 'LR') {
      preferredDir = Down; preferredOppositeDir = Down
      alternativeDir = Left; alternativeOppositeDir = Down
    } else {
      preferredDir = Right; preferredOppositeDir = Right
      alternativeDir = Up; alternativeOppositeDir = Right
    }
  } else if (isBackwards) {
    if (graphDirection === 'LR' && dirEquals(d, Left)) {
      preferredDir = Down; preferredOppositeDir = Down
      alternativeDir = Left; alternativeOppositeDir = Right
    } else if (graphDirection === 'TD' && dirEquals(d, Up)) {
      preferredDir = Right; preferredOppositeDir = Right
      alternativeDir = Up; alternativeOppositeDir = Down
    } else {
      preferredDir = d; preferredOppositeDir = getOpposite(d)
      alternativeDir = d; alternativeOppositeDir = getOpposite(d)
    }
  } else {
    // Default: go in the natural direction
    preferredDir = d; preferredOppositeDir = getOpposite(d)
    alternativeDir = d; alternativeOppositeDir = getOpposite(d)
  }

  return [preferredDir, preferredOppositeDir, alternativeDir, alternativeOppositeDir]
}

// ============================================================================
// Edge path determination
// ============================================================================

/**
 * Determine the path for an edge by trying two candidate routes (preferred + alternative)
 * and picking the shorter one. Sets edge.path, edge.startDir, edge.endDir.
 *
 * When both A* paths fail (common for edges crossing subgraph boundaries), falls back
 * to a direct path using the start/end points. This ensures edges always have a path
 * for arrowhead rendering.
 *
 * Uses the effective direction for edge routing, respecting subgraph direction overrides
 * when both source and target are in the same subgraph.
 */
export function determinePath(graph: AsciiGraph, edge: AsciiEdge): void {
  // Determine effective direction for this edge
  // If both nodes are in the same subgraph with a direction override, use it
  // Otherwise, use the graph's direction (not source's effective direction)
  const sourceSg = getNodeSubgraph(graph, edge.from)
  const targetSg = getNodeSubgraph(graph, edge.to)
  const effectiveDir = (sourceSg && sourceSg === targetSg && sourceSg.direction)
    ? sourceSg.direction
    : graph.config.graphDirection

  const [preferredDir, preferredOppositeDir, alternativeDir, alternativeOppositeDir] =
    determineStartAndEndDir(edge, effectiveDir)

  // Try preferred path.
  //
  // NOTE (#113 port, this fork): upstream also threads the exit direction into
  // getPath so A* expands it first. We deliberately do NOT do that here. This
  // fork already has trunk machinery upstream lacked (edge-bundling for
  // unlabelled siblings) and, crucially, deterministic FIFO tie-breaking in the
  // pathfinder MinHeap already makes equal-cost sibling routes pick consistent
  // corners. Adding the preferredDir reorder ON TOP of that visibly destabilised
  // trunk rendering here (stray '+' corners, '◢' arrowheads, and it regressed
  // the LR box-start repro) — the same failure mode recorded in lessons-learned
  // Loop 17. So we keep getPath direction-agnostic; the `preferredDir` param
  // exists for API parity but is intentionally left unused by this caller.
  // A face whose next cell out is a seat's (the way from a node to its
  // notes) has no port.
  const seated = (coord: GridCoord, dir: Direction) =>
    !!graph.grid.get(gridKey({ x: coord.x + Math.sign(dir.x - 1), y: coord.y + Math.sign(dir.y - 1) }))?.seat
  const route = (from: GridCoord, to: GridCoord, startDir: Direction, endDir: Direction) =>
    seated(from, startDir) || seated(to, endDir) ? null : getPath(graph.grid, from, to, startDir)
  const prefFrom = gridCoordDirection(edge.from.gridCoord!, preferredDir)
  const prefTo = gridCoordDirection(edge.to.gridCoord!, preferredOppositeDir)
  let preferredPath = route(prefFrom, prefTo, preferredDir, preferredOppositeDir)

  // Try alternative path
  const altFrom = gridCoordDirection(edge.from.gridCoord!, alternativeDir)
  const altTo = gridCoordDirection(edge.to.gridCoord!, alternativeOppositeDir)
  let alternativePath = route(altFrom, altTo, alternativeDir, alternativeOppositeDir)

  // Case 1: Both paths found — pick the shorter one
  if (preferredPath !== null && alternativePath !== null) {
    preferredPath = mergePath(preferredPath)
    alternativePath = mergePath(alternativePath)

    if (preferredPath.length <= alternativePath.length) {
      edge.startDir = preferredDir
      edge.endDir = preferredOppositeDir
      edge.path = preferredPath
    } else {
      edge.startDir = alternativeDir
      edge.endDir = alternativeOppositeDir
      edge.path = alternativePath
    }
    return
  }

  // Case 2: Only preferred path found
  if (preferredPath !== null) {
    edge.startDir = preferredDir
    edge.endDir = preferredOppositeDir
    edge.path = mergePath(preferredPath)
    return
  }

  // Case 3: Only alternative path found
  if (alternativePath !== null) {
    edge.startDir = alternativeDir
    edge.endDir = alternativeOppositeDir
    edge.path = mergePath(alternativePath)
    return
  }

  // A seat beside an endpoint holds a face both pairs may use: take the
  // shortest path between the faces seats leave free, the flow's own pairs
  // first, then every other pair (a back transition may need to leave by the
  // far face and enter by the near one).
  let fallback: [Direction, Direction] = [preferredDir, preferredOppositeDir]
  if (graph.seats?.length) {
    const pairs: Array<[Direction, Direction]> = [[preferredDir, preferredOppositeDir], [alternativeDir, alternativeOppositeDir], ...(effectiveDir === 'LR'
      ? [[Right, Left], [Right, Up], [Right, Down], [Down, Left], [Up, Left], [Down, Down], [Up, Up]]
      : [[Down, Up], [Down, Left], [Down, Right], [Left, Up], [Right, Up], [Right, Right], [Left, Left]]) as Array<[Direction, Direction]>]
    for (const start of [Right, Down, Left, Up]) for (const end of [Left, Up, Right, Down]) if (!pairs.some(([a, b]) => a === start && b === end)) pairs.push([start, end])
    let best: [Direction, Direction, GridCoord[]] | undefined
    for (const [start, end] of pairs) {
      const path = route(gridCoordDirection(edge.from.gridCoord!, start), gridCoordDirection(edge.to.gridCoord!, end), start, end)
      if (path && path.length > 1 && (!best || mergePath(path).length < best[2].length)) best = [start, end, mergePath(path)]
    }
    if (best) {
      ;[edge.startDir, edge.endDir, edge.path] = best
      return
    }
    // Without a path, the direct fallback leaves and enters by faces whose
    // next cell out is free and on the grid: a face off its edge (one a
    // right-to-left mirror carries before the first column) has no cell for
    // the line to take, and a seat's room may lie there.
    const last = Math.max(0, ...graph.columnWidth.keys())
    const open = (coord: GridCoord, dir: Direction) => {
      const out = { x: coord.x + Math.sign(dir.x - 1), y: coord.y + Math.sign(dir.y - 1) }
      return out.x >= 0 && out.x <= last && out.y >= 0 && !graph.grid.has(gridKey(out))
    }
    fallback = pairs.find(([start, end]) => open(gridCoordDirection(edge.from.gridCoord!, start), start) && open(gridCoordDirection(edge.to.gridCoord!, end), end))
      ?? pairs.find(([start, end]) => !seated(gridCoordDirection(edge.from.gridCoord!, start), start) && !seated(gridCoordDirection(edge.to.gridCoord!, end), end)) ?? fallback
  }

  // Case 4: Both paths failed — create a direct fallback path
  // This happens for edges crossing subgraph boundaries where A* can't find
  // a clear route. We create a direct path from source to target exit points
  // so arrowheads can still be rendered correctly.
  ;[edge.startDir, edge.endDir] = fallback
  edge.path = [gridCoordDirection(edge.from.gridCoord!, fallback[0]), gridCoordDirection(edge.to.gridCoord!, fallback[1])]
}

/**
 * Find the best line segment in an edge's path to place a label on.
 * Prefers vertical segments for TD/BT graphs and horizontal for LR/RL to avoid
 * label collisions when multiple edges share initial segments.
 * Falls back to the widest segment if none are suitable.
 * Also increases the column width at the label position to fit the text.
 */
export function determineLabelLine(graph: AsciiGraph, edge: AsciiEdge): void {
  if (edge.text.length === 0) return
  // A self-loop is drawn on its endpoint's right face, or on its left where
  // only the right is a seat's, its label beside it
  // (reserveGraphEdgeCapacity). Where a seat holds the right face, the grid
  // path goes round the seat, and a label line on that path would widen the
  // seat's own tracks and push its notes away. On the left the label is
  // reserved with the loop (leftLoopReach); on a node's right, held by notes
  // on both sides, in the node's last column, as wide as its widest line,
  // the seat just past it.
  const endpoint = graphEndpointOf(edge, true)
  if (endpoint === graphEndpointOf(edge, false)) {
    const own = 'children' in endpoint ? Math.min(...endpoint.nodes.filter(node => !node.seat && node.gridCoord).map(node => node.gridCoord!.x)) : endpoint.gridCoord!.x
    const beside = graph.nodes.filter(node => node.seat?.annotations.of === endpoint && node.seat.across === 'x')
    if (beside.some(node => node.gridCoord!.x > own)) {
      if (!beside.some(node => node.gridCoord!.x < own)) { edge.labelLine = []; return }
      if (!('children' in endpoint)) {
        const x = endpoint.gridCoord!.x + 2, y = endpoint.gridCoord!.y + 1
        graph.columnWidth.set(x, Math.max(graph.columnWidth.get(x) ?? 0, maxLineWidth(edge.text) + 2))
        edge.labelLine = [{ x, y }, { x, y }]
        return
      }
    }
  }

  const lenLabel = visualWidth(edge.text)
  const pathLen = edge.path.length
  const isVerticalFlow = graph.config.graphDirection === 'TD'

  // Collect all segments with their widths and orientation
  const segments: {
    line: [GridCoord, GridCoord]
    width: number
    index: number
    isVertical: boolean
  }[] = []

  for (let i = 1; i < pathLen; i++) {
    const p1 = edge.path[i - 1]!
    const p2 = edge.path[i]!
    const line: [GridCoord, GridCoord] = [p1, p2]
    const width = calculateLineWidth(graph, line)
    // A segment is vertical if X coords are same, horizontal if Y coords are same
    const isVertical = p1.x === p2.x
    segments.push({ line, width, index: i, isVertical })
  }

  // In TD, a fan-out sibling's path is: shared horizontal trunk → corner →
  // vertical drop → target. The label must land on the per-sibling VERTICAL
  // drop (the branch), never on the shared horizontal trunk or an L-shaped
  // horizontal detour (upstream lukilabs#113 / issue #111). Restricting to
  // vertical segments here is what produces `│ / label / │` instead of
  // `─label─`. LR is the mirror image: prefer horizontal segments.
  const orientationMatches = (s: { isVertical: boolean }): boolean =>
    isVerticalFlow ? s.isVertical : !s.isVertical

  // Find segments wide enough for the label, excluding the first segment
  // The first segment is often shared between edges from the same source node
  let suitableSegments = segments.filter(
    s => s.width >= lenLabel && s.index > 1 && orientationMatches(s),
  )
  // Fall back to ignoring orientation if no oriented segment fits (e.g. a pure
  // straight edge with a single segment), so labels still get placed.
  if (suitableSegments.length === 0) {
    suitableSegments = segments.filter(s => s.width >= lenLabel && s.index > 1)
  }

  let largestLine: [GridCoord, GridCoord]

  if (suitableSegments.length > 0) {
    // Prefer the widest fitting segment: a long mid-route channel beats both
    // the shared initial trunk AND the final approach into a fan-in target,
    // which sibling arrivals crowd just like siblings share the exit. Ties
    // (equal-width drops in a fan-out) break toward the target, preserving
    // the per-branch label placement; `index` is unique, so no further tie.
    suitableSegments.sort((a, b) => b.width - a.width || b.index - a.index)
    largestLine = suitableSegments[0]!.line
  } else {
    // Fall back to any suitable segment including the first
    const fallbackSegments = segments.filter(s => s.width >= lenLabel)
    if (fallbackSegments.length > 0) {
      fallbackSegments.sort((a, b) => b.width - a.width || b.index - a.index)
      largestLine = fallbackSegments[0]!.line
    } else {
      // No segment wide enough — use the widest one. Widths CAN tie, so break
      // ties on start x, then y: deterministic across engines instead of
      // leaning on Array.prototype.sort stability.
      segments.sort(
        (a, b) => b.width - a.width || a.line[0].x - b.line[0].x || a.line[0].y - b.line[0].y,
      )
      largestLine = segments[0]?.line ?? [edge.path[0]!, edge.path[1]!]
    }
  }

  // Ensure column at midpoint is wide enough for the label
  const minX = Math.min(largestLine[0].x, largestLine[1].x)
  const maxX = Math.max(largestLine[0].x, largestLine[1].x)
  const middleX = minX + Math.floor((maxX - minX) / 2)

  const current = graph.columnWidth.get(middleX) ?? 0
  // Container frames extend two terminal cells beyond their cards. Reserve
  // those margins as well as the complete label, or a short inter-container
  // route appears wide enough on the grid while its label crosses a frame.
  const horizontal = largestLine[0].y === largestLine[1].y
  const frameMargins = horizontal ? graph.subgraphs.filter(group => group.nodes.includes(edge.from) !== group.nodes.includes(edge.to)).length * 2 : 0
  // Reciprocal vertical runs occupy adjacent columns. A complete label needs
  // room on its own side of the pair, rather than crossing the opposite run.
  const reciprocal = !horizontal && graph.edges.some(other => other !== edge && other.from === edge.to && other.to === edge.from)
  graph.columnWidth.set(middleX, Math.max(current, lenLabel * (reciprocal ? 2 : 1) + 2 + frameMargins))

  edge.labelLine = [largestLine[0], largestLine[1]]
}

/** Calculate the total character width of a line segment by summing column widths. */
function calculateLineWidth(graph: AsciiGraph, line: [GridCoord, GridCoord]): number {
  let total = 0
  const startX = Math.min(line[0].x, line[1].x)
  const endX = Math.max(line[0].x, line[1].x)
  for (let x = startX; x <= endX; x++) {
    total += graph.columnWidth.get(x) ?? 0
  }
  return total
}
