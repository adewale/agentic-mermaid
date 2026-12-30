import type { PreparedTextEmission } from '../multiline-utils.ts'
import { formatSvgNumber } from '../shared/svg-number.ts'
import { paintedBox, paintedStrokeExtent } from './bounds.ts'
import { writtenPreparedTextBounds } from './emitted-text-bounds.ts'
import { scenePrimitiveMatrix, retainUnmeasuredPaintText, type ScenePaintGeometry, type ScenePaintGeometryInspection, type UnmeasuredPaintText, unmeasuredPaintText, withWrittenTextBounds } from './inspection.ts'
import type { TextMark } from './ir.ts'

// Only the graph paint program owns this mark. It is made on the
// positioned drawing itself, while it is private. No draw rows are kept.
export const stagedSources = new WeakSet<object>()
export const stagedRequests = new WeakSet<object>()
export const stagedLabelCount = new WeakMap<object, number>()

// A completed traversal of the shared checker, exclusive of the
// capture costs the positioned writer paid. No geometry follows the proof.
export const stagedCheckerOperations = new WeakMap<object, number>()

// The verifier uses prepared layout metrics. A staged writer uses the
// actual cursor, fitted advances and fragment positions. Even a one-ULP
// change can alter an index's comparison count. Collect that writer's
// inputs during the only SVG write. Only changed bands need copying.
// The checker can discharge both readings together when the bands give
// the same predicate results and accounting.
export const stagedPaint = new WeakMap<ScenePaintGeometryInspection, ScenePaintGeometryInspection>()
const written = (n: number) => Number(formatSvgNumber(n))
export function createStagedTextCapture(font: string) {
  const events = new Map<TextMark, PreparedTextEmission[]>()
  let valid = true, changes: ScenePaintGeometry[] | undefined
  const unmeasured: UnmeasuredPaintText[] = []
  return {
    observe(node: TextMark) {
      const rows: PreparedTextEmission[] = []
      events.set(node, rows)
      return (event: PreparedTextEmission) => { rows.push(event) }
    },
    read(node: TextMark, primitive: ScenePaintGeometry) {
      if (!valid || primitive.coverage === 'non-painting') return
      const emissions = events.get(node), root = emissions?.find(row => row.kind === 'root')
      const b = primitive.bounds, block = root?.block
      if (!emissions || !root || !block || !b || node.spans) { valid = false; return }
      const result = writtenPreparedTextBounds({
        block, x: Number(root.x), y: Number(root.y!), fontSize: written(block.fontSize), fontWeight: written(block.fontWeight),
        fontFamily: block.fontFamily ?? font, letterSpacing: written(block.letterSpacing), emissions,
      })
      const extent = paintedStrokeExtent(node.paint, false)
      if (!result || extent === undefined) { valid = false; return }
      if (result.unmeasured) unmeasured.push({ id: node.id, ...result.unmeasured })
      // Only a graph side header is turned. Its emitted pivot is rounded.
      if (node.transform && (node.transform.kind !== 'rotate' || node.transform.cx !== written(node.x) || node.transform.cy !== written(node.y))) { valid = false; return }
      const [a, m, c, d, e, f] = scenePrimitiveMatrix(primitive)!
      const bounds = paintedBox(result.occupied, extent, false, node.transform ? { kind: 'matrix', a, b: m, c, d, e, f } : undefined)
      if (!bounds) { valid = false; return }
      if (!node.transform && bounds.x === b.x && bounds.y === b.y && bounds.right === b.right && bounds.bottom === b.bottom) return
      const own = node.transform ? paintedBox(result.occupied, extent, false, undefined) : undefined
      ;(changes ??= []).push(withWrittenTextBounds(primitive, bounds, own))
    },
    finish(paint: ScenePaintGeometryInspection) {
      if (!valid) return
      const previous = unmeasuredPaintText(paint)
      if (previous.length !== unmeasured.length || !previous.every((row, i) => row.id === unmeasured[i]!.id && row.text === unmeasured[i]!.text && row.reason === unmeasured[i]!.reason)) return
      if (!changes) {
        stagedPaint.set(paint, paint)
        return
      }
      const primitives = paint.primitives.slice()
      for (const change of changes ?? []) primitives[change.order] = change
      const copy = { ...paint, primitives }
      retainUnmeasuredPaintText(copy, unmeasured)
      stagedPaint.set(paint, copy)
    },
  }
}
