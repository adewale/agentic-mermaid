import { resolveEdgeInlineStyle, resolveNodeInlineStyle } from '../color-resolver.ts'
import { authoredNodeFontFamily } from '../shared/authored-font.ts'
import { layoutGraphSync } from '../layout-engine.ts'
import { assignTerminals } from '../layout/terminal-assignment.ts'
import type { InternalStyleFace } from '../scene/style-registry.ts'
import { MAX_ARRIVAL_ANGLE } from '../shape-clipping.ts'
import { preparePixelText } from '../shared/prepared-text.ts'
import { resolveRenderStyle } from '../styles.ts'
import type { MermaidGraph, Point, PositionedEdge, RenderOptions } from '../types.ts'
import { projectUsecaseGraph, usecaseNodeLabel } from './graph.ts'
import type { PositionedUsecase, UsecaseBody } from './types.ts'
import { actorEnvelopeSide, attachUsecaseActor, usecaseActorGlyph } from './actor-geometry.ts'

/** Placement spreads two terminals on one face a third of the face from each
 * end, and route contracts may then move one of them to the face's middle.
 * In a left-right flow arrivals meet a use case on its flank, and an arrival
 * a third of the height from the flank's vertex meets an ellipse of
 * half-axes a and b at atan((a/b)·t/√(1-t²)) from its normal, t = 1/3. An
 * ellipse holding two distinct terminals is kept no flatter than this ratio,
 * so both seats meet it within the arrival angle, with 2° to spare. Top and
 * bottom faces, which top-down flows use, hold arrivals better the flatter
 * the ellipse is, so those flows keep the label's own proportions. */
const FLANK_ASPECT = Math.tan((MAX_ARRIVAL_ANGLE - 2) * Math.PI / 180) * Math.sqrt(8)

/** How many terminals the ends marked on `id` need: ends that may share one
 * (terminal-assignment's rule) count once. */
function distinctTerminals(graph: MermaidGraph, id: string): number {
  const ends = graph.edges.flatMap((edge, index) => {
    const end = edge.target === id && edge.hasArrowEnd ? 'end' as const : edge.source === id && edge.hasArrowStart ? 'start' as const : undefined
    const inlineStyle = resolveEdgeInlineStyle(index, graph), classes = graph.classAssignments.get(edge.id ?? '')?.split(/\s+/).filter(Boolean)
    return end ? [{ end, edge: { ...edge, points: [], ...(inlineStyle ? { inlineStyle } : {}), ...(classes?.length ? { classNames: classes } : {}) } as PositionedEdge }] : []
  })
  const assignment = assignTerminals(ends.map(end => end.edge)), sets: Array<typeof ends> = []
  for (const end of ends) {
    const home = sets.find(members => members.every(member => member.end === end.end && assignment.shares(member.edge, end.edge, end.end)))
    if (home) home.push(end)
    else sets.push([end])
  }
  return sets.length
}

/** Orthogonal graph placement reserves the family envelopes. The final
 * contacts below belong to the actual ellipse, rather than its bounding box. */
