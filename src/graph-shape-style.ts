import { syntaxError } from './shared/syntax-error.ts'
import type { MermaidNode } from './types.ts'

/** Geometry is computed in SVG user units. Relative CSS lengths need a
 * viewport or font context and cannot define the shared route boundary. */
export function authoredShapeLength(property: string, value: string): number {
  const match = /^([-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)(?:px)?$/i.exec(value.trim())
  const length = match ? Number(match[1]) : NaN
  if (!Number.isFinite(length) || length < 0) throw syntaxError({
    what: `Invalid ${property} length ${JSON.stringify(value)}`,
    expectedForm: 'a finite nonnegative number, optionally followed by px',
    example: `style A ${property}:6`,
  })
  return length
}

/** The Scene dash list uses numbers, including numbers originally given in px.
 * An all-zero SVG dash list is a solid stroke. Keep source spelling in the graph. */
export function authoredStrokeDasharray(value: string | undefined): string | undefined {
  if (value === undefined || value.toLowerCase() === 'none') return undefined
  const lengths = value.trim().split(/\s*,\s*|\s+/).map(token => authoredShapeLength('stroke-dasharray', token))
  return lengths.some(length => length > 0) ? lengths.join(' ') : undefined
}

export function hasCompleteRectangle(node: Pick<MermaidNode, 'shape' | 'semanticShape' | 'borders'>): boolean {
  return (node.shape === 'rectangle' || node.shape === 'rounded' || node.shape === 'service')
    && (!node.semanticShape || node.semanticShape === 'rect' || node.semanticShape === 'rounded')
    && (node.borders === undefined || ['l', 'r', 't', 'b'].every(side => node.borders!.includes(side)))
}

export function authoredRectRadii(style: Readonly<Record<string, string>> | undefined, width: number, height: number): { rx: number; ry: number } | undefined {
  if (style?.rx === undefined && style?.ry === undefined) return undefined
  const rx = style.rx === undefined ? undefined : authoredShapeLength('rx', style.rx)
  const ry = style.ry === undefined ? undefined : authoredShapeLength('ry', style.ry)
  return { rx: Math.min(rx ?? ry!, width / 2), ry: Math.min(ry ?? rx!, height / 2) }
}
