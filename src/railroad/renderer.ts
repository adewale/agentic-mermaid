import { inkOnNodeFill } from '../color-resolver.ts'
import { generatedIds } from '../shared/generated-identity.ts'
import { drawingDocument, drawingDocumentOpen } from '../shared/scene-document.ts'
import { sceneLowering, type DrawingDocument, type DrawingFactory } from '../scene/drawing.ts'
import { diagramTitleFields, resolveRenderStyle } from '../styles.ts'
import type { RenderContext } from '../types.ts'
import type { PositionedRailroad } from './layout.ts'
import { formatSvgNumber } from '../shared/svg-number.ts'

export function lowerRailroadDrawing<T>(marks: DrawingFactory<T>, { positioned: chart, colors, resolved }: RenderContext<PositionedRailroad>): DrawingDocument<T> {
  const style = resolveRenderStyle(resolved.renderOptions, undefined, resolved.styleFace), parts: T[] = [drawingDocumentOpen(marks, chart, colors, resolved.renderOptions.transparent ?? false)]
  const nodeFill = style.nodeFillColor ?? 'var(--_node-fill)',
    text = style.nodeTextColor ?? 'var(--_text)',
    nodeInk = inkOnNodeFill(undefined, colors, style.nodeTextColor === undefined ? nodeFill : undefined)(text)
  const tracksByRule = new Map<string, PositionedRailroad['tracks']>(), labelsByRule = new Map<string, PositionedRailroad['labels']>()
  for (const track of chart.tracks) { const siblings = tracksByRule.get(track.ruleId) ?? []; siblings.push(track); tracksByRule.set(track.ruleId, siblings) }
  for (const label of chart.labels) { const siblings = labelsByRule.get(label.ruleId) ?? []; siblings.push(label); labelsByRule.set(label.ruleId, siblings) }
  if (chart.title) parts.push(marks.text(diagramTitleFields(chart.title, style, generatedIds(chart.rules.map(rule => rule.id)))))
  for (const rule of chart.rules) {
    const children: T[] = []
    children.push(marks.text({ id: `label:${rule.id}`, role: 'label', owner: { id: rule.id, role: 'group' }, text: rule.name.text, block: rule.name,
      x: rule.x, y: rule.y + rule.name.height / 2, fontSize: rule.name.fontSize, fontWeight: rule.name.fontWeight, anchor: 'start', paint: { fill: style.groupTextColor ?? 'var(--_text)' } }))
    // These are one production's decorative rails, not authored graph edges.
    // Independent path moves preserve every branch. The enclosing production
    // owns this artwork; no graph relation, hit route or endpoint is invented.
    const tracks = tracksByRule.get(rule.id) ?? []
    if (tracks.length) children.push(marks.shape({ id: `rails:${rule.id}`, role: 'group', identity: false, owner: { id: rule.id, role: 'group' },
      geometry: { kind: 'path', d: tracks.map(track => track.points.map((point, index) => `${index ? 'L' : 'M'}${formatSvgNumber(point.x)} ${formatSvgNumber(point.y)}`).join(' ')).join(' ') },
      paint: { fill: 'none', stroke: style.edgeStrokeColor ?? 'var(--_line)', strokeWidth: String(style.lineWidth) } }))
    // A predicate's or exception's frame and stem are dashed: what they enclose is tested,
    // never travelled.
    for (const frame of chart.frames.filter(frame => frame.ruleId === rule.id)) {
      const n = formatSvgNumber, x1 = frame.x + frame.width, y1 = frame.y + frame.height
      children.push(marks.shape({ id: `frame:${frame.id}`, role: 'group', identity: false, owner: { id: rule.id, role: 'group' },
        geometry: { kind: 'path', d: `M${n(frame.tap.x)} ${n(frame.tap.y)} L${n(frame.tap.x)} ${n(frame.y)} M${n(frame.x)} ${n(frame.y)} L${n(x1)} ${n(frame.y)} L${n(x1)} ${n(y1)} L${n(frame.x)} ${n(y1)} Z` },
        paint: { fill: 'none', stroke: style.edgeStrokeColor ?? 'var(--_line)', strokeWidth: String(style.lineWidth), strokeDasharray: '6 4' } }))
    }
    for (const label of labelsByRule.get(rule.id) ?? []) {
      if (label.kind !== 'annotation') children.push(marks.shape({ id: label.id, role: 'node', owner: { id: rule.id, role: 'group' },
        geometry: { kind: 'rect', x: label.x, y: label.y, width: label.width, height: label.height, rx: label.kind === 'terminal' ? label.height / 2 : style.cornerRadius ?? 3 },
        paint: { fill: nodeFill, stroke: style.nodeBorderColor ?? 'var(--_node-stroke)', strokeWidth: String(style.nodeLineWidth) } }))
      children.push(marks.text({ id: `label:${label.id}`, role: 'label', owner: { id: label.kind === 'annotation' ? rule.id : label.id, role: label.kind === 'annotation' ? 'group' : 'node' }, text: label.block.text, block: label.block,
        x: label.x + label.width / 2, y: label.y + label.height / 2, fontSize: label.block.fontSize, fontWeight: label.block.fontWeight, anchor: 'middle', paint: { fill: label.kind === 'annotation' ? style.edgeTextColor ?? 'var(--_text)' : nodeInk } }))
    }
    parts.push(marks.group({ id: rule.id, role: 'group', open: '<g>', close: '</g>', children: children.map(node => ({ node, indent: 2 })) }))
  }
  return drawingDocument(marks, 'railroad', chart, colors, resolved.renderOptions.transparent ?? false, parts)
}
export const lowerRailroadScene = sceneLowering<PositionedRailroad>(lowerRailroadDrawing)
