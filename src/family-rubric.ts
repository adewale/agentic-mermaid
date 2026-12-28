/**
 * Deterministic FAMILY-GENERIC layout-quality rubric.
 *
 * src/layout-rubric.ts scores the ELK-routed graph families (flowchart/state)
 * from MermaidGraph + PositionedGraph — it cannot see the other ten families.
 * This module is the companion rubric for EVERYTHING ELSE: it consumes the
 * common `RenderedLayout` projection every agent-parsed family already emits
 * (src/agent/family-layouts.ts `layoutFamilyToRendered`, plus the graph path
 * in src/agent/core.ts), so any family — current or future — that projects to
 * RenderedLayout is scored by the same invariants:
 *
 *   • finite geometry (no NaN/Infinity, no negative sizes),
 *   • nodes/edges/groups inside the canvas bounds,
 *   • no text-bearing box overlapping another box (Purchase 1997: overlap is a
 *     readability-destroying defect); data MARKS (points/junctions) may
 *     legitimately coincide, so mark overlap is a SOFT rate, not a HARD count,
 *   • group containment (members inside their group's rect — journey sections
 *     are header BANDS above their tasks, so journey guarantees the x axis
 *     only; the same reason verify.ts leaves groupContainment off for journey),
 *   • group tiling (sibling groups either nest or stay disjoint — a PARTIAL
 *     overlap is a defect; full containment is legitimate nesting, e.g.
 *     sequence blocks and architecture group trees),
 *   • label presence on every text-bearing box.
 *
 * Scores are deterministic numbers with STABLE WEIGHTS (exported below), in
 * the spirit of layout-rubric's fixed metric set: identical input produces
 * identical metrics, violations, and score. This module composes ALONGSIDE
 * layout-rubric (the tracker keeps assessLayout for flowchart); it does not
 * replace it.
 *
 * A journey-specific assessor layers on top. It reads the
 * PositionedJourneyDiagram from layoutJourneyDiagram — NOT the RenderedLayout
 * journey projection — because the projection keeps only task boxes and
 * section bands: the experience-curve markers, actor dots, and score guide
 * (exactly what the renderer rework changed) exist only on the positioned
 * diagram, the same geometry the SVG renderer draws.
 */

import { frameContains, segmentEntersBox, type ContainmentAxes } from './shared/frame-containment.ts'
import { rectangleFromSize } from './shared/rectangle.ts'
import type { DiagramKind, RenderedLayout, RenderedLayoutGroup, RenderedLayoutNode } from './agent/types.ts'
import type { PositionedJourneyDiagram } from './journey/types.ts'
import type { PositionedSankeyChart } from './sankey/types.ts'

/** Geometry tolerance (px), matching layoutGeometryWarnings / layout-rubric. */
const TOL = 0.5

export interface FamilyRubricViolation {
  metric: string
  detail: string
  /** Authored ids the violation names; for groupBreaches, the group then the member. */
  targets?: readonly string[]
}

export interface FamilyRubricMetrics {
  nodes: number
  groups: number
  /** HARD (0): NaN/Infinity coordinates or negative sizes anywhere. */
  nonFiniteGeometry: number
  /** HARD (0): nodes/edge points/groups outside the canvas bounds. */
  offCanvas: number
  /** HARD (0): two text-bearing BOXES overlapping (Purchase: readability). */
  nodeOverlaps: number
  /** HARD (0): a group member outside its group's rect (per-family axes). */
  groupBreaches: number
  /** HARD (0): two sibling groups PARTIALLY overlapping (tiling: groups must
   *  nest fully or stay disjoint). */
  groupOverlaps: number
  /** SOFT: foreign nodes intruding into a group's region — a node whose centre
   *  sits inside a group's rect while it is NOT a (transitive) member of that
   *  group. This is the *dual* of groupBreaches: breaches catch a member that
   *  escaped its region; intrusions catch a non-member that reads as if it
   *  belongs (Palmer 1992 common-region purity is a both-directions property).
   *  Only counted for families whose groups are true bounding frames
   *  ('both' axes); 0 for band/frame/plot-region group models. */
  regionIntrusions: number
  /** SOFT: overlapping pairs involving a data MARK (point/junction marker)
   *  over all node pairs — marks may legitimately coincide (a line point on a
   *  bar, two quadrant points at one coordinate), so this is a rate to
   *  baseline, not a hard zero. 0 when fewer than two nodes. */
  markOverlapRate: number
  /** SOFT: fraction of text-bearing boxes carrying a non-empty label.
   *  1 when there are no boxes. */
  labelledBoxRate: number
}

