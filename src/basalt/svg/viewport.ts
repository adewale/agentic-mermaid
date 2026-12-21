import { shapePaintBounds, preparedTextSourceBounds, paintedStrokeExtent, expandSceneBounds } from '../../scene/bounds.ts'
import { writtenShapeFields } from '../../scene/marks.ts'
import { formatSvgNumber } from '../../shared/svg-number.ts'
import { shapePaints, textPaints } from '../../scene/inspection.ts'
import { preparedTextLayout } from '../../scene/text-layout.ts'
import { paintViewportFromExtrema, type PaintViewport } from '../../scene/paint-viewport.ts'
import type { Rectangle } from '../../shared/rectangle.ts'
import { assertRecordedGraphSource, hasOriginalViewportRouteSource, type RecordedGraphDocument } from './graph-connectors.ts'

/** Existing direct-emission envelope policy: formatted header/shape geometry,
 * raw paint strings and raw prepared text placement. Never final glyph proof. */
export interface GraphSourceViewportPolicy {
  readonly basis: 'existing-paint-envelope'
  readonly source: Readonly<{ identity: symbol; revision: number }>
  readonly expanded: boolean
  readonly viewport: PaintViewport
}

/** Entire closed unconnected roster only. No partial envelope is promoted for
 * unsupported/conditional content; source geometry is never changed here. */
export function graphSourceViewportPolicy(recorded: RecordedGraphDocument): GraphSourceViewportPolicy | undefined {
  assertRecordedGraphSource(recorded)
  if (!hasOriginalViewportRouteSource(recorded) || recorded.operations.length) return undefined
  const view = recorded.geometry, leaves = recorded.labelList, header = recorded.header
  if (view.unit !== 'raw-pixel' || leaves.geometry !== view) return undefined
  const width = Number(formatSvgNumber(header.width)), height = Number(formatSvgNumber(header.height))
  let x0 = 0, y0 = 0, x1 = width, y1 = height
  const include = (bounds: Rectangle | undefined): boolean => {
    if (!bounds || ![bounds.x, bounds.y, bounds.right, bounds.bottom].every(Number.isFinite) || bounds.x > bounds.right || bounds.y > bounds.bottom) return false
    x0 = Math.min(x0, bounds.x); y0 = Math.min(y0, bounds.y); x1 = Math.max(x1, bounds.right); y1 = Math.max(y1, bounds.bottom)
    return true
  }
  const owners: number[] = []
  for (const event of recorded.events) {
    if (event.kind === 'defs') continue
    if (event.kind === 'open') {
      const wrapper = event.wrapper
      if (owners.length || wrapper.kind !== 'node' || wrapper.semanticShape !== undefined || !['rectangle', 'rounded', 'diamond'].includes(wrapper.shape ?? '')) return undefined
      owners.push(wrapper.owner); continue
    }
    if (event.kind === 'close') { if (!owners.length) return undefined; owners.pop(); continue }
    if (event.kind === 'connector') return undefined
    if (event.kind === 'surface') {
      const op = recorded.surfaces[event.index]
      if (!op || op.kind !== 'polygon' || op.sourceBox === undefined || owners.at(-1) !== op.owner || view.boxes.owner[op.sourceBox] !== op.owner || view.boxes.role[op.sourceBox] !== 'node') return undefined
      const start = view.paths.pointStart[op.path], count = view.paths.pointCount[op.path]
      if (start === undefined || count !== 4 || view.paths.owner[op.path] !== op.owner) return undefined
      const points: Array<{ x: number; y: number }> = []
      for (let at = start; at < start + count; at++) {
        if (view.points.active[at] !== 1 || view.points.owner[at] !== op.owner || view.points.role[at] !== 'shape-vertex') return undefined
        points.push({ x: view.points.x[at]!, y: view.points.y[at]! })
      }
      if (shapePaints(op.paint) && !include(shapePaintBounds(writtenShapeFields({ geometry: { kind: 'polygon', points } }).geometry, op.paint))) return undefined
      continue
    }
    const op = leaves.operations[event.index]
    if (!op) return undefined
    const role = recorded.identities[op.owner]?.role
    if (owners.at(-1) !== op.owner && !(owners.length === 0 && role === 'title')) return undefined
    if (op.kind === 'rect') {
      const at = op.primitive.index, boxes = view.boxes
      if (role !== 'node' || boxes.owner[at] !== op.owner || boxes.role[at] !== 'node') return undefined
      if (shapePaints(op.paint) && !include(shapePaintBounds(writtenShapeFields({ geometry: { kind: 'rect', x: boxes.x[at]!, y: boxes.y[at]!, width: boxes.width[at]!, height: boxes.height[at]! } }).geometry, op.paint))) return undefined
    } else {
      const at = op.primitive.index, points = view.points, block = leaves.texts[op.text]
      if (!block || points.owner[at] !== op.owner || points.role[at] !== 'text-anchor' || points.active[at] !== 1) return undefined
      if (!textPaints(block.lineBlocks.some(line => line.runs.some(run => run.text.trim() !== '')), op.paint)) continue
      const extent = paintedStrokeExtent(op.paint, false)
      if (extent === undefined) return undefined
      const metrics = preparedTextLayout(block, block.fontSize, block.lineHeight, .35)
      const bounds = preparedTextSourceBounds(block, metrics, points.x[at]!, points.y[at]!, block.fontSize, op.anchor, true, header.colors.font)
      if (!include(expandSceneBounds(bounds, extent))) return undefined
    }
  }
  if (owners.length) return undefined
  assertRecordedGraphSource(recorded)
  const decision = paintViewportFromExtrema(width, height, x0, y0, x1, y1)
  return Object.freeze({ basis: 'existing-paint-envelope', source: Object.freeze({ identity: view.identity, revision: view.revision }), expanded: decision.repaired, viewport: decision.viewport })
}
