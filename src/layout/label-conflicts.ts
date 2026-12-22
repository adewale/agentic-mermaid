import { positionedCaptionAccess, type CaptionGeometry } from './caption-geometry.ts'
import type { Point, PositionedEdge, PositionedNode, PositionedGroup } from '../types.ts'
import type { RenderedLayout } from '../agent/types.ts'
import { LABEL_PILL_PADDING, LABEL_INTERIOR_TOLERANCE as INTERIOR_TOLERANCE, segmentEntersLabelRectangle, labelRectangle } from '../shared/edge-label-geometry.ts'
import { ownsLayoutRouteInputs } from './route-marker-clearance.ts'
import { calculatePathMidpoint } from './geometry.ts'
import { rectangleFromSize, type Rectangle } from '../shared/rectangle.ts'

export interface LabelConflictCounts {
  total: number
  labelLabel: number
  labelNode: number
  labelEdge: number
  /** Group frames whose title band the label covers or whose painted outline
   *  passes through it. */
  labelGroup: number
}

type Graph = { nodes: readonly PositionedNode[]; edges: readonly PositionedEdge[]; groups?: readonly PositionedGroup[] }
type Style = Parameters<typeof labelRectangle>[1]
type Label = { edgeIndex: number; pill: Rectangle }
type Route = { points: readonly Point[]; hidden: boolean }
/** A group as painted: its frame (when it draws one) and the title band the
 *  producer reserved at its top. */
type Frame = { box: Rectangle; header: number; outline: boolean }

function emptyCounts(): LabelConflictCounts {
  return { total: 0, labelLabel: 0, labelNode: 0, labelEdge: 0, labelGroup: 0 }
}

// A physical tolerance, independent of segment length. Touching boundaries and
// subpixel grazes do not make a label unreadable.

function overlappingInteriors(a: Rectangle, b: Rectangle): boolean {
  return Math.min(a.right, b.right) - Math.max(a.x, b.x) > INTERIOR_TOLERANCE &&
    Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y) > INTERIOR_TOLERANCE
}

/**
 * Count conflicting label/obstacle pairs, using the rendered eight-pixel pill
 * padding and retained text metrics. A minimum clearance of zero hides extra
 * collisions; these counts continue to distinguish candidates after the first.
 *
 * Each other label, node, or visible route counts once. Own routes are excluded
 * because their pill intentionally masks them. Invisible links still render
 * their labels, but their shafts are not obstacles. A bundle certificate or
 * matching text does not establish shared label ownership: positioned edges
 * currently retain no contract authorizing one label to stand for another.
 */
export function measureLabelConflicts(
  positioned: Graph,
  style: Style,
  involved?: ReadonlySet<number>,
): LabelConflictCounts {
  const labels = positionedLabels(positioned.edges, style)
  if (labels.length === 0) return emptyCounts()
  return countLabelConflicts(
    labels,
    positioned.nodes.map(node => rectangleFromSize(node.x, node.y, node.width, node.height)),
    positioned.edges.map(edge => ({ points: edge.points, hidden: edge.style === 'invisible' })),
    involved,
    positionedFrames(positioned.groups ?? []),
  )
}

export function measureLabelGeometryConflicts<Node, Edge, Group>(access: CaptionGeometry<Node, Edge, Group>, style: Style, involved?: ReadonlySet<number>): LabelConflictCounts {
  const labels = access.edges.flatMap((edge, edgeIndex) => { const pill = captionGeometryPill(access, edge, style); return pill ? [{ edgeIndex, pill }] : [] })
  if (labels.length === 0) return emptyCounts()
  return countLabelConflicts(labels,
    access.nodes.map(node => { const box = access.shape(node); return rectangleFromSize(box.x, box.y, box.width, box.height) }),
    access.edges.map(edge => ({ points: access.points(edge), hidden: access.edge(edge).style === 'invisible' })), involved,
    geometryFrames(access.groups, group => access.group(group), group => access.children(group)))
}

function captionGeometryPill<Node, Edge, Group>(access: CaptionGeometry<Node, Edge, Group>, edge: Edge, style: Style): Rectangle | null {
  const data = access.edge(edge)
  if (!data.label) return null
  return labelRectangle({ ...data, labelPosition: access.label(edge) ?? calculatePathMidpoint(access.points(edge)) }, style)
}

function positionedPill(edge: PositionedEdge, style: Style): Rectangle | null {
  if (!edge.label) return null
  return labelRectangle(edge.labelPosition ? edge : { ...edge, labelPosition: calculatePathMidpoint(edge.points) }, style)
}

