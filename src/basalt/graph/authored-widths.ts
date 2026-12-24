import { cssPixelLength } from '../../shared/css-pixel-length.ts'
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