export interface FamilyRubricResult {
  metrics: FamilyRubricMetrics
  violations: FamilyRubricViolation[]
  /** Deterministic 0–100 score under FAMILY_RUBRIC_WEIGHTS (higher = better). */
  score: number
}

/** The hard family-rubric metrics — must be zero for every diagram, always. */
export const FAMILY_HARD_METRICS = ['nonFiniteGeometry', 'offCanvas', 'nodeOverlaps', 'groupBreaches', 'groupOverlaps'] as const

/**
 * Stable score weights. Ordered by impact (Purchase 1997/2002: overlap and
 * off-canvas clipping destroy readability outright; tiling and label defects
 * degrade it). Changing a weight is a scoring-contract change: regenerate the
 * heuristic-tracker baseline and say so in the PR.
 */
export const FAMILY_RUBRIC_WEIGHTS = {
  nonFiniteGeometry: 40,
  offCanvas: 12,
  nodeOverlaps: 10,
  groupBreaches: 10,
  groupOverlaps: 8,
  /** Soft: a foreign node reading inside a region it does not belong to. Ranks
   *  below the hard containment defects; applied as weight × count. */
  regionIntrusions: 6,
  /** Soft: applied as weight × markOverlapRate (a fraction, not a count). */
  markOverlapRate: 10,
  /** Soft: applied as weight × (1 − labelledBoxRate). */
  missingLabelRate: 5,
} as const

/**
 * Shapes that render as text-bearing boxes. Everything else ('circle' line
 * points / quadrant points / architecture junctions) is a data MARK: marks may
 * legitimately coincide, boxes may not.
 */
const BOX_SHAPES = new Set(['rectangle', 'rounded', 'note', 'service', 'diamond', 'stadium', 'hexagon', 'cylinder'])

/**
 * Which containment axes a family's groups guarantee for their members.
 * Journey sections are header BANDS tiled above the task row (the tiled-
 * section rework): a member task is inside its band's x-span but sits below
 * it, so only 'x' applies — mirroring verify.ts, which enables full
 * groupContainment only for the families whose groups are bounding frames.
 * Default (unlisted family): 'both'.
 */
const GROUP_CONTAINMENT_AXES: Partial<Record<DiagramKind, 'both' | 'x' | 'center' | 'none'>> = {
  journey: 'x',
  // Sequence blocks are temporal frames around message rows, not ownership
  // containers for actor/note node boxes.
  sequence: 'none',
  xychart: 'center',
  quadrant: 'center',
}

/**
 * Families whose groups are OWNERSHIP FRAMES — a member belongs to its group
 * and a non-member inside the frame is a common-region defect (region
 * intrusion). This is deliberately an explicit allow-list, not the 'both'
 * default: many families draw non-ownership groups (radar's concentric grid
 * rings, chart plot regions, journey bands) that data marks legitimately sit
 * inside. Flowchart/state subgraphs and composites, architecture groups, class
 * namespaces, ER groups, C4 boundaries, block groups and timeline sections are
 * ownership frames in RenderedLayout.
 */
const REGION_OWNERSHIP_KINDS = /* @__PURE__ */ new Set<DiagramKind>(['flowchart', 'state', 'architecture', 'class', 'er', 'c4', 'block', 'timeline'])

export function isBox(node: Pick<RenderedLayoutNode, 'role' | 'shape'>): boolean {
  return node.role ? node.role === 'box' : BOX_SHAPES.has(node.shape)
}

function requiresLabel(node: RenderedLayoutNode): boolean {
  return isBox(node) || node.role === 'labelled-mark'
}

function finiteRect(x: number, y: number, w: number, h: number): boolean {
  return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(w) && Number.isFinite(h) && w >= 0 && h >= 0
}

function rectOverlap(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): boolean {
  const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  return ox > TOL && oy > TOL
}

function rectContains(outer: { x: number; y: number; w: number; h: number }, inner: { x: number; y: number; w: number; h: number }, axes: ContainmentAxes = 'both'): boolean {
  return frameContains(rectangleFromSize(outer.x, outer.y, outer.w, outer.h), rectangleFromSize(inner.x, inner.y, inner.w, inner.h), TOL, axes)
}

/** Whether `ancestor` is on `group`'s parentId chain (flattened group trees). */
function isAncestor(ancestor: RenderedLayoutGroup, group: RenderedLayoutGroup, byId: Map<string, RenderedLayoutGroup>): boolean {
  return groupIsAncestor(ancestor, group, byId, value => value.id, value => value.parentId)
}
function groupIsAncestor<Group>(ancestor: Group, group: Group, byId: Map<string, Group>, id: (group: Group) => string, parent: (group: Group) => string | undefined): boolean {
  let current: Group | undefined = group
  const visited = new Set<string>()
  while (current !== undefined && parent(current) && !visited.has(id(current))) {
    visited.add(id(current))
    if (parent(current) === id(ancestor)) return true
    current = byId.get(parent(current)!)
  }
  return false
}

