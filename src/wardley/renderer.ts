import { sceneLowering, type DrawingDocument, type DrawingFactory } from '../scene/drawing.ts'
import { generatedIds } from '../shared/generated-identity.ts'
import { wardleyMarkId } from './identity.ts'
import { drawingDocument, drawingDocumentOpen } from '../shared/scene-document.ts'
import { diagramTitleFields, resolveRenderStyle } from '../styles.ts'
import { serializeMarkerResources, tipAnchoredArrow } from '../scene/marker-resources.ts'
import type { RenderContext } from '../types.ts'
import type { PositionedWardley, WardleyPlacedText } from './types.ts'
import { wardleyNodeGeometry } from './layout.ts'

export function lowerWardleyDrawing<T>(marks: DrawingFactory<T>, { positioned: chart, colors, resolved }: RenderContext<PositionedWardley>): DrawingDocument<T> {
  const style = resolveRenderStyle(resolved.renderOptions, undefined, resolved.styleFace), parts: T[] = [drawingDocumentOpen(marks, chart, colors, resolved.renderOptions.transparent ?? false)]
  const nodeStroke = style.nodeBorderColor ?? 'var(--_node-stroke)'
  const stroke = style.edgeStrokeColor ?? 'var(--_line)', ink = style.nodeTextColor ?? 'var(--_text)', fill = style.nodeFillColor ?? 'var(--_node-fill)'
  const arrow = tipAnchoredArrow('wardley-arrow', { width: 7, height: 7 }, 'end', { fill: stroke }, 'userSpaceOnUse')
  const startArrow = tipAnchoredArrow('wardley-arrow-start', { width: 7, height: 7 }, 'start', { fill: stroke }, 'userSpaceOnUse')
  const resources = chart.edges.some(edge => edge.flow === 'backward' || edge.flow === 'bidirectional') ? [arrow, startArrow] : [arrow]
  parts.push(marks.definitions({ id: 'defs', markerResources: resources }, `<defs>${serializeMarkerResources(resources)}</defs>`))
  if (chart.title) parts.push(marks.text(diagramTitleFields(chart.title, style, generatedIds([...chart.nodes, ...chart.edges, ...chart.pipelines, ...chart.boundaries].map(item => item.id)))))
  const text = (item: WardleyPlacedText, owner?: { id: string; role: 'node' | 'edge' }) => marks.text({ id: `label:${item.id}`, role: 'label', ...(owner ? { owner } : {}), text: item.block.text, block: item.block, x: item.x, y: item.y, fontSize: item.block.fontSize, fontWeight: item.block.fontWeight, anchor: 'middle', paint: { fill: item.textRole === 'group' ? style.groupTextColor ?? ink : item.textRole === 'edge' ? style.edgeTextColor ?? ink : ink, stroke: 'var(--bg)', strokeWidth: '3', strokeLinejoin: 'round', paintOrder: 'stroke' } })
  const p = chart.plot
  parts.push(marks.connector({ id: 'axes', role: 'rail', geometry: { kind: 'polyline', points: [{ x: p.x, y: p.y }, { x: p.x, y: p.y + p.height }, { x: p.x + p.width, y: p.y + p.height }] }, lineStyle: 'solid', paint: { stroke, strokeWidth: String(style.lineWidth) } }))
  for (const { id, x, runs } of chart.boundaries) {
    const subpaths = runs.map(([y0, y1]) => ({ points: [{ x, y: y0 }, { x, y: y1 }], closed: false }))
    const geometry = subpaths.length === 1 ? { kind: 'polyline' as const, points: subpaths[0]!.points }
      : { kind: 'path' as const, d: subpaths.map(({ points: [a, b] }) => `M${a!.x},${a!.y} L${b!.x},${b!.y}`).join(' '), points: subpaths.flatMap(subpath => subpath.points), subpaths }
    if (subpaths.length) parts.push(marks.connector({ id, role: 'rail', geometry, lineStyle: 'dashed', paint: { stroke: 'var(--_line)', strokeWidth: '1', opacity: '0.4' } }))
  }
  for (const pipeline of chart.pipelines) parts.push(marks.shape({ id: pipeline.id, role: 'group', geometry: { kind: 'rect', x: pipeline.x, y: pipeline.y, width: pipeline.width, height: pipeline.height, rx: 12 }, paint: { fill: 'none', stroke: style.groupBorderColor ?? 'var(--_node-stroke)', strokeWidth: String(style.groupLineWidth) } }))
  for (const edge of chart.edges) {
    parts.push(marks.connector({ id: edge.id, role: 'edge', geometry: { kind: 'polyline', points: edge.points }, lineStyle: edge.dashed ? 'dashed' : 'solid', paint: { stroke, strokeWidth: String(style.lineWidth) },
      endpoints: { from: edge.from, to: edge.to }, relationship: { kind: edge.trend ? 'evolution' : 'dependency', direction: edge.flow === 'backward' ? 'reverse' : edge.flow ?? 'undirected' },
      ...(edge.flow ? { markers: { ...(edge.flow === 'backward' || edge.flow === 'bidirectional' ? { start: startArrow } : {}), ...(edge.flow === 'forward' || edge.flow === 'bidirectional' ? { end: arrow } : {}) } } : {}) }))
    if (edge.label) parts.push(text(edge.label, { id: edge.id, role: 'edge' }))
  }
  for (const item of chart.nodes) {
    const owner = { id: item.id, role: 'node' as const }
    const geometry = wardleyNodeGeometry(item)
    const children: T[] = []
    children.push(marks.shape({ id: wardleyMarkId(item.id), identity: false, owner, role: 'node', geometry: geometry.mark, paint: { fill: item.node.className === 'anchor' ? stroke : fill, stroke: nodeStroke, strokeWidth: String(style.nodeLineWidth) }, attributes: { data: { evolution: String(item.node.x), visibility: String(item.node.y), ...(item.node.sourceStrategy ? { strategy: item.node.sourceStrategy } : {}) } } }))
    if (geometry.inertia) children.push(marks.shape({ id: `${item.id}:inertia`, identity: false, role: 'node', owner, geometry: geometry.inertia, paint: { fill: 'none', stroke: nodeStroke, strokeWidth: String(style.nodeLineWidth) } }))
    if (item.leader) children.push(marks.shape({ id: `${item.id}:leader`, identity: false, role: 'node', owner, geometry: { kind: 'polyline', points: item.leader }, paint: { fill: 'none', stroke, strokeWidth: '1', opacity: '0.55' } }))
    children.push(text(item.label!, owner))
    parts.push(marks.group({ id: item.id, role: 'node', open: '<g>', close: '</g>', children: children.map(node => ({ node, indent: 2 })) }))
  }
  chart.labels.forEach(label => parts.push(text(label)))
  return drawingDocument(marks, 'wardley', chart, colors, resolved.renderOptions.transparent ?? false, parts)
}
export const lowerWardleyScene = sceneLowering<PositionedWardley>(lowerWardleyDrawing)