function positionedLabels(edges: readonly PositionedEdge[], style: Style): Label[] {
  return edges.flatMap((edge, edgeIndex) => {
    const pill = positionedPill(edge, style)
    return pill ? [{ edgeIndex, pill }] : []
  })
}

function entersPill(points: readonly Point[], pill: Rectangle): boolean {
  for (let segment = 1; segment < points.length; segment++) {
    if (segmentEntersLabelRectangle(points[segment - 1]!, points[segment]!, pill)) return true
  }
  return false
}

/** One layout seat search. Only the subject's anchor can change until it
 * returns. A peer pill over the subject's route counts on EVERY trial, even
 * though that pair is fixed. The opposite direction follows the moving pill.
 * Build on the first admitted trial, never across a reroute or another seat. */
export function movingCaptionScore(edge: PositionedEdge, graph: Graph, style: Style) {
  return movingCaptionGeometryScore(positionedCaptionAccess(graph, style), edge, style)
}

export function movingCaptionGeometryScore<Node, Edge, Group>(access: CaptionGeometry<Node, Edge, Group>, edge: Edge, style: Style) {
  if (!access.ownsInputs() || !access.edges.includes(edge)) return undefined
  const prepare = () => {
    const peers: Rectangle[] = [], routes: (readonly Point[])[] = []
    let fixed = 0
    for (const other of access.edges) {
      if (other === edge) continue
      if (access.edge(other).style !== 'invisible') routes.push(access.points(other))
      const pill = captionGeometryPill(access, other, style)
      if (!pill) continue
      peers.push(pill)
      if (access.edge(edge).style !== 'invisible' && entersPill(access.points(edge), pill)) fixed++
    }
    const nodes = access.nodes.map(node => { const box = access.shape(node); return rectangleFromSize(box.x, box.y, box.width, box.height) })
    const frames = geometryFrames(access.groups, group => access.group(group), group => access.children(group))
    return { peers, routes, fixed, nodes, frames }
  }
  let inputs: ReturnType<typeof prepare> | undefined
  return (): LabelConflictCounts => {
    const { peers, routes, fixed, nodes, frames } = inputs ??= prepare()
    const pill = captionGeometryPill(access, edge, style), counts = emptyCounts()
    counts.labelEdge = fixed
    if (pill) {
      for (const other of peers) if (overlappingInteriors(pill, other)) counts.labelLabel++
      for (const node of nodes) if (overlappingInteriors(pill, node)) counts.labelNode++
      for (const frame of frames) if (meetsFrame(pill, frame)) counts.labelGroup++
      for (const points of routes) if (entersPill(points, pill)) counts.labelEdge++
    }
    counts.total = counts.labelLabel + counts.labelNode + counts.labelEdge + counts.labelGroup
    return counts
  }
}

/** Arrival proposals change only the involved routes and anchors. Keep this
 * projection local to the comparison: settlement can call out or roll back. */
export function addsLabelConflicts(positioned: Graph, staged: PositionedEdge[], style: Style, involved: ReadonlySet<number>): boolean {
  if (!ownsLayoutRouteInputs(positioned.edges, style)) {
    return measureLabelConflicts({ ...positioned, edges: staged }, style, involved).total > measureLabelConflicts(positioned, style, involved).total
  }
  const labels = positionedLabels(staged, style)
  if (!labels.length) return false
  const nodes = positioned.nodes.map(node => rectangleFromSize(node.x, node.y, node.width, node.height))
  const frames = positionedFrames(positioned.groups ?? [])
  const routes = staged.map(edge => ({ points: edge.points, hidden: edge.style === 'invisible' }))
  const after = countLabelConflicts(labels, nodes, routes, involved, frames).total
  for (const at of involved) routes[at]!.points = positioned.edges[at]!.points
  // Even a route-only change moves a caption with an implicit midpoint.
  for (const label of labels) if (involved.has(label.edgeIndex)) label.pill = positionedPill(positioned.edges[label.edgeIndex]!, style)!
  return after > countLabelConflicts(labels, nodes, routes, involved, frames).total
}

/** The pill covers a group's title band or a painted side of its frame runs
 *  through it: the measure's labelGroup conflict, for one candidate pill. */
export function pillMeetsGroupFrame(pill: Rectangle, groups: readonly PositionedGroup[]): boolean {
  return pillMeetsGeometryGroupFrame(pill, groups, group => group, group => group.children)
}

/** Same painted frame predicate over genuine current group boxes. */
export function pillMeetsGeometryGroupFrame<Group>(pill: Rectangle, groups: readonly Group[], read: (group: Group) => Pick<PositionedGroup, 'x' | 'y' | 'width' | 'height' | 'concurrencyRegion' | 'headerHeight'>, children: (group: Group) => readonly Group[]): boolean {
  return geometryFrames(groups, read, children).some(frame => meetsFrame(pill, frame))
}

