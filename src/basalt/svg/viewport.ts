import type { ScenePaintGeometryInspection } from '../../scene/inspection.ts'
import { drawnPaint, paintEnvelopeExtrema, paintViewportFromExtrema, type PaintViewport } from '../../scene/paint-viewport.ts'
import { readRecordedGraphEmissionWork, type WrittenGraphConnectors, type RecordedGraphDocument } from './graph-connectors.ts'

/** The viewport the writer emits: the canvas joined with the paint envelopes
 * it recorded from the numbers it wrote (stroke, markers and text included).
 * Never final glyph, marker-ink or computed-style proof. */
export interface GraphSourceViewportPolicy {
  readonly basis: 'existing-paint-envelope'
  readonly expanded: boolean
  /** Unrounded union of the recorded envelopes; not observed glyph ink. */
  readonly extrema: Readonly<{ x0: number; y0: number; x1: number; y1: number }>
  readonly viewport: PaintViewport
}

/** Whole authentic source program only: the union is the one the shared
 * checker takes, over the envelopes recorded once as the drawing was written.
 * A drawing whose capture is partial, or with any unconditional paint left
 * unmeasured, keeps its fixed viewport; source geometry is never changed here. */
export function graphPaintViewport(recorded: RecordedGraphDocument, components: WrittenGraphConnectors, inspection: ScenePaintGeometryInspection): GraphSourceViewportPolicy | undefined {
  const view = recorded.geometry
  if (recorded.drawing === undefined || view.unit !== 'raw-pixel' || recorded.labelList.geometry !== view) return undefined
  const emission = readRecordedGraphEmissionWork(recorded, components)
  // A primitive the work allowance did not observe still paints: the
  // allowance belongs to the certificate, never to the viewport.
  const paints = drawnPaint(inspection)
  if (emission.missingCaptureFacts || inspection.primitives.some(primitive => paints(primitive) && primitive.coverage === 'unmeasured')) return undefined
  const width = emission.header.width, height = emission.header.height, extrema = paintEnvelopeExtrema(width, height, inspection.primitives, paints)
  const decision = paintViewportFromExtrema(width, height, extrema.x0, extrema.y0, extrema.x1, extrema.y1)
  return ({ basis: 'existing-paint-envelope', expanded: decision.repaired, extrema, viewport: decision.viewport })
}