export function layoutUsecaseDiagram(body: UsecaseBody, options: RenderOptions = {}, styleFace?: InternalStyleFace, title?: string): PositionedUsecase {
  const graph = projectUsecaseGraph(body),
    style = resolveRenderStyle(options, undefined, styleFace),
    nodeSizes = new Map<string, { width: number; height: number }>()
  for (const node of body.nodes) {
    const localFont = authoredNodeFontFamily(resolveNodeInlineStyle(node.id, graph)?.['font-family'])
    const block = preparePixelText(usecaseNodeLabel(node, true), { fontSize: style.nodeLabelFontSize, fontWeight: style.nodeLabelFontWeight, maxWidth: 240, display: node.labelType === 'markdown' ? 'formatted' : 'literal', letterSpacing: style.nodeLetterSpacing, transform: style.nodeTextTransform, fontFamily: localFont ?? options.font })
    graph.nodes.get(node.id)!.labelBlock = block
    if (node.kind === 'actor') {
      const icon = node.icon ? preparePixelText(`[${node.icon}]`, { fontSize: Math.min(10, style.nodeLabelFontSize), fontWeight: style.nodeLabelFontWeight, display: 'literal' }) : undefined
      nodeSizes.set(node.id, { width: Math.max(70, block.width + style.nodePaddingX * 2, (icon?.width ?? 0) + style.nodePaddingX * 2), height: block.height + (icon ? 76 : 60) + style.nodePaddingY * 2 })
    } else if (node.shape === 'ellipse') {
      graph.nodes.get(node.id)!.shape = 'ellipse'
      const width = Math.max(80, block.width * 1.5 + style.nodePaddingX * 2), height = Math.max(48, block.height * 1.5 + style.nodePaddingY * 2)
      if ((body.direction === 'LR' || body.direction === 'RL') && width / height > FLANK_ASPECT && distinctTerminals(graph, node.id) >= 2) {
        // The padded label box stays inscribed: (hw/a)² + (hh/b)² = 1.
        const hw = block.width / 2 + style.nodePaddingX, hh = block.height / 2 + style.nodePaddingY, b = Math.hypot(hw / FLANK_ASPECT, hh)
        nodeSizes.set(node.id, { width: 2 * FLANK_ASPECT * b, height: 2 * b })
      } else nodeSizes.set(node.id, { width, height })
    }
  }
  const { certification: _placementCertificate, ...positioned } = layoutGraphSync(graph, { ...options, styleFace, nodeSizes, diagramTitle: body.title ?? title })
  const ellipses = new Set(body.nodes.filter(node => node.kind === 'usecase' && node.shape === 'ellipse').map(node => node.id))
  const byId = new Map(positioned.nodes.map(node => [node.id, node]))
  const actors = new Map(body.nodes.filter(node => node.kind === 'actor').map(node => [node.id, usecaseActorGlyph(byId.get(node.id)!, style.nodePaddingY, style.nodeLineWidth)]))
  const actorAttachments: PositionedUsecase['actorAttachments'] = new Map()
  const contact = (id: string, endpoint: Point, adjacent: Point) => {
    const node = byId.get(id)
    if (!node || !ellipses.has(id)) return endpoint
    const cx = node.x + node.width / 2,
      cy = node.y + node.height / 2,
      rx = node.width / 2,
      ry = node.height / 2
    if (Math.abs(endpoint.y - adjacent.y) < 0.01) {
      const dy = Math.max(-1, Math.min(1, (endpoint.y - cy) / ry))
      return { x: cx + (endpoint.x >= cx ? 1 : -1) * rx * Math.sqrt(Math.max(0, 1 - dy * dy)), y: endpoint.y }
    }
    const dx = Math.max(-1, Math.min(1, (endpoint.x - cx) / rx))
    return { x: endpoint.x, y: cy + (endpoint.y >= cy ? 1 : -1) * ry * Math.sqrt(Math.max(0, 1 - dx * dx)) }
  }
  // The finished layout is immutable: the family's contacts and silhouettes
  // are drawn on new nodes and edges.
  const nodes = positioned.nodes.map(node => ellipses.has(node.id) ? { ...node, shape: 'ellipse' as const } : node)
  // Placement certificates describe the rectangular envelopes, and cannot
  // certify this family's final ellipse and actor silhouettes.
  const edges = positioned.edges.map(({ routeCertificate: _placementRoute, ...edge }) => {
    const points = edge.points.map(point => ({ ...point }))
    if (points.length >= 2) {
      points[0] = contact(edge.source, points[0]!, points[1]!)
      points[points.length - 1] = contact(edge.target, points.at(-1)!, points.at(-2)!)
    }
    return { ...edge, points }
  })
  const actorEnds = edges.flatMap(edge => ([['start', edge.source, edge.points[0]], ['end', edge.target, edge.points.at(-1)]] as const).flatMap(([end, id, point]) => {
    const node = byId.get(id)
    return node && point && actors.has(id) ? [{ edge, end, node, side: actorEnvelopeSide(node, point) }] : []
  }))
  const totals = new Map<string, number>(), used = new Map<string, number>()
  for (const end of actorEnds) { const key = `${end.node.id}\0${end.side}`; totals.set(key, (totals.get(key) ?? 0) + 1) }
  // Slots on an actor's east or west side are taken top to bottom in the
  // order the routes arrive, so their adapters do not cross.
  const order = actorEnds.map((end, index) => ({ end, index, y: end.side === 'E' || end.side === 'W' ? (end.end === 'start' ? end.edge.points[0] : end.edge.points.at(-1))!.y : Number.NaN }))
  order.sort((a, b) => Number.isNaN(a.y) || Number.isNaN(b.y) ? Number(Number.isNaN(a.y)) - Number(Number.isNaN(b.y)) || a.index - b.index : a.y - b.y || a.index - b.index)
  for (const { end } of order) {
    const key = `${end.node.id}\0${end.side}`, index = used.get(key) ?? 0
    used.set(key, index + 1)
    const attached = attachUsecaseActor(end.node, actors.get(end.node.id)!, end.edge.points, end.end === 'start', end.side, index, totals.get(key)!)
    end.edge.points = attached.points
    const attachments = actorAttachments.get(end.edge.id!) ?? {}
    attachments[end.end] = attached.attachment
    actorAttachments.set(end.edge.id!, attachments)
  }
  return { ...positioned, nodes, edges, body, actors, actorAttachments }
}
