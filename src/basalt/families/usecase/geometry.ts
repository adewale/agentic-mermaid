import { resolveNodeInlineStyle } from '../../../color-resolver.ts'
import { authoredNodeFontFamily } from '../../../shared/authored-font.ts'
import { ELK_PORT_SPACING } from '../../graph/place/setup.ts'
import { ARRIVAL_ANGLE_MARGIN } from '../../../layout/curved-face-band.ts'
import type { InternalStyleFace } from '../../../scene/style-registry.ts'
import { MAX_ARRIVAL_ANGLE } from '../../../shape-clipping.ts'
import { preparePixelText } from '../../../shared/prepared-text.ts'
import { resolveRenderStyle } from '../../../styles.ts'
import type { MermaidGraph, Point, PositionedEdge, PositionedNode, RenderOptions } from '../../../types.ts'
import { projectUsecaseGraph, usecaseNodeLabel } from '../../../usecase/graph.ts'
import type { PositionedUsecase, UsecaseBody } from '../../../usecase/types.ts'
import { actorEnvelopeSide, attachUsecaseActor, usecaseActorGlyph } from '../../../usecase/actor-geometry.ts'

/** Placement spreads two terminals on one face a third of the face from each
 * end, and route contracts may then move one of them to the face's middle.
 * In a left-right flow arrivals meet a use case on its flank, and an arrival
 * a third of the height from the flank's vertex meets an ellipse of
 * half-axes a and b at atan((a/b)·t/√(1-t²)) from its normal, t = 1/3. An
 * ellipse with two ports on a flank and a marked end is kept no flatter than
 * this ratio, so both seats meet it within the arrival angle, with 2° to
 * spare. Top and
 * bottom faces, which top-down flows use, hold arrivals better the flatter
 * the ellipse is, so those flows keep the label's own proportions until a
 * face's band cannot hold its ports. */
const FLANK_ASPECT = Math.tan((MAX_ARRIVAL_ANGLE - ARRIVAL_ANGLE_MARGIN) * Math.PI / 180) * Math.sqrt(8)

/** The ports placement gives `id` on its busiest flank (in a left-right
 * flow arrivals meet a use case on one flank and departures leave from the
 * other, each route at a port of its own), and whether any end at `id`
 * draws a marker, which must meet the ellipse within the arrival angle. */
function flankPorts(graph: MermaidGraph, id: string): { ports: number; marked: boolean } {
  const visible = graph.edges.filter(edge => edge.style !== 'invisible' && edge.source !== edge.target)
  return {
    ports: Math.max(visible.filter(edge => edge.target === id).length, visible.filter(edge => edge.source === id).length),
    marked: visible.some(edge => edge.target === id && edge.hasArrowEnd || edge.source === id && edge.hasArrowStart),
  }
}

/** The fraction of an ellipse's half-height, either side of its flank's
 * vertex, where a horizontal arrival meets it within the seating angle
 * (curved-face-band's band), for half-axes in the ratio a/b. */
function flankBand(ratio: number): number {
  const slope = Math.tan((MAX_ARRIVAL_ANGLE - ARRIVAL_ANGLE_MARGIN) * Math.PI / 180) / ratio
  return slope / Math.hypot(1, slope)
}

/** The ellipse for a use case in a left-right flow whose flank holds more
 * than two ports. Placement centres them ELK_PORT_SPACING apart, so all of
 * them lie in the flank's band (where they meet the ellipse within the
 * arrival angle) once the band spans (ports - 1) spacings; every later
 * producer that seats a marked end on the flank keeps to the same band
 * (curved-face-band). The ellipse is the smallest by area that does so,
 * whose half-axes are no flatter than `ratio`, that still inscribes the
 * padded label box (hw, hh), and that is no smaller than `least`. Lowering
 * the ratio widens the band faster than it grows the ellipse, so a crowded
 * flank mostly grows the height. */
function flankEllipse(hw: number, hh: number, ratio: number, least: { width: number; height: number }, ports: number): { width: number; height: number } {
  const need = (ports - 1) * ELK_PORT_SPACING + 1
  if (least.height * flankBand(least.width / least.height) >= need) return least
  let best: { width: number; height: number } | undefined
  for (let step = 0; step <= 200; step++) {
    const r = ratio - (ratio - 0.5) * step / 200
    const b = Math.max(Math.hypot(hw / r, hh), least.height / 2, need / 2 / flankBand(r))
    const size = { width: 2 * r * b, height: 2 * b }
    if (!best || size.width * size.height < best.width * best.height) best = size
  }
  return best!
}

/** The graph a Use Case diagram is placed as, with its prepared node labels
 * and the envelopes placement reserves: an actor's figure and caption, and a
 * use case's ellipse, kept no flatter than its flank ports allow. */
export function usecasePlacementInput(body: UsecaseBody, options: RenderOptions = {}, styleFace?: InternalStyleFace) {
  const graph = projectUsecaseGraph(body),
    style = resolveRenderStyle(options, undefined, styleFace),
    nodeSizes = new Map<string, { width: number; height: number; centrePorts?: boolean }>()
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
      // The padded label box stays inscribed: (hw/a)² + (hh/b)² = 1.
      const hw = block.width / 2 + style.nodePaddingX, hh = block.height / 2 + style.nodePaddingY
      const { ports, marked } = flankPorts(graph, node.id)
      if (body.direction !== 'LR' && body.direction !== 'RL') {
        // A top or bottom face is a flank turned on its side: while its band
        // holds the ports placement spreads over it, the label's proportions
        // stay; past that the ports are centred and the ellipse grows, mostly
        // in width, until the band holds them at ELK_PORT_SPACING.
        const need = (ports - 1) * ELK_PORT_SPACING + 1
        if (!marked || ports <= 2 || width * flankBand(height / width) >= need) {
          nodeSizes.set(node.id, { width, height })
          continue
        }
        const turned = flankEllipse(hh, hw, height / width, { width: height, height: width }, ports)
        nodeSizes.set(node.id, { width: turned.height, height: turned.width, centrePorts: true })
        continue
      }
      if (!marked || ports < 2) {
        nodeSizes.set(node.id, { width, height })
        continue
      }
      // Placement spreads two ports on one flank a third of its height from
      // each end; an ellipse no flatter than FLANK_ASPECT holds both in its
      // band. More ports are centred, in an ellipse whose band holds them.
      let size = { width, height }, ratio = width / height
      if (ratio > FLANK_ASPECT) {
        const b = Math.hypot(hw / FLANK_ASPECT, hh)
        size = { width: 2 * FLANK_ASPECT * b, height: 2 * b }
        ratio = FLANK_ASPECT
      }
      nodeSizes.set(node.id, ports > 2 ? { ...flankEllipse(hw, hh, ratio, size, ports), centrePorts: true } : size)
    }
  }
  return { graph, style, nodeSizes }
}

/** The family's final contacts on placed geometry: ellipse ends meet the
 * actual ellipse rather than its bounding box, and actor ends attach to the
 * open figure's stroke ports. Nodes and edges are new objects; placement
 * route certificates describe the rectangular envelopes, so they are dropped. */
export function finishUsecaseGeometry<Node extends PositionedNode, Edge extends PositionedEdge>(body: UsecaseBody, style: ReturnType<typeof resolveRenderStyle>, positioned: { readonly nodes: readonly Node[]; readonly edges: readonly Edge[] }) {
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
  return { nodes, edges, actors, actorAttachments }
}
