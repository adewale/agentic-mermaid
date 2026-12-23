import { projectGraphFields, projectedNodeLabelPoint, type GraphProjectionRead, type GraphProjectionSink } from '../../agent/layout-to-rendered.ts'
import { toFinite } from '../../agent/types.ts'
import { assessFamilyLayoutRead, isBox, type FamilyRubricViolation } from '../../family-rubric.ts'
import { calculatePathMidpoint } from '../../layout/geometry.ts'
import { projectionFromEntries, retainedLabelBounds } from '../../positioned-views/label-geometry.ts'

interface Rect { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
const objectSink: GraphProjectionSink<unknown> = { value: value => value, record: fields => projectionFromEntries(fields), list: values => values }

/** The final family check read straight from the projection's own source
 * accessors, without encoding a field tree. Each value is the one the
 * normalized projection (`projectGraphFields`) would write: the same
 * accessors, label rules and finite checks, visited in the same order, so a
 * non-finite value throws the same error before any assessment. Edge
 * identities are named only when a finding reports an edge; they come from
 * the projection itself. */
export function prepareFinalProjectionCheck<Node, Edge, Group>(read: GraphProjectionRead<Node, Edge, Group>): (family: 'flowchart' | 'state' | 'swimlane') => FamilyRubricViolation[] {
  const nodes = read.nodes(), frames = nodes.map(read.nodeFrame), nodeRects: Rect[] = [], nodeLabels: (Rect | undefined)[] = []
  for (const [at, node] of nodes.entries()) {
    const point = projectedNodeLabelPoint(read, node), frame = frames[at]!
    nodeRects.push({ x: toFinite(frame.x), y: toFinite(frame.y), w: toFinite(frame.width), h: toFinite(frame.height) })
    nodeLabels.push(retainedLabelBounds(read.nodeBlock(node), point.x, point.y))
  }
  const edges = read.edges(), paths: (readonly { x: number; y: number }[])[] = [], edgeLabels: (Rect | undefined)[] = []
  for (const edge of edges) {
    const metadata = read.edge(edge), points = read.points(edge), position = metadata.label ? (read.anchor(edge) ?? calculatePathMidpoint(points)) : undefined
    for (const point of points) { toFinite(point.x); toFinite(point.y) }
    paths.push(points)
    edgeLabels.push(metadata.label && position ? (toFinite(position.x), toFinite(position.y), retainedLabelBounds(read.edgeBlock(edge), position.x, position.y)) : undefined)
  }
  const groupIds: string[] = [], groupRects: Rect[] = [], parents: (string | undefined)[] = [], members: string[][] = []
  const contains = (frame: { x: number; y: number; width: number; height: number }, node: number): boolean => frames[node]!.x >= frame.x - .5 && frames[node]!.y >= frame.y - .5
    && frames[node]!.x + frames[node]!.width <= frame.x + frame.width + .5 && frames[node]!.y + frames[node]!.height <= frame.y + frame.height + .5
  const visit = (group: Group, parentId?: string): void => {
    const authored = read.members(group) ? new Set(read.members(group)) : undefined, frame = read.groupFrame(group), children = read.children(group).map(read.groupFrame)
    const ids: string[] = []
    for (const [at, node] of nodes.entries()) if (authored ? authored.has(read.nodeId(node)) : contains(frame, at) && !children.some(child => contains(child, at))) ids.push(read.nodeId(node))
    groupIds.push(read.groupId(group)); groupRects.push({ x: toFinite(frame.x), y: toFinite(frame.y), w: toFinite(frame.width), h: toFinite(frame.height) })
    members.push(ids); parents.push(parentId)
    const header = read.headerHeight(group)
    if (!read.concurrency(group) && header !== undefined && header > 0) toFinite(header)
    for (const child of read.children(group)) visit(child, read.groupId(group))
  }
  for (const group of read.groups()) visit(group)
  const width = toFinite(read.width()), height = toFinite(read.height())
  const nodeIndices = nodes.map((_, at) => at), edgeIndices = edges.map((_, at) => at), groupIndices = groupIds.map((_, at) => at)
  let edgeIds: readonly string[] | undefined
  const edgeId = (at: number): string => (edgeIds ??= (projectGraphFields(read, objectSink) as { edges: { id: string }[] }).edges.map(edge => edge.id))[at]!
  return family => assessFamilyLayoutRead<number, number, number, never>({
    nodes: () => nodeIndices, edges: () => edgeIndices, groups: () => groupIndices, labels: () => [],
    kind: () => family, width: () => width, height: () => height,
    nodeId: at => read.nodeId(nodes[at]!), nodeRect: at => nodeRects[at]!, nodeLabelBounds: at => nodeLabels[at], nodeLabelVisibility: () => undefined,
    nodeIsBox: at => isBox({ shape: read.nodeShape(nodes[at]!) }), edgeId, edgeLabelBounds: at => edgeLabels[at],
    *points(at) { for (const point of paths[at]!) yield [point.x, point.y] },
    labelId: () => '', labelBounds: () => undefined, labelVisibility: () => undefined,
    groupId: at => groupIds[at]!, groupRect: at => groupRects[at]!, parent: at => parents[at], members: at => members[at]!,
  }).violations
}
