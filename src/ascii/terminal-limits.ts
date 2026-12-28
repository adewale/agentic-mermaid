export const TERMINAL_CERTIFICATION_LIMITS = Object.freeze({ maxOperations: 1_000_000, maxOutputCodeUnits: 2_000_000, maxIssues: 64 })

/** Cells shared by more owners than this (a bus, or a text its members share)
 * are checked once per interned owner set and run instead of once per owner
 * and cell. Cells of fewer owners keep their exact per-owner checks and work
 * charges. */
export const TERMINAL_SHARED_CELL_OWNERS = 16

/** Owner identities a terminal document may sort, scan or name while composing
 * multi-owner cell sets, summed over every set it composes and every document
 * overlaid into it. A route adds its identity to each cell it shares, so
 * overlapping dense wiring grows this faster than quadratically: a 30 x 30 `&`
 * fan needs about 8.5 million and a 50 x 50 fan over 100 million. The largest
 * golden or corpus diagram, the release 300-node tree, needs about 1.5 million;
 * a 450-node tree about 3.6 million. */
export const TERMINAL_OWNER_COMPOSITION_LIMIT = 4_000_000

/** Cell-search pops that card routing may spend on one diagram, summed over
 * every corridor width it tries. An ER table relating every pair of 20
 * entities with attribute compartments needs about 1.5 million; the same
 * table without attributes, or a 20 x 20 bipartite table, needs more than
 * 12 million. */
export const TERMINAL_ROUTE_SEARCH_LIMIT = 4_000_000

/** Cell-search pops card routing may spend, apart from
 * TERMINAL_ROUTE_SEARCH_LIMIT, on refined attempts (allocateChannelledBoxRoutes),
 * summed over every corridor width. Once they are spent only plain attempts
 * run. */
export const TERMINAL_ROUTE_REFINE_LIMIT = 1_000_000

/** Extra cells card routing may add to every corridor before it stops widening. */
export const TERMINAL_ROUTE_CHANNEL_LIMIT = 256

export type TerminalWorkResource = 'stroke-provenance' | 'path-witness' | 'owner-composition' | 'route-search' | 'route-channel' | 'canvas'

/** Terminal drawing exhausted one of its work ceilings. The ceilings bound the
 * size of the cell projection a diagram needs, so exhausting one is a property
 * of the diagram, not an engine defect. No engine imports. */
export class TerminalWorkLimitError extends RangeError {
  readonly resource: TerminalWorkResource
  readonly limit: number
  readonly code = 'TERMINAL_WORK_LIMIT'
  constructor(resource: TerminalWorkResource, limit: number) {
    super(`TERMINAL_WORK_LIMIT: terminal ${resource} work exceeds its ceiling of ${limit}; split the diagram or reduce its relationships, or render it as SVG`)
    this.resource = resource
    this.limit = limit
    this.name = 'TerminalWorkLimitError'
  }
}

/** Cells a terminal canvas may hold, line breaks included. A painted cell
 * costs about 950 bytes while it is drawn (a six-box chain of 2353 x 387 cells
 * peaks at 815 MB), and under a 3 GB address space drawing aborts between 1.1
 * and 1.4 million painted cells; Architecture's projection keeps the same
 * million-cell bound. */
export const TERMINAL_MAX_CANVAS_CELLS = 1_000_000

/** Refuse a terminal canvas of `width` x `height` cells, measured before its
 * cells are drawn: drawing it first would exhaust memory before any other
 * check runs. `limit` is what the render's canvases have left of the bound. */
export function assertTerminalCanvas(width: number, height: number, limit = TERMINAL_MAX_CANVAS_CELLS): void {
  if (!((width + 1) * height <= limit)) throw new TerminalWorkLimitError('canvas', limit)
}
