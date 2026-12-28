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

export type TerminalWorkResource = 'stroke-provenance' | 'path-witness' | 'owner-composition' | 'route-search' | 'route-channel' | 'canvas' | 'cells'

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

/** Cells a terminal canvas may hold, line breaks included: the output text
 * certification reads (`maxOutputCodeUnits`). What drawing allocates is
 * bounded by TERMINAL_MAX_CELL_WRITES; a sparse canvas costs little (a real
 * diagram's 1.4 million-cell grid at padding 12 draws in under 600 MB). */
export const TERMINAL_MAX_CANVAS_CELLS = TERMINAL_CERTIFICATION_LIMITS.maxOutputCodeUnits

/** Refuse a terminal canvas of `width` x `height` cells, measured before its
 * cells are drawn, so a canvas whose text could not be emitted is refused
 * before any work is spent on it. */
export function assertTerminalCanvas(width: number, height: number): void {
  if (!((width + 1) * height <= TERMINAL_MAX_CANVAS_CELLS)) throw new TerminalWorkLimitError('canvas', TERMINAL_MAX_CANVAS_CELLS)
}

/** Cells one terminal render may place, summed over every document it draws:
 * each candidate canvas of a routing retry, the fallback grid, width searches,
 * box and label documents, copies and layers. Each placed cell is an
 * allocation the render holds until the engine collects it, which under a
 * bounded address space it may not do before the next large allocation, so
 * the sum, not the largest canvas, is what memory follows. A cell costs more
 * where more of the render is alive beside it: under a 3 GB address space a
 * flowchart of nested subgraphs ran out from 2.6 million placed cells (a real
 * diagram at padding 144 to 160, a nested one at 128), a chain-heavy one
 * from 3.8 million. Every shape tried drew or was refused at this bound,
 * holding at most 950 MB. The release benchmark's 300-node tree places 1.87
 * million; real diagrams, at padding up to 12, a width bound or ASCII, far
 * fewer. */
export const TERMINAL_MAX_CELL_WRITES = 2_000_000

let cellWrites: { count: number } | undefined

/** Run one terminal render against its own TERMINAL_MAX_CELL_WRITES. Every
 * render opens a new budget, so none charges another's: not a render it
 * runs inside, nor one a host timeout ended before it could close its own
 * (resetTerminalCellBudget). */
export function withTerminalCellBudget<T>(run: () => T): T {
  const enclosing = cellWrites, budget = { count: 0 }
  cellWrites = budget
  try { return run() } finally { if (cellWrites === budget) cellWrites = enclosing }
}

/** Close every open budget: a host that ends a call by timeout (Code Mode's
 * `execute`) skips the `finally` of renders it interrupts. */
export function resetTerminalCellBudget(): void {
  cellWrites = undefined
}

/** Charge `count` placed cells to the running render's budget, if any. */
export function chargeTerminalCells(count: number): void {
  if (!cellWrites) return
  cellWrites.count += count
  if (cellWrites.count > TERMINAL_MAX_CELL_WRITES) throw new TerminalWorkLimitError('cells', TERMINAL_MAX_CELL_WRITES)
}
