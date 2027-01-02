import { positionDiagramTitle, titleOnlyCanvas, type DiagramTitleBand } from '../styles.ts'

/** A title projection is scalar layout furniture. It neither certifies text
 * ink nor repairs a graphical viewport. The retained block is never measured
 * again here; the caller owns its genuine preparation execution. */
export interface GraphTitleProjection {
  readonly kind: 'title-only' | 'band'
  readonly canvas: ReturnType<typeof titleOnlyCanvas>
}

export function graphTitleProjection(band: DiagramTitleBand, initialWidth: number, initialHeight: number, padding: number, translate: (dy: number) => void): GraphTitleProjection {
  if (initialWidth === 0 && initialHeight === 0) return { kind: 'title-only', canvas: titleOnlyCanvas(band, padding) }
  translate(band.height)
  const height = initialHeight + band.height
  const width = Math.max(initialWidth, band.width + 2 * padding)
  return { kind: 'band', canvas: { width, height, title: positionDiagramTitle(band, width, padding) } }
}
