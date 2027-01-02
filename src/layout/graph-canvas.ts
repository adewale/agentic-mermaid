import { ARROW_HEAD } from '../styles.ts'
import type { Point } from '../types.ts'
import type { Rectangle } from '../shared/rectangle.ts'

type VisitBox = (x: number, y: number, width: number, height: number) => void
/** Final graph-canvas reads only. Visitors preserve the producer's node,
 * recursive group-root and authored note order; edges use current handles.
 * These are layout supports, not painted ink or a repaired SVG viewport. */
export interface GraphCanvasAccess {
  visitNodes(visit: VisitBox): void
  visitGroups(visit: (right: number, bottom: number) => void): void
  readonly edgeCount: number
  edgePointCount(handle: number): number
  edgePoint(handle: number, index: number): Point
  edgePill(handle: number): Rectangle | null
  edgeAnchor(handle: number): Point
  visitNotes(visit: VisitBox): void
}

/** Exact finishGraphGeometry epilogue: verify and expand the original
 * placement canvas. All route points count, including invisible routes. */
export function graphCanvasBounds(initial: Readonly<{ width: number; height: number }>, padding: number, read: GraphCanvasAccess): { width: number; height: number } {
  let width = initial.width
  let height = initial.height
  const arrowMargin = ARROW_HEAD.width
  read.visitNodes((x, y, nodeWidth, nodeHeight) => {
    width = Math.max(width, x + nodeWidth + padding)
    height = Math.max(height, y + nodeHeight + padding)
  })
  read.visitGroups((right, bottom) => {
    width = Math.max(width, right + padding)
    height = Math.max(height, bottom + padding)
  })
  for (let edge = 0; edge < read.edgeCount; edge++) {
    for (let at = 0; at < read.edgePointCount(edge); at++) {
      const p = read.edgePoint(edge, at)
      width = Math.max(width, p.x + arrowMargin + padding)
      height = Math.max(height, p.y + arrowMargin + padding)
    }
    const pill = read.edgePill(edge)
    if (pill) {
      const anchor = read.edgeAnchor(edge)
      width = Math.max(width, anchor.x + 60 + padding, pill.right + padding)
      height = Math.max(height, anchor.y + 20 + padding, pill.bottom + padding)
    }
  }
  read.visitNotes((x, y, noteWidth, noteHeight) => {
    width = Math.max(width, x + noteWidth + padding)
    height = Math.max(height, y + noteHeight + padding)
  })
  return { width, height }
}
