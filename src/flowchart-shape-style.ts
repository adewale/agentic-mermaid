import { resolveNodeInlineStyle } from './color-resolver.ts'
import { authoredStrokeDasharray, shapeLength } from './graph-shape-style.ts'
import { syntaxError } from './shared/syntax-error.ts'
import type { MermaidGraph, MermaidNode } from './types.ts'

export function hasCompleteRectangle(node: Pick<MermaidNode, 'shape' | 'semanticShape' | 'borders'>): boolean {
  return (node.shape === 'rectangle' || node.shape === 'rounded' || node.shape === 'service')
    && (!node.semanticShape || node.semanticShape === 'rect' || node.semanticShape === 'rounded')
    && (node.borders === undefined || ['l', 'r', 't', 'b'].every(side => node.borders!.includes(side)))
}

type OutlineProperty = 'rx' | 'ry' | 'stroke-dasharray'

// A recognized CSS length can be valid source even when geometric layout
// has no viewport, font or container unit conversion for it.
const OTHER_CSS_LENGTH = /^([-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)(?:%|cm|mm|q|in|pc|pt|r?(?:em|ex|cap|ch|ic|lh)|[sld]?v(?:w|h|i|b|min|max)|cq(?:w|h|i|b|min|max))$/i

function outlineLengthStatus(property: OutlineProperty, value: string): 'draw' | 'project' | 'invalid' {
  if (property === 'stroke-dasharray' ? authoredStrokeDasharray(value) !== null : Number.isFinite(shapeLength(value))) return 'draw'
  const tokens = property === 'stroke-dasharray' ? value.trim().split(/\s*,\s*|\s+/) : [value]
  for (const token of tokens) {
    if (Number.isFinite(shapeLength(token))) continue
    const match = OTHER_CSS_LENGTH.exec(token.trim())
    if (!match || !Number.isFinite(Number(match[1])) || Number(match[1]) < 0) return 'invalid'
  }
  return 'project'
}

export function projectedOutlineLengths(id: string, style: Record<string, string> | undefined, rectangular: boolean): string[] {
  const projected: string[] = []
  if (!style) return projected
  for (const property of ['rx', 'ry', 'stroke-dasharray'] as const) {
    const value = style[property]
    if (value === undefined || property !== 'stroke-dasharray' && !rectangular) continue
    const status = outlineLengthStatus(property, value)
    if (status === 'project') projected.push(property)
    if (status === 'invalid') throw syntaxError({
      what: `Invalid ${property} on "${id}": ${JSON.stringify(value)}`,
      expectedForm: property === 'stroke-dasharray' ? 'none or a list of finite nonnegative CSS lengths' : 'a finite nonnegative CSS length',
      example: `style ${id} ${property}:${property === 'stroke-dasharray' ? '5 2' : '6'}`,
    })
  }
  return projected
}

/** Only an actual Flowchart node or subgraph consumes these outline properties.
 * Edge classes, unused classes and State carry their own CSS semantics. */
export function checkFlowchartShapeStyles(graph: MermaidGraph): void {
  if (graph.nodeStyles.size === 0 && graph.classDefs.size === 0) return
  const groups = [...graph.subgraphs]
  const groupIds = new Set<string>()
  for (const group of groups) {
    groupIds.add(group.id)
    projectedOutlineLengths(group.id, resolveNodeInlineStyle(group.id, graph), false)
    groups.push(...group.children)
  }
  for (const node of graph.nodes.values()) if (!groupIds.has(node.id)) {
    projectedOutlineLengths(node.id, resolveNodeInlineStyle(node.id, graph), hasCompleteRectangle(node))
  }
}