/**
 * The node ids that legitimately occupy `group`: its own members plus the
 * members of every descendant group (a node in a nested child still belongs
 * inside its ancestor's region, so it is not an intruder).
 */
function groupOccupants(group: RenderedLayoutGroup, groups: RenderedLayoutGroup[], byId: Map<string, RenderedLayoutGroup>, nodes: readonly RenderedLayoutNode[] = []): Set<string> {
  const occupants = new Set<string>(group.members)
  for (const other of groups) {
    if (other.id !== group.id && isAncestor(group, other, byId)) {
      occupants.add(other.id)
      for (const memberId of other.members) occupants.add(memberId)
    }
  }
  // A node may name its container by parentId instead of being listed.
  for (const node of nodes) {
    const parent = node.parentId ? byId.get(node.parentId) : undefined
    if (parent && (parent.id === group.id || isAncestor(group, parent, byId))) occupants.add(node.id)
  }
  return occupants
}

export interface GroupRespectFinding { readonly kind: 'groupIntrusion' | 'foreignGroupPass' | 'groupExit'; readonly detail: string }

/** How a layout keeps its ownership frames honest, for families whose groups
 * are frames (REGION_OWNERSHIP_KINDS): a non-member node does not sit inside a
 * group (its centre strictly inside reads as membership); a visible route does
 * not pass through a group that neither of its ends belongs to; and a route
 * between two members of a group stays inside it. Groups with no painted
 * outline (State concurrency regions) bound no route. */
export function groupRespectFindings(layout: RenderedLayout): GroupRespectFinding[] {
  if (!REGION_OWNERSHIP_KINDS.has(layout.kind as DiagramKind)) return []
  const findings: GroupRespectFinding[] = []
  const byId = new Map(layout.groups.map(g => [g.id, g]))
  const frames = layout.groups.filter(g => finiteRect(g.x, g.y, g.w, g.h))
  const occupantsOf = new Map(frames.map(g => [g.id, groupOccupants(g, layout.groups, byId, layout.nodes)]))
  for (const g of frames) {
    const occupants = occupantsOf.get(g.id)!
    for (const n of layout.nodes) {
      if (occupants.has(n.id) || byId.has(n.id) || !finiteRect(n.x, n.y, n.w, n.h)) continue
      const cx = n.x + n.w / 2, cy = n.y + n.h / 2
      if (cx > g.x + TOL && cx < g.x + g.w - TOL && cy > g.y + TOL && cy < g.y + g.h - TOL) findings.push({ kind: 'groupIntrusion', detail: `${n.id} intrudes into ${g.id}` })
    }
  }
  // An open-interior test with a 1px inset: a route on or along a frame line
  // is a frame contact, measured elsewhere, not a pass through the group.
  // A run through the frame's interior, 1px in from its outline.
  const passesThrough = (a: readonly number[], b: readonly number[], g: RenderedLayoutGroup): boolean => segmentEntersBox(a[0]!, a[1]!, b[0]!, b[1]!, rectangleFromSize(g.x, g.y, g.w, g.h), 1)
  const outside = (p: readonly number[], g: RenderedLayoutGroup): boolean => p[0]! < g.x - TOL || p[0]! > g.x + g.w + TOL || p[1]! < g.y - TOL || p[1]! > g.y + g.h + TOL
  for (const e of layout.edges) {
    if (e.visibility === 'hidden' || e.path.length < 2) continue
    for (const g of frames) {
      if (g.outline === 'none' || e.from === g.id || e.to === g.id) continue
      const occupants = occupantsOf.get(g.id)!
      const fromIn = occupants.has(e.from), toIn = occupants.has(e.to)
      if (!fromIn && !toIn) {
        for (let i = 1; i < e.path.length; i++) if (passesThrough(e.path[i - 1]!, e.path[i]!, g)) { findings.push({ kind: 'foreignGroupPass', detail: `${e.from}->${e.to} passes through ${g.id}` }); break }
      } else if (fromIn && toIn && !byId.has(e.from) && !byId.has(e.to) && e.path.some(p => outside(p, g))) {
        findings.push({ kind: 'groupExit', detail: `${e.from}->${e.to} leaves ${g.id}` })
      }
    }
  }
  return findings
}

/**
 * Score a RenderedLayout against the family-generic rubric. Pure and
 * deterministic: identical input produces identical metrics and score.
 */
export function assessRenderedLayout(layout: RenderedLayout): FamilyRubricResult {
  return finishFamilyLayout(layout, assessFamilyLayout(layout))
}

