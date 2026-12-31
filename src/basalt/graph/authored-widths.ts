import { cssPixelLength } from '../../shared/css-pixel-length.ts'
import type { ResolvedRenderRequest } from '../../render-contract.ts'
import { formatSvgNumericAttribute } from '../../shared/svg-number.ts'
import type { MermaidGraph } from '../../types.ts'

/** Whether Basalt's writer can write every authored stroke width of a source
 * graph: a nonnegative number or px length. A graph with another width is
 * left, before any layout, to the positioned path, whose Scene check draws or
 * refuses it by the one rule every other output has. Every width a node, edge
 * or group is drawn with comes from these three maps; one that is overridden
 * or unused only costs the choice of path. */
export function authoredWidthsWritable({ classDefs, nodeStyles, linkStyles }: Pick<MermaidGraph, 'classDefs' | 'nodeStyles' | 'linkStyles'>): boolean {
  for (const styles of [classDefs, nodeStyles, linkStyles]) for (const style of styles.values()) {
    const width = style['stroke-width']
    if (width !== undefined && !((cssPixelLength(width) ?? -1) >= 0)) return false
  }
  return true
}

// The original layout already prepared the graph the staged writer would
// prepare. Remember its decision while even unused style declarations are
// still present. No graph or drawing survives through this table.
const sourceDecisions = new WeakMap<object, 'positioned' | 'writer'>()
export function rememberGraphSource(positioned: object, graph: MermaidGraph): void {
  if (!authoredWidthsWritable(graph)) {
    sourceDecisions.set(positioned, 'positioned')
    return
  }
  // The writer inspects a stroke as spelled and CSS calls as resolved.
  // A changed width or live paint needs its own check.
  for (const styles of [graph.classDefs, graph.nodeStyles, graph.linkStyles]) for (const style of styles.values()) {
    const width = style['stroke-width']
    if (width !== undefined && formatSvgNumericAttribute('stroke-width', width) !== width) return
    if ([style.fill, style.stroke, style.color].some(value => value?.includes('('))) return
  }
  sourceDecisions.set(positioned, 'writer')
}

const opaque = (value: string | undefined): boolean => value === undefined || /^#[a-f0-9]{3}(?:[a-f0-9]{3})?$/i.test(value)

/** The graph writer's receipt may use a completed check of the positioned
 * drawing only if resolving the palette preserves paint visibility. For
 * example the writer skips an edge label's halo over #0000, while the
 * positioned drawing measures its unresolved var(--bg). A declined writer
 * keeps the positioned certificate as it stands, regardless of palette. */
export function graphCertificateSource(request: ResolvedRenderRequest, positioned: object): 'positioned' | 'writer' | 'unknown' {
  const source = sourceDecisions.get(positioned)
  if (source !== 'writer') return source ?? 'unknown'
  const { colors, styled } = request.appearance
  return !styled && opaque(colors.bg) && opaque(colors.fg) && opaque(colors.line) && opaque(colors.accent)
    && opaque(colors.muted) && opaque(colors.surface) && opaque(colors.border) ? 'writer' : 'unknown'
}
