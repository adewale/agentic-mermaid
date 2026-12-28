import type { PositionedArchitectureDiagram, PositionedArchitectureGroup, PositionedArchitectureEdge, PositionedArchitectureService, PositionedArchitectureJunction } from '../../../architecture/types.ts'
import { assessFamilyLayoutRead } from '../../../family-rubric.ts'
import { f, retainedLabelBounds } from '../../../positioned-views/geometry.ts'

// Preserve the public projection's rounding and authored order. The hard
// checks need neither the output objects nor per-path debug certificates.
export function checkArchitectureRows(drawing: PositionedArchitectureDiagram) {
  type Node = PositionedArchitectureService | PositionedArchitectureJunction
  const nodes: Node[] = [...drawing.services, ...drawing.junctions]
  const groups: PositionedArchitectureGroup[] = []
  const members = new Map<string, string[]>()
  const visit = (g: PositionedArchitectureGroup) => {
    groups.push(g)
    members.set(g.id, [])
    g.children.forEach(visit)
  }
  drawing.groups.forEach(visit)
  for (const node of nodes) if (node.parentId !== undefined) members.get(node.parentId)?.push(node.id)
  const rect = (n: Node | PositionedArchitectureGroup) => ({ x: f(n.x), y: f(n.y), w: f(n.width), h: f(n.height) })
  // The pairwise overlap test revisits each box. Quantize only once.
  const boxes = new Map(nodes.map(node => [node, rect(node)]))
  return assessFamilyLayoutRead<Node, PositionedArchitectureEdge, PositionedArchitectureGroup, never>({
    nodes: () => nodes, edges: () => drawing.edges, groups: () => groups, labels: () => [],
    width: () => f(drawing.width), height: () => f(drawing.height), kind: () => 'architecture',
    nodeId: node => node.id, nodeRect: node => boxes.get(node)!,
    nodeIsBox: node => 'label' in node, nodeLabelVisibility: () => undefined,
    nodeLabelBounds: node => 'label' in node && node.labelPosition
      ? retainedLabelBounds(node.labelBlock, node.labelPosition.x, node.labelPosition.y, 'start') : undefined,
    edgeId: edge => `edge#${drawing.edges.indexOf(edge)}:${edge.source.id}->${edge.target.id}`,
    edgeLabelBounds: edge => edge.label && edge.labelPosition ? retainedLabelBounds(edge.labelBlock, edge.labelPosition.x, edge.labelPosition.y) : undefined,
    *points(edge) { for (const point of edge.points) yield [f(point.x), f(point.y)] },
    labelId: label => label, labelBounds: () => undefined, labelVisibility: () => undefined,
    groupId: group => group.id, groupRect: rect, parent: group => group.parentId,
    members: group => members.get(group.id)!,
  }).violations
}