/** Final positioning needs hard failures, not the discarded quality score. */
export function assessRenderedLayoutHardViolations(layout: RenderedLayout): FamilyRubricViolation[] {
  return assessFamilyLayout(layout).violations
}

interface FamilyLayoutAssessment {
  readonly violations: FamilyRubricViolation[]
  readonly groupById: Map<string, RenderedLayoutGroup>
}

/** Shared hard checks have no metric-counting or soft-scoring dependency. */
export interface FamilyHardRead<Node, Edge, Group, Label> {
  nodes(): readonly Node[]
  edges(): readonly Edge[]
  groups(): readonly Group[]
  labels(): readonly Label[]
  width(): number
  height(): number
  kind(): string
  nodeId(node: Node): string
  nodeRect(node: Node): { x: number; y: number; w: number; h: number }
  nodeLabelBounds(node: Node): { x: number; y: number; w: number; h: number } | undefined
  nodeLabelVisibility(node: Node): RenderedLayoutNode['labelVisibility']
  nodeIsBox(node: Node): boolean
  edgeId(edge: Edge): string
  edgeLabelBounds(edge: Edge): { x: number; y: number; w: number; h: number } | undefined
  points(edge: Edge): Iterable<readonly number[]>
  labelId(label: Label): string
  labelBounds(label: Label): { x: number; y: number; w: number; h: number } | undefined
  labelVisibility(label: Label): 'visible' | 'hidden' | 'semantic' | undefined
  groupId(group: Group): string
  groupRect(group: Group): { x: number; y: number; w: number; h: number }
  parent(group: Group): string | undefined
  members(group: Group): readonly string[]
}

function assessFamilyLayout(layout: RenderedLayout): FamilyLayoutAssessment {
  return assessFamilyLayoutRead<RenderedLayoutNode, RenderedLayout['edges'][number], RenderedLayoutGroup, NonNullable<RenderedLayout['labels']>[number]>({
    nodes: () => layout.nodes, edges: () => layout.edges, groups: () => layout.groups, labels: () => layout.labels ?? [],
    width: () => layout.bounds.w, height: () => layout.bounds.h, kind: () => layout.kind,
    nodeId: node => node.id, nodeRect: node => node, nodeLabelBounds: node => node.labelBounds, nodeLabelVisibility: node => node.labelVisibility, nodeIsBox: isBox,
    edgeId: edge => edge.id, edgeLabelBounds: edge => edge.label?.bounds, points: edge => edge.path,
    labelId: label => label.id, labelBounds: label => label.bounds, labelVisibility: label => label.visibility,
    groupId: group => group.id, groupRect: group => group, parent: group => group.parentId, members: group => group.members,
  })
}

/** The unchanged complete hard fold over actual normalized scalar facts.
 * Projection precedes this fold; this does not normalize raw layout values. */