/** Concurrency regions draw no box of their own and reserve no title band. */
function positionedFrames(groups: readonly PositionedGroup[]): Frame[] {
  return geometryFrames(groups, group => group, group => group.children)
}

function geometryFrames<Group>(groups: readonly Group[], read: (group: Group) => Pick<PositionedGroup, 'x' | 'y' | 'width' | 'height' | 'concurrencyRegion' | 'headerHeight'>, children: (group: Group) => readonly Group[]): Frame[] {
  const frames: Frame[] = []
  const visit = (at: Group): void => {
    const group = read(at), outline = !group.concurrencyRegion
    frames.push({ box: rectangleFromSize(group.x, group.y, group.width, group.height), header: outline ? group.headerHeight ?? 0 : 0, outline })
    children(at).forEach(visit)
  }
  groups.forEach(visit)
  return frames
}

/** Graphs paint padded pills; specialized families use retained text footprints.
 * Missing measurements remain unavailable, rather than becoming zero conflicts. */
export function measureRenderedLabelConflicts(layout: RenderedLayout): LabelConflictCounts | undefined {
  if (layout.edges.some(edge => edge.label?.text && !edge.label.bounds)) return undefined
  const padding = layout.kind === 'flowchart' || layout.kind === 'state' ? LABEL_PILL_PADDING : 0
  const labels = layout.edges.flatMap((edge, edgeIndex) => {
    const bounds = edge.label?.bounds
    return edge.label?.text && bounds ? [{
      edgeIndex,
      pill: rectangleFromSize(bounds.x - padding, bounds.y - padding, bounds.w + 2 * padding, bounds.h + 2 * padding),
    }] : []
  })
  if (labels.length === 0) return emptyCounts()
  return countLabelConflicts(
    labels, layout.nodes.map(node => rectangleFromSize(node.x, node.y, node.w, node.h)),
    layout.edges.map(edge => ({ points: edge.path.map(([x, y]) => ({ x, y })), hidden: edge.visibility === 'hidden' })),
    undefined,
    layout.groups.map(group => ({ box: rectangleFromSize(group.x, group.y, group.w, group.h), header: group.headerHeight ?? 0, outline: group.outline !== 'none' })),
  )
}

/** The label covers the frame's title band, or a painted side of the frame
 *  runs through its interior. */
function meetsFrame(label: Rectangle, frame: Frame): boolean {
  const box = frame.box
  if (frame.header > 0 && overlappingInteriors(label, rectangleFromSize(box.x, box.y, box.width, frame.header))) return true
  if (!frame.outline) return false
  const t = INTERIOR_TOLERANCE
  const acrossX = (x: number) => label.x < x - t && label.right > x + t && label.y < box.bottom - t && label.bottom > box.y + t
  const acrossY = (y: number) => label.y < y - t && label.bottom > y + t && label.x < box.right - t && label.right > box.x + t
  return acrossX(box.x) || acrossX(box.right) || acrossY(box.y) || acrossY(box.bottom)
}

function countLabelConflicts(labels: readonly Label[], nodes: readonly Rectangle[], routes: readonly Route[], involved?: ReadonlySet<number>, frames: readonly Frame[] = []): LabelConflictCounts {
  const counts = emptyCounts()
  const changedLabels = involved ? labels.filter(label => involved.has(label.edgeIndex)) : labels
  const changedRoutes = involved ? [...involved].filter(index => routes[index] !== undefined) : []
  for (let i = 0; i < labels.length; i++) {
    const label = labels[i]!
    const changedLabel = !involved || involved.has(label.edgeIndex)
    const peers = changedLabel ? labels : changedLabels
    for (let j = changedLabel ? i + 1 : 0; j < peers.length; j++) {
      const other = peers[j]!
      if (!changedLabel && other.edgeIndex <= label.edgeIndex) continue
      if (overlappingInteriors(label.pill, other.pill)) counts.labelLabel++
    }
    if (changedLabel) for (const node of nodes) {
      if (overlappingInteriors(label.pill, node)) counts.labelNode++
    }
    if (changedLabel) for (const frame of frames) {
      if (meetsFrame(label.pill, frame)) counts.labelGroup++
    }
    for (let cursor = 0; cursor < (changedLabel ? routes.length : changedRoutes.length); cursor++) {
      const j = changedLabel ? cursor : changedRoutes[cursor]!
      const other = routes[j]!
      if (j === label.edgeIndex || other.hidden) continue
      if (entersPill(other.points, label.pill)) counts.labelEdge++
    }
  }
  counts.total = counts.labelLabel + counts.labelNode + counts.labelEdge + counts.labelGroup
  return counts
}
