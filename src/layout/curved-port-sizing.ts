// Curved flowchart nodes sized to seat their marked ends by construction.
//
// A marked end on a curved face (circle, ellipse, stadium, cylinder cap)
// must meet the outline within the arrival angle, so it lies in the face's
// band (curved-face-band). ELK spreads a face's ports evenly over it, where
// the outer ones of many meet a curve too steeply. A face whose spread
// leaves a marked end outside its band has its ports centred instead, a
// pitch apart, and the node grows (keeping its proportions) until the band
// holds them. The pitch is the room ELK's spread gave each end on the unsized
// face, and never less than ELK_PORT_SPACING or the breadth of the markers
// the look draws: neighbouring arrowheads stay as far apart as they were and
// their paint (which certification checks) never meets. Later passes keep
// that pitch (port-lanes). ELK still chooses each port's face and order, and a
// face whose spread already fits keeps it.

import type { MermaidGraph, MermaidSubgraph, PositionedNode } from '../types.ts'
import type { ResolvedRenderStyle } from '../styles.ts'
import { resolveLabelContent } from '../shared/display-text.ts'
import { estimateNodeSize } from './graph-measurement.ts'
import { curvedFaceBand } from './curved-face-band.ts'
import { shapeRoutingProfile } from '../shape-outline.ts'
import { graphEdgeMarkerPaintRegions } from '../graph-connectors.ts'
import { resolveEdgeInlineStyle } from '../color-resolver.ts'
import { classifyRoutes } from './route-classification.ts'

/** ELK's port spacing (ELK_PORT_SPACING in basalt/graph/place/setup.ts). */
const PORT_SPACING = 10

/** ELK's spread is only nominally even (route clearances shift ports along
 * a face), so a spread end is taken to fit only this far inside the band. */
const SPREAD_MARGIN = PORT_SPACING / 2

export type CurvedPortSize = { width: number; height: number; centreFaces: ReadonlyArray<'N' | 'E' | 'S' | 'W'>; portSpacing: number }