export function assessFamilyLayoutRead<Node, Edge, Group, Label>(read: FamilyHardRead<Node, Edge, Group, Label>): { readonly violations: FamilyRubricViolation[]; readonly groupById: Map<string, Group> } {
  const violations: FamilyRubricViolation[] = []
  if (!finiteRect(0, 0, read.width(), read.height())) violations.push({ metric: 'nonFiniteGeometry', detail: `bounds ${read.width()}×${read.height()}` })
  // An id is read only for a finding: a reader may have to derive it.
  const checkRect = <Item>(kind: 'node' | 'label' | 'group', item: Item, idOf: (item: Item) => string, bounds: { x: number; y: number; w: number; h: number } | undefined): void => {
    if (!bounds) return
    if (!finiteRect(bounds.x, bounds.y, bounds.w, bounds.h)) violations.push({ metric: 'nonFiniteGeometry', detail: `${kind} ${idOf(item)}` })
    // An empty label (a pseudo-state's) has no width and so no ink: its line
    // height alone cannot leave the canvas.
    else if (kind === 'label' && (bounds.w === 0 || bounds.h === 0)) return
    else if (bounds.x < -TOL || bounds.y < -TOL || bounds.x + bounds.w > read.width() + TOL || bounds.y + bounds.h > read.height() + TOL) {
      violations.push({ metric: 'offCanvas', detail: kind === 'node' ? `node ${idOf(item)} at (${bounds.x},${bounds.y}) ${bounds.w}×${bounds.h}` : `${kind} ${idOf(item)}` })
    }
  }
  for (const node of read.nodes()) checkRect('node', node, read.nodeId, read.nodeRect(node))
  for (const node of read.nodes()) if (read.nodeLabelVisibility(node) !== 'hidden' && read.nodeLabelVisibility(node) !== 'semantic') checkRect('label', node, read.nodeId, read.nodeLabelBounds(node))
  for (const edge of read.edges()) checkRect('label', edge, read.edgeId, read.edgeLabelBounds(edge))
  for (const label of read.labels()) if (read.labelVisibility(label) !== 'hidden' && read.labelVisibility(label) !== 'semantic') checkRect('label', label, read.labelId, read.labelBounds(label))
  for (const edge of read.edges()) {
    let flagged = false
    for (const [x, y] of read.points(edge)) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) { violations.push({ metric: 'nonFiniteGeometry', detail: `edge ${read.edgeId(edge)} path` }); flagged = true; break }
      if (!flagged && (x! < -TOL || y! < -TOL || x! > read.width() + TOL || y! > read.height() + TOL)) { violations.push({ metric: 'offCanvas', detail: `edge ${read.edgeId(edge)} point (${x},${y})` }); flagged = true }
    }
  }
  for (const group of read.groups()) checkRect('group', group, read.groupId, read.groupRect(group))
  const pairNodes = read.nodes().filter(read.nodeIsBox)
  const finite = (bounds: { x: number; y: number; w: number; h: number }): boolean => finiteRect(bounds.x, bounds.y, bounds.w, bounds.h)
  for (let i = 0; i < pairNodes.length; i++) for (let j = i + 1; j < pairNodes.length; j++) {
    const a = pairNodes[i]!, b = pairNodes[j]!
    if (!finite(read.nodeRect(a)) || !finite(read.nodeRect(b))) continue
    if (!rectOverlap(read.nodeRect(a), read.nodeRect(b))) continue
    violations.push({ metric: 'nodeOverlaps', detail: `${read.nodeId(a)} overlaps ${read.nodeId(b)}`, targets: [read.nodeId(a), read.nodeId(b)] })
  }
  const axes = GROUP_CONTAINMENT_AXES[read.kind() as DiagramKind] ?? 'both'
  const groupById = new Map(read.groups().map(group => [read.groupId(group), group]))
  if (axes !== 'none') {
    const nodeById = new Map(read.nodes().map(node => [read.nodeId(node), node]))
    for (const group of read.groups()) {
      const parentId = read.parent(group), parent = parentId ? groupById.get(read.parent(group)!) : undefined
      if (parent !== undefined && finite(read.groupRect(group)) && finite(read.groupRect(parent))) {
        if (!rectContains(read.groupRect(parent), read.groupRect(group), axes)) violations.push({ metric: 'groupBreaches', detail: `${read.groupId(group)} outside parent ${read.groupId(parent)}`, targets: [read.groupId(parent), read.groupId(group)] })
      }
      for (const memberId of read.members(group)) {
        const node = nodeById.get(memberId)
        if (node === undefined || !finite(read.nodeRect(node))) continue
        if (!rectContains(read.groupRect(group), read.nodeRect(node), axes)) violations.push({ metric: 'groupBreaches', detail: `${memberId} outside ${read.groupId(group)}`, targets: [read.groupId(group), memberId] })
      }
    }
  }
  for (let i = 0; i < read.groups().length; i++) for (let j = i + 1; j < read.groups().length; j++) {
    const a = read.groups()[i]!, b = read.groups()[j]!
    if (!finite(read.groupRect(a)) || !finite(read.groupRect(b))) continue
    if (!rectOverlap(read.groupRect(a), read.groupRect(b))) continue
    if (rectContains(read.groupRect(a), read.groupRect(b)) || rectContains(read.groupRect(b), read.groupRect(a))) continue
    if (groupIsAncestor(a, b, groupById, read.groupId, read.parent) || groupIsAncestor(b, a, groupById, read.groupId, read.parent)) continue
    violations.push({ metric: 'groupOverlaps', detail: `${read.groupId(a)} partially overlaps ${read.groupId(b)}`, targets: [read.groupId(a), read.groupId(b)] })
  }
  return { violations, groupById }
}

