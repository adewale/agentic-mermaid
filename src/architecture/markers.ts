import type { MarkerDescriptor } from '../scene/ir.ts'
import { tipAnchoredArrow } from '../scene/marker-resources.ts'
import { prepareMarkerTerminals } from '../scene/marker-terminals.ts'

/** The end and start arrowheads painted with `ink`. Their geometry, and so
 *  their terminal clearance, does not depend on the paint. */
function markers(ink: string): readonly MarkerDescriptor[] {
  const paint = { fill: ink, stroke: ink, strokeWidth: '0.75', strokeLinejoin: 'round' as const }
  return [
    tipAnchoredArrow('architecture-arrow-end', { width: 8, height: 5 }, 'end', paint),
    tipAnchoredArrow('architecture-arrow-start', { width: 8, height: 5 }, 'start', paint),
  ]
}

const THEME_MARKERS = markers('var(--_arrow)')

/** Arrowheads in the edge ink: the visual config's edge stroke, or the theme arrow. */
export function architectureMarkers(ink: string): readonly MarkerDescriptor[] {
  return ink === 'var(--_arrow)' ? THEME_MARKERS : markers(ink)
}

export const architectureMarkerTerminal = prepareMarkerTerminals(THEME_MARKERS)