export function curvedPortSizes(graph: MermaidGraph, style: ResolvedRenderStyle): Map<string, CurvedPortSize> {
  const sizes = new Map<string, CurvedPortSize>()
  const classes = classifyRoutes(graph)
  const visible = graph.edges.flatMap((edge, index) => edge.style !== 'invisible' && edge.source !== edge.target ? [{ edge, back: classes[index] === 'feedback' }] : [])
  // The breadth across its run of the marker an end draws, as painted on a
  // straight level run (0 for an unmarked end).
  const breadth = (edge: MermaidGraph['edges'][number], start: boolean): number => {
    if (!(start ? edge.hasArrowStart : edge.hasArrowEnd)) return 0
    const painted = { ...edge, curve: undefined, points: [{ x: 0, y: 0 }, { x: 100, y: 0 }], inlineStyle: resolveEdgeInlineStyle(graph.edges.indexOf(edge), graph) }
    const bounds = graphEdgeMarkerPaintRegions(painted, { ...style, edgeBendRadius: 0 }).find(region => region.position === (start ? 'start' : 'end'))?.bounds
    return bounds && Number.isFinite(bounds.bottom - bounds.y) ? bounds.bottom - bounds.y : 0
  }
  // Neighbouring ends on a face sit a pitch apart: ELK's spacing, or a
  // marker's breadth and a pixel where markers are wider.
  type End = { edge: MermaidGraph['edges'][number]; start: boolean }
  const pitchOf = (ends: readonly End[]): number =>
    Math.max(PORT_SPACING, ...ends.map(end => breadth(end.edge, end.start) + 1))
  // A link runs between the faces of its ends that look at each other: a
  // forward one leaves by the face the flow leaves by and enters by the face
  // it enters by, and a link against the flow the other way round.
  const [entry, exit] = ({ LR: ['W', 'E'], RL: ['E', 'W'], TB: ['N', 'S'], TD: ['N', 'S'], BT: ['S', 'N'] } as const)[graph.direction] ?? ['N', 'S']
  // A grouped node's routes from outside its group reach it through the
  // group's hierarchical ports, which ELK seats on its own terms: a centred
  // port there can be turned onto a flank, under the group's title (pele#3).
  const grouped = new Set<string>()
  const collect = (group: MermaidSubgraph) => { for (const id of group.nodeIds) grouped.add(id); group.children.forEach(collect) }
  graph.subgraphs.forEach(collect)
  for (const [id, node] of graph.nodes) {
    if (grouped.has(id)) continue
    const ends = (face: 'entry' | 'exit'): End[] => visible.flatMap(({ edge, back }) =>
      [edge.target === id && (face === 'entry') !== back ? { edge, start: false } : undefined, edge.source === id && (face === 'exit') !== back ? { edge, start: true } : undefined].filter(end => end !== undefined))
    const marked = (list: readonly End[]) => list.some(end => end.start ? end.edge.hasArrowStart : end.edge.hasArrowEnd)
    const faces = ([[entry, ends('entry')], [exit, ends('exit')]] as const)
      .map(([side, list]) => ({ side, ports: list.length, marked: marked(list), pitch: pitchOf(list) }))
      .filter(face => face.marked && face.ports >= 2)
    if (faces.length === 0) continue
    const base = estimateNodeSize(id, resolveLabelContent(node.label, node.labelContent), node.shape, style, graph.direction, undefined, node.labelBlock, node.imageFrame, node.semanticShape)
    const at = (scale: number): PositionedNode => ({ id, label: '', shape: node.shape, semanticShape: node.semanticShape, x: 0, y: 0, width: base.width * scale, height: base.height * scale } as PositionedNode)
    const kind = shapeRoutingProfile(at(1)).boundary.kind
    if (kind !== 'ellipse' && kind !== 'stadium' && kind !== 'cylinder') continue
    // ELK spreads a face's k ports evenly, the outer ones 1/(k+1) of the
    // face from its corners. A face whose spread already lies in the band
    // keeps it; the others centre their ports ELK_PORT_SPACING apart.
    const spreadFits = (scale: number, side: 'N' | 'E' | 'S' | 'W', ports: number): boolean => {
      const band = curvedFaceBand(at(scale), side)
      if (!band) return true
      const length = side === 'N' || side === 'S' ? base.width * scale : base.height * scale
      return band[0] + SPREAD_MARGIN <= length / (ports + 1) && band[1] - SPREAD_MARGIN >= length * ports / (ports + 1)
    }
    // Centred ends keep at least the room ELK's spread gave them, so no two
    // arrowheads are drawn closer than they were.
    const centred = faces.filter(face => !spreadFits(1, face.side, face.ports)).map(face => ({ ...face, pitch: Math.max(face.pitch, (face.side === 'N' || face.side === 'S' ? base.width : base.height) / (face.ports + 1)) }))
    if (centred.length === 0) continue
    // A cylinder's flanks are straight: only its caps make an angle claim.
    if (kind === 'cylinder' && (entry === 'W' || entry === 'E')) continue
    // A mark drawn at one size within its box (a junction dot, a start or
    // stop circle) gains no band as the box grows: its size is its meaning.
    const span = (scale: number) => Math.min(...centred.map(({ side }) => { const band = curvedFaceBand(at(scale), side); return band ? band[1] - band[0] : Infinity }))
    if (!(span(2) > 1.5 * span(1))) continue
    const holds = (scale: number) => centred.every(({ side, ports, pitch }) => {
      const band = curvedFaceBand(at(scale), side)
      return !band || band[1] - band[0] >= (ports - 1) * pitch + 1
    })
    let scale = 1
    while (!holds(scale) && scale < 8) scale += 0.05
    sizes.set(id, { width: base.width * scale, height: base.height * scale, centreFaces: centred.map(face => face.side), portSpacing: Math.max(...centred.map(face => face.pitch)) })
  }
  return sizes
}