function finishFamilyLayout(layout: RenderedLayout, assessment: FamilyLayoutAssessment): FamilyRubricResult {
  const { violations, groupById } = assessment
  const hardMetrics = { nonFiniteGeometry: 0, offCanvas: 0, nodeOverlaps: 0, groupBreaches: 0, groupOverlaps: 0 }
  for (const violation of violations) hardMetrics[violation.metric as keyof typeof hardMetrics]++

  // The hard pass already checked box-box pairs. Count only the remaining
  // finite pairs here; overlap order cannot affect this scalar soft metric.
  const boxNodes: RenderedLayoutNode[] = [], markNodes: RenderedLayoutNode[] = []
  for (const node of layout.nodes) {
    if (finiteRect(node.x, node.y, node.w, node.h)) (isBox(node) ? boxNodes : markNodes).push(node)
  }
  let markOverlaps = 0
  for (let i = 0; i < markNodes.length; i++) {
    for (let j = i + 1; j < markNodes.length; j++) if (rectOverlap(markNodes[i]!, markNodes[j]!)) markOverlaps++
    for (const box of boxNodes) if (rectOverlap(markNodes[i]!, box)) markOverlaps++
  }
  const finiteNodes = boxNodes.length + markNodes.length
  const pairs = finiteNodes * (finiteNodes - 1) / 2

  // Region-intrusion purity (the dual of groupBreaches): a foreign node whose
  // CENTRE sits strictly inside a group's rect while it is not a member of that
  // group or any of the group's descendants reads as belonging to the wrong
  // cluster. Only meaningful where groups are true bounding frames.
  let regionIntrusions = 0
  for (const finding of groupRespectFindings(layout)) {
    if (finding.kind !== 'groupIntrusion') continue
    regionIntrusions++
    violations.push({ metric: 'regionIntrusions', detail: finding.detail })
  }

  // Label presence on semantic boxes and labelled data marks. Shapes alone
  // cannot distinguish a rectangular bar mark from a text-bearing node.
  const boxes = layout.nodes.filter(requiresLabel)
  const labelledBoxes = boxes.filter(n => (n.label ?? '').trim().length > 0)
  for (const n of boxes) {
    if ((n.label ?? '').trim().length === 0) violations.push({ metric: 'missingLabel', detail: `box ${n.id} has no label` })
  }

  const metrics: FamilyRubricMetrics = {
    nodes: layout.nodes.length,
    groups: layout.groups.length,
    ...hardMetrics,
    regionIntrusions,
    markOverlapRate: pairs === 0 ? 0 : markOverlaps / pairs,
    labelledBoxRate: boxes.length === 0 ? 1 : labelledBoxes.length / boxes.length,
  }

  const w = FAMILY_RUBRIC_WEIGHTS
  const score = Math.max(
    0,
    Math.round(
      (100 -
        w.nonFiniteGeometry * metrics.nonFiniteGeometry -
        w.offCanvas * metrics.offCanvas -
        w.nodeOverlaps * metrics.nodeOverlaps -
        w.groupBreaches * metrics.groupBreaches -
        w.groupOverlaps * metrics.groupOverlaps -
        w.regionIntrusions * metrics.regionIntrusions -
        w.markOverlapRate * metrics.markOverlapRate -
        w.missingLabelRate * (1 - metrics.labelledBoxRate)) *
        10,
    ) / 10,
  )

  return { metrics, violations, score }
}

export function familyHardViolations(result: FamilyRubricResult): FamilyRubricViolation[] {
  const hard = new Set<string>(FAMILY_HARD_METRICS)
  return result.violations.filter(v => hard.has(v.metric))
}

// ============================================================================
// Journey-specific assessor
// ============================================================================

export interface JourneyRubricMetrics {
  sections: number
  tasks: number
  /** HARD (0): section spans overlapping in x — spans must tile. */
  sectionSpanOverlaps: number
  /** HARD (0): a task's score marker off its column center (marker.cx must
   *  equal the task's centerX — the experience curve reads per-column). */
  markerOffCenter: number
  /** HARD (0): score→y ordering violations — a HIGHER score must sit STRICTLY
   *  higher (smaller y), equal scores at equal y, and the score-guide ticks
   *  must run 5 (top) … 1 (bottom). */
  scoreOrderViolations: number
  /** HARD (0): an actor dot escaping its task's box. */
  actorDotsOutsideTask: number
}

export interface JourneyRubricResult {
  metrics: JourneyRubricMetrics
  violations: FamilyRubricViolation[]
  /** Deterministic 0–100 score under JOURNEY_RUBRIC_WEIGHTS. */
  score: number
}

/** Stable weights for the journey assessor — same contract as above. */
export const JOURNEY_RUBRIC_WEIGHTS = {
  sectionSpanOverlaps: 15,
  markerOffCenter: 10,
  scoreOrderViolations: 15,
  actorDotsOutsideTask: 5,
} as const

/**
 * Score a positioned journey diagram against the journey-specific invariants
 * the RenderedLayout projection cannot see (markers, dots, score guide). Every
 * journey metric is HARD: the layout produces these properties by
 * construction, so any violation means a later pass broke the geometry.
 */
