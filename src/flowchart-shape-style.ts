import { authoredRadius, authoredStrokeDasharray } from './graph-shape-style.ts'
import type { MermaidNode } from './types.ts'

export function hasCompleteRectangle(node: Pick<MermaidNode, 'shape' | 'semanticShape' | 'borders'>): boolean {
  return (node.shape === 'rectangle' || node.shape === 'rounded' || node.shape === 'service')
    && (!node.semanticShape || node.semanticShape === 'rect' || node.semanticShape === 'rounded')
    && (node.borders === undefined || ['l', 'r', 't', 'b'].every(side => node.borders!.includes(side)))
}

export function projectedOutlineLengths(style: Readonly<Record<string, string>>, rectangular: boolean): string[] {
  const projected: string[] = []
  if (rectangular) {
    for (const property of ['rx', 'ry'] as const) {
      const value = style[property]
      if (value !== undefined && Number.isNaN(authoredRadius(value))) projected.push(property)
    }
  }
  if (authoredStrokeDasharray(style['stroke-dasharray']) === null) projected.push('stroke-dasharray')
  return projected
}