export function assessJourneyLayout(positioned: PositionedJourneyDiagram): JourneyRubricResult {
  const violations: FamilyRubricViolation[] = []

  // Section spans tile in x: pairwise interval overlap beyond tolerance.
  let sectionSpanOverlaps = 0
  for (let i = 0; i < positioned.sections.length; i++) {
    for (let j = i + 1; j < positioned.sections.length; j++) {
      const a = positioned.sections[i]!,
        b = positioned.sections[j]!
      const ox = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
      if (ox > TOL) {
        sectionSpanOverlaps++
        violations.push({ metric: 'sectionSpanOverlaps', detail: `${a.id} overlaps ${b.id} by ${ox.toFixed(1)}px` })
      }
    }
  }

  const tasks = positioned.sections.flatMap(s => s.tasks)

  // Marker x == column center, actor dots inside the task box.
  let markerOffCenter = 0
  let actorDotsOutsideTask = 0
  for (const t of tasks) {
    if (Math.abs(t.marker.cx - t.centerX) > TOL) {
      markerOffCenter++
      violations.push({ metric: 'markerOffCenter', detail: `${t.id} marker at ${t.marker.cx}, column center ${t.centerX}` })
    }
    for (const d of t.actorDots) {
      const inside = d.x - d.r >= t.x - TOL && d.x + d.r <= t.x + t.width + TOL && d.y - d.r >= t.y - TOL && d.y + d.r <= t.y + t.height + TOL
      if (!inside) {
        actorDotsOutsideTask++
        violations.push({ metric: 'actorDotsOutsideTask', detail: `${t.id} dot for ${d.label} at (${d.x},${d.y})` })
      }
    }
  }

  // Score→y strictly monotone across tasks (score 5 highest ⇒ smallest y),
  // and the guide ticks run 5 (top) … 1 (bottom).
  let scoreOrderViolations = 0
  for (let i = 0; i < tasks.length; i++) {
    for (let j = i + 1; j < tasks.length; j++) {
      const a = tasks[i]!,
        b = tasks[j]!
      const bad = (a.score > b.score && !(a.marker.cy < b.marker.cy - 1e-6)) || (a.score < b.score && !(b.marker.cy < a.marker.cy - 1e-6)) || (a.score === b.score && Math.abs(a.marker.cy - b.marker.cy) > 1e-6)
      if (bad) {
        scoreOrderViolations++
        violations.push({ metric: 'scoreOrderViolations', detail: `${a.id}(score ${a.score}, y ${a.marker.cy}) vs ${b.id}(score ${b.score}, y ${b.marker.cy})` })
      }
    }
  }
  const ticks = positioned.scoreGuide.ticks
  for (let i = 1; i < ticks.length; i++) {
    const prev = ticks[i - 1]!,
      cur = ticks[i]!
    if (!(prev.score > cur.score && prev.y < cur.y - 1e-6)) {
      scoreOrderViolations++
      violations.push({ metric: 'scoreOrderViolations', detail: `guide ticks out of order at index ${i} (score ${prev.score}→${cur.score}, y ${prev.y}→${cur.y})` })
    }
  }

  const metrics: JourneyRubricMetrics = {
    sections: positioned.sections.length,
    tasks: tasks.length,
    sectionSpanOverlaps,
    markerOffCenter,
    scoreOrderViolations,
    actorDotsOutsideTask,
  }

  const w = JOURNEY_RUBRIC_WEIGHTS
  const score = Math.max(0, Math.round((100 - w.sectionSpanOverlaps * sectionSpanOverlaps - w.markerOffCenter * markerOffCenter - w.scoreOrderViolations * scoreOrderViolations - w.actorDotsOutsideTask * actorDotsOutsideTask) * 10) / 10)

  return { metrics, violations, score }
}

// ============================================================================
// Sankey assessor — the family-specific layer over the generic family rubric,
// mirroring the journey assessor. HARD metrics assert the layout invariants
// the sankey construction is supposed to guarantee (so a regression that
// breaks the construction is caught on arbitrary inputs, not just fixtures);
// `linkCrossings` is the classic sankey computational-aesthetics metric —
// SOFT, tracked in eval/heuristic-tracker so relaxation-quality changes are
// measured rather than eyeballed.
// ============================================================================

export interface SankeyRubricMetrics {
  nodes: number
  links: number
  /** HARD: a side's stacked ribbon widths exceed its node's height. */
  sideOverstack: number
  /** HARD: two nodes in one layer overlap vertically. */
  layerOverlaps: number
  /** HARD: a node box or label anchor leaves the canvas. */
  offCanvas: number
  /** HARD: a ribbon endpoint detached from its node face/extent. */
  detachedEndpoints: number
  /** SOFT: straight-centerline ribbon pairs that properly cross. */
  linkCrossings: number
}

export interface SankeyRubricResult {
  metrics: SankeyRubricMetrics
  violations: FamilyRubricViolation[]
}

/** Strict proper-intersection test for two segments (shared endpoints and
 *  collinear touches do not count — parallel ribbons out of one face share x). */
function segmentsCross(a1: { x: number; y: number }, a2: { x: number; y: number }, b1: { x: number; y: number }, b2: { x: number; y: number }): boolean {
  const orient = (p: { x: number; y: number }, q: { x: number; y: number }, r: { x: number; y: number }): number => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x))
  const o1 = orient(a1, a2, b1),
    o2 = orient(a1, a2, b2)
  const o3 = orient(b1, b2, a1),
    o4 = orient(b1, b2, a2)
  return o1 !== 0 && o2 !== 0 && o3 !== 0 && o4 !== 0 && o1 !== o2 && o3 !== o4
}

export function assessSankeyLayout(chart: PositionedSankeyChart): SankeyRubricResult {
  const violations: FamilyRubricViolation[] = []
  const byLabel = new Map(chart.nodes.map(node => [node.label, node]))

  // Side capacity: the ribbons stacked on one node face fit inside the node.
  let sideOverstack = 0
  for (const node of chart.nodes) {
    const height = node.y1 - node.y0
    for (const [side, widths] of [
      ['outgoing', chart.links.filter(l => l.source === node.label).map(l => l.width)],
      ['incoming', chart.links.filter(l => l.target === node.label).map(l => l.width)],
    ] as const) {
      const stacked = widths.reduce((sum, w) => sum + w, 0)
      if (stacked > height + TOL) {
        sideOverstack++
        violations.push({ metric: 'sideOverstack', detail: `${node.label} ${side} ribbons stack to ${stacked.toFixed(1)}px in a ${height.toFixed(1)}px node` })
      }
    }
  }

  // Layer discipline: nodes sharing a layer never overlap vertically.
  let layerOverlaps = 0
  const layers = new Map<number, (typeof chart.nodes)[number][]>()
  for (const node of chart.nodes) layers.set(node.layer, [...(layers.get(node.layer) ?? []), node])
  for (const layer of layers.values()) {
    for (let i = 0; i < layer.length; i++) {
      for (let j = i + 1; j < layer.length; j++) {
        const a = layer[i]!,
          b = layer[j]!
        const overlap = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0)
        if (overlap > TOL) {
          layerOverlaps++
          violations.push({ metric: 'layerOverlaps', detail: `${a.label} overlaps ${b.label} by ${overlap.toFixed(1)}px in layer ${a.layer}` })
        }
      }
    }
  }

  // Canvas containment: boxes and label anchors stay on the grown canvas.
  let offCanvas = 0
  for (const node of chart.nodes) {
    const outside = node.x0 < -TOL || node.y0 < -TOL || node.x1 > chart.width + TOL || node.y1 > chart.height + TOL || node.labelX < -TOL || node.labelX > chart.width + TOL || node.labelY < -TOL || node.labelY > chart.height + TOL || !Number.isFinite(node.x0 + node.y0 + node.x1 + node.y1 + node.labelX + node.labelY)
    if (outside) {
      offCanvas++
      violations.push({ metric: 'offCanvas', detail: `${node.label} leaves the ${chart.width}×${chart.height} canvas` })
    }
  }

  // Attachment: every ribbon leaves its source's right face and enters its
  // target's left face, inside the node's vertical extent.
  let detachedEndpoints = 0
  for (const link of chart.links) {
    const source = byLabel.get(link.source),
      target = byLabel.get(link.target)
    if (!source || !target) {
      detachedEndpoints++
      violations.push({ metric: 'detachedEndpoints', detail: `${link.id} references a missing node` })
      continue
    }
    const detached = Math.abs(link.sx - source.x1) > TOL || Math.abs(link.tx - target.x0) > TOL || link.sy < source.y0 - TOL || link.sy > source.y1 + TOL || link.ty < target.y0 - TOL || link.ty > target.y1 + TOL
    if (detached) {
      detachedEndpoints++
      violations.push({ metric: 'detachedEndpoints', detail: `${link.id} detached from its node faces` })
    }
  }

  // Crossings (SOFT): straight source→target centerlines that properly cross.
  let linkCrossings = 0
  for (let i = 0; i < chart.links.length; i++) {
    for (let j = i + 1; j < chart.links.length; j++) {
      const a = chart.links[i]!,
        b = chart.links[j]!
      if (segmentsCross({ x: a.sx, y: a.sy }, { x: a.tx, y: a.ty }, { x: b.sx, y: b.sy }, { x: b.tx, y: b.ty })) linkCrossings++
    }
  }

  return {
    metrics: {
      nodes: chart.nodes.length,
      links: chart.links.length,
      sideOverstack,
      layerOverlaps,
      offCanvas,
      detachedEndpoints,
      linkCrossings,
    },
    violations,
  }
}
