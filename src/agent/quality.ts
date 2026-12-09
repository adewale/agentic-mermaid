import { renderedPaintCertification } from '../scene/paint-certification.ts'
// ============================================================================
// Perceptual quality metrics for rendered diagrams.
//
// Deterministic, layout-derived metrics — meant for CI gating. The numeric
// results are stable across runs because they depend only on the ELK layout
// (which is itself deterministic, see AGENT_NATIVE.md § determinism).
//
// What's measured:
//   - edgeCrossings: visible proper crossing incidences per edge pair/location
//     (excluding endpoint contacts and shared collinear ink). Lower is better.
//   - routeContacts: visible edge pairs sharing no endpoint whose ink meets
//     other than in a proper crossing (a shared corner, a T-junction, a shared
//     run). Each hides at least one crossing; checkQuality counts it as one.
//   - routeClearance: runs within the route clearance of a border the edge
//     does not attach to, end shafts too short or along their face, and ends
//     at a box corner.
//   - labelLegibility: fraction of measured visible node labels that fit their
//     retained available region. Missing evidence is reported separately.
//   - whitespaceBalance: ratio of node-occupied area to total canvas area
//     (0..1). Targets a band — too dense AND too sparse both lose points.
//   - labelEdgeProximity: min pixel distance between any edge-label bbox and
//     the nearest non-attached node bbox, other edge-label bbox, or non-own
//     edge path. Lower means labels overlap nodes, edges, or each other.
//   - minimumNodeSpacing: nearest gap between distinct node/mark boxes.
//   - elementDensity: nodes + edges per 10,000 canvas pixels.
//   - minimumTextContrast: WCAG contrast ratio for the supplied palette.
//   - aspectRatio: canvas width/height. Used as a sanity check, not a gate.
// ============================================================================

import type { RenderedLabelBounds, RenderedLayout, RenderedLayoutNode, RenderedLayoutEdge } from './types.ts'
import { luminanceContrastRatio, srgbRelativeLuminance, tryParseCssColor } from '../shared/color-math.ts'
import { compareCodePointStrings } from '../shared/deterministic-order.ts'
import { rectangleFromSize, type Rectangle } from '../shared/rectangle.ts'
import { countPolylineCrossings, measureRouteContacts, type RouteContacts } from '../shared/edge-crossings.ts'
import { measureRenderedLabelConflicts, type LabelConflictCounts } from '../layout/label-conflicts.ts'
import { countOpposingRouteOverlaps, countParallelRouteOverlaps } from '../layout-rubric.ts'
import { routeClearanceFindings } from '../route-clearance.ts'

export interface QualityMetrics {
  /** Evidence from the actual built-in paint projection, when this layout retains it. */
  paintCertification?: import('../scene/paint-certification.ts').PaintLayoutCertification
  edgeCrossings: number
  labelLegibility: number  // 0..1 — fraction of labels that fit
  labelMeasurement: {
    measuredNodes: number
    unmeasuredNodes: number
    hiddenNodes: number
    semanticNodes: number
    measuredEdges: number
    unmeasuredEdges: number
    measuredLabels: number
    unmeasuredLabels: number
    hiddenLabels: number
    semanticLabels: number
  }
  whitespaceBalance: number  // 0..1 — fill ratio
  labelEdgeProximity: number  // pixels; Infinity if no edge labels
  /** Padded label-pill conflicts for graph families with retained pill geometry. */
  labelConflicts?: LabelConflictCounts
  /** Visible graph edge pairs sharing collinear ink. These remain distinct
   * from proper crossings; hiding a crossing in shared ink is not a win.
   * Parallel excludes self-loops, matching the existing route rubric. */
  routeOverlaps?: { parallel: number; opposing: number }
  /** Visible edge pairs that share no endpoint yet whose ink meets other than
   * in a proper crossing: at a shared corner, a T-junction or within a stroke
   * (`touches`), or along a shared near-collinear run (`overlaps`). Either
   * reads as a junction, so the drawing shows edges that do not exist. Each
   * is at least as costly as the crossing it hides. */
  routeContacts?: RouteContacts
  /** Route clearance from boxes, by the rubric's `routeClearanceFindings`:
   * runs within the clearance of a node or group border the edge does not
   * attach to, end shafts shorter than the clearance or not perpendicular to
   * their face, and ends within the clearance of a box corner. */
  routeClearance?: { borderRuns: number; terminalShafts: number; cornerEnds: number }
  /** Raw visible polyline geometry, without subjective bundle/bend exemptions. */
  routeGeometry?: { bends: number; length: number; area: number }
  minimumNodeSpacing: number  // pixels; Infinity when fewer than two nodes
  elementDensity: number  // nodes + edges per 10,000 canvas pixels
  minimumTextContrast: number | null  // WCAG ratio; null when requested paints cannot be resolved
  aspectRatio: number  // w/h; Infinity if h=0
  nodeCount: number
  edgeCount: number
}

export interface QualityBounds {
  /** Max proper crossing incidences per visible edge pair. Default 0.05 = 5%. */
  maxCrossingsRatio?: number
  /** Min label legibility. Default 0.85 = 85% of labels fit. */
  minLabelLegibility?: number
  /** Whitespace fill band [min, max]. Default [0.05, 0.55]. */
  whitespaceBand?: [number, number]
  /** Min pixels between any edge-label bbox and a non-attached node, another edge-label, or another edge path. Default 4. */
  minLabelEdgeProximity?: number
  /** Min pixels between distinct node/mark boxes. Default 8. */
  minNodeSpacing?: number
  /** Elements (nodes + edges) per 10,000 canvas pixels. Default [0.02, 6]. */
  elementDensityBand?: [number, number]
  /** Minimum WCAG text contrast ratio. Default 4.5 (AA normal text). */
  minTextContrast?: number
  /** Aspect ratio band [min, max]. Default [0.2, 5.0]. */
  aspectBand?: [number, number]
}

export const DEFAULT_BOUNDS: Required<QualityBounds> = {
  maxCrossingsRatio: 0.05,
  minLabelLegibility: 0.85,
  whitespaceBand: [0.05, 0.55],
  minLabelEdgeProximity: 4,
  minNodeSpacing: 8,
  elementDensityBand: [0.02, 6],
  minTextContrast: 4.5,
  aspectBand: [0.2, 5.0],
}

export interface QualityMeasurementOptions {
  /** Text/foreground paint. Defaults to the crisp theme foreground. */
  foreground?: string
  /** Canvas paint. Defaults to the crisp theme background. */
  background?: string
  /** Additional node/label fills to include in the minimum contrast. */
  surfaces?: readonly string[]
  /** Exact rendered text/surface pairs; these supersede foreground/surfaces while background remains the canvas paint. */
  textPairs?: readonly { foreground: string; background: string }[]
}

// ---- provenance + severity -------------------------------------------------
//
// The bands above are a mix of evidence-backed and chosen thresholds, and
// pretending they are equally well-founded is dishonest (quality.md: "we do
// not claim our metrics match a human designer's eye"). The graph-drawing
// aesthetics literature — Purchase, "Which Aesthetic Has the Greatest Effect
// on Human Understanding?" (GD 1997) and "Metrics for Graph Drawing
// Aesthetics" (JVLC 2002) — measured, with human subjects, that minimizing
// EDGE CROSSINGS dominates comprehension; bends and symmetry matter far less;
// and aspect ratio is a sanity bound, not an aesthetic. We record that
// provenance here so a reader knows which violation to weight, and so future
// recalibration starts from the evidence rather than from feel.

export type BoundBasis =
  | 'evidence'   // backed by human-subject graph-drawing studies
  | 'standard'   // backed by an external accessibility/measurement standard
  | 'derived'    // mechanical correctness (labels must physically fit)
  | 'chosen'     // plausible heuristic, not validated against human perception
  | 'sanity'     // a guardrail against the absurd, not an aesthetic target

export type ViolationSeverity =
  | 'primary'    // the aesthetic with the strongest evidence of impact
  | 'secondary'  // measurable but weaker human-comprehension impact
  | 'sanity'     // out-of-range guardrail, not a quality verdict

export interface BoundProvenance {
  basis: BoundBasis
  severity: ViolationSeverity
  note: string
}

/** Per-metric provenance. Keyed by the QualityMetrics field each bound gates. */
export const BOUND_PROVENANCE: Record<
  'paintCertification' | 'edgeCrossings' | 'labelLegibility' | 'whitespaceBalance' | 'labelEdgeProximity' |
  'minimumNodeSpacing' | 'elementDensity' | 'minimumTextContrast' | 'aspectRatio',
  BoundProvenance
> = {
  paintCertification: {
    basis: 'derived', severity: 'primary',
    note: 'Final built-in paint evidence reports visibility and bounded inspection separately from label fit.',
  },
  edgeCrossings: {
    basis: 'evidence', severity: 'primary',
    note: 'Crossings are the single aesthetic with the strongest human-subject evidence (Purchase 1997/2002). Weight this violation highest.',
  },
  labelLegibility: {
    basis: 'derived', severity: 'secondary',
    note: 'Prepared text must fit its retained available region. Labels without retained geometry are reported as unmeasured.',
  },
  labelEdgeProximity: {
    basis: 'chosen', severity: 'secondary',
    note: 'Edge-labels overlapping nodes hurt readability, but the 4px floor is chosen, not validated against perception.',
  },
  minimumNodeSpacing: {
    basis: 'chosen', severity: 'secondary',
    note: 'Box clearance catches cramped layouts, but the 8px floor is a conservative implementation threshold rather than a perceptual constant.',
  },
  elementDensity: {
    basis: 'chosen', severity: 'secondary',
    note: 'Elements per canvas area distinguishes crowded marks from large boxes; the default band is a regression guard, not a universal aesthetic optimum.',
  },
  minimumTextContrast: {
    basis: 'standard', severity: 'secondary',
    note: 'The 4.5:1 floor follows WCAG AA normal-text contrast. Callers should supply resolved surface colors when a style uses non-default fills.',
  },
  whitespaceBalance: {
    basis: 'chosen', severity: 'secondary',
    note: 'A node/canvas fill band is a rough proxy for "too sparse / too dense"; the literature gives weak support and the band is hand-set.',
  },
  aspectRatio: {
    basis: 'sanity', severity: 'sanity',
    note: 'Aspect ratio is a guardrail against absurd canvases, not an aesthetic; Purchase did not find it drives comprehension.',
  },
}

// JUSTIFIED / SYMMETRIC BEND — a bend in the aesthetic hierarchy.
//
// Purchase found bends matter for comprehension, but not every bend is a defect.
// A bend that is part of a SYMMETRIC convergence (a fan-out/fan-in bundle, or a
// co-ranked mixed-label fan-in's converging dogleg) is "as good as" a straight
// line and must NOT be penalized: the bend is structurally necessary to converge
// (you cannot merge N spokes into one node without a turn), and the symmetry it
// buys — every reference layered drawer routes a fan this way, and our own
// fan-out emitter applySymmetricFanoutEmissions does too — offsets the small bend
// cost. Only UNJUSTIFIED / lone bends still cost. The geometric rubric encodes
// this exactly (src/layout-rubric.ts): bundle-certified bends are excluded from
// totalBends/maxBendsPerEdge — the SAME edges findRouteHitches treats as
// non-hitches — so the bend penalty and the HARD hitch-invariant agree on what
// counts as justified, while an off-lane jog with a clear straight lane (hitches)
// or a bend on a 'straight'-certified edge (unexplainedBends) stays a violation.

const GEOM_EPS = 1e-9

export function measureQuality(
  layout: RenderedLayout,
  options: QualityMeasurementOptions = {},
): QualityMetrics {
  const labelConflicts = measureRenderedLabelConflicts(layout)
  const graphEdges = layout.edges.map(edge => ({
    source: edge.from, target: edge.to, style: edge.visibility === 'hidden' ? 'invisible' as const : 'solid' as const,
    points: edge.path.map(([x, y]) => ({ x, y })),
  }))
  let bends = 0, length = 0
  for (const edge of layout.edges) {
    if (edge.visibility === 'hidden') continue
    let previous: readonly [number, number] | undefined
    for (let i = 1; i < edge.path.length; i++) {
      const a = edge.path[i - 1]!, b = edge.path[i]!
      const dx = b[0] - a[0], dy = b[1] - a[1], span = Math.hypot(dx, dy)
      if (span <= GEOM_EPS) continue
      const ray = [dx / span, dy / span] as const
      if (previous && (Math.abs(previous[0] * ray[1] - previous[1] * ray[0]) > GEOM_EPS || previous[0] * ray[0] + previous[1] * ray[1] < 0)) bends++
      previous = ray
      length += span
    }
  }
  return {
    ...(renderedPaintCertification(layout) ? { paintCertification: renderedPaintCertification(layout) } : {}),
    edgeCrossings: countEdgeCrossings(layout.edges),
    labelLegibility: measureLabelLegibility(layout),
    labelMeasurement: {
      measuredNodes: layout.nodes.filter(node => node.label && node.labelVisibility !== 'hidden' && node.labelVisibility !== 'semantic' && node.labelBounds).length,
      unmeasuredNodes: layout.nodes.filter(node => node.label && node.labelVisibility !== 'hidden' && node.labelVisibility !== 'semantic' && !node.labelBounds).length,
      hiddenNodes: layout.nodes.filter(node => node.label && node.labelVisibility === 'hidden').length,
      semanticNodes: layout.nodes.filter(node => node.label && node.labelVisibility === 'semantic').length,
      measuredEdges: layout.edges.filter(edge => edge.label?.bounds).length,
      unmeasuredEdges: layout.edges.filter(edge => edge.label && !edge.label.bounds).length,
      measuredLabels: (layout.labels ?? []).filter(label => label.text && label.visibility !== 'hidden' && label.visibility !== 'semantic' && label.bounds).length,
      unmeasuredLabels: (layout.labels ?? []).filter(label => label.text && label.visibility !== 'hidden' && label.visibility !== 'semantic' && !label.bounds).length,
      hiddenLabels: (layout.labels ?? []).filter(label => label.text && label.visibility === 'hidden').length,
      semanticLabels: (layout.labels ?? []).filter(label => label.text && label.visibility === 'semantic').length,
    },
    whitespaceBalance: measureWhitespaceBalance(layout),
    labelEdgeProximity: measureLabelEdgeProximity(layout),
    ...(labelConflicts ? { labelConflicts } : {}),
    routeOverlaps: { parallel: countParallelRouteOverlaps(graphEdges), opposing: countOpposingRouteOverlaps(graphEdges) },
    routeContacts: measureRouteContacts(graphEdges.map(edge => ({ points: edge.points, visible: edge.style !== 'invisible', ends: [edge.source, edge.target] }))),
    routeClearance: measureRouteClearance(layout, graphEdges),
    routeGeometry: { bends, length, area: layout.bounds.w * layout.bounds.h },
    minimumNodeSpacing: measureMinimumNodeSpacing(layout),
    elementDensity: measureElementDensity(layout),
    minimumTextContrast: measureMinimumTextContrast(options),
    aspectRatio: layout.bounds.h > 0 ? layout.bounds.w / layout.bounds.h : Infinity,
    nodeCount: layout.nodes.length,
    edgeCount: layout.edges.length,
  }
}

function measureRouteClearance(layout: RenderedLayout, edges: Parameters<typeof routeClearanceFindings>[0]): NonNullable<QualityMetrics['routeClearance']> {
  const boxes = [
    ...layout.nodes.map(node => ({ id: node.id, x: node.x, y: node.y, width: node.w, height: node.h })),
    ...layout.groups.map(group => ({ id: group.id, x: group.x, y: group.y, width: group.w, height: group.h, group: true })),
  ]
  const counts = { borderRuns: 0, terminalShafts: 0, cornerEnds: 0 }
  for (const finding of routeClearanceFindings(edges, boxes)) counts[`${finding.kind}s` as const]++
  return counts
}

export interface RankedViolation {
  metric: keyof typeof BOUND_PROVENANCE
  severity: ViolationSeverity
  message: string
}

export interface QualityVerdict {
  ok: boolean
  metrics: QualityMetrics
  /**
   * The same violations, each tagged with its evidence-based severity so a
   * consumer can weight a crossings violation above a whitespace one
   * (Purchase 1997/2002). Ordered primary → secondary → sanity.
   */
  ranked: RankedViolation[]
}

export function checkQuality(
  layout: RenderedLayout,
  bounds: QualityBounds = {},
  measurement: QualityMeasurementOptions = {},
): QualityVerdict {
  const b = { ...DEFAULT_BOUNDS, ...bounds }
  const m = measureQuality(layout, measurement)
  const ranked: RankedViolation[] = []
  const flag = (metric: keyof typeof BOUND_PROVENANCE, message: string) =>
    ranked.push({ metric, severity: BOUND_PROVENANCE[metric].severity, message })
  if (m.paintCertification && m.paintCertification.status !== 'passed') flag('paintCertification', `paint layout ${m.paintCertification.status}: ${m.paintCertification.issues.map(issue => issue.message).join('; ')}`)
  const visibleEdges = layout.edges.reduce((count, edge) => count + (edge.visibility === 'hidden' ? 0 : 1), 0)
  const pairs = Math.max(1, visibleEdges * (visibleEdges - 1) / 2)
  // A contact between unrelated routes hides at least one crossing.
  const contacts = (m.routeContacts?.touches ?? 0) + (m.routeContacts?.overlaps ?? 0), crossings = m.edgeCrossings + contacts
  if (crossings / pairs > b.maxCrossingsRatio) {
    flag('edgeCrossings', `edge crossings ${m.edgeCrossings}${contacts ? ` + ${contacts} unrelated contacts` : ''}/${pairs} (${(crossings / pairs * 100).toFixed(1)}%) > cap ${(b.maxCrossingsRatio * 100).toFixed(1)}%`)
  }
  if (m.labelLegibility < b.minLabelLegibility) {
    flag('labelLegibility', `label legibility ${(m.labelLegibility * 100).toFixed(0)}% < min ${(b.minLabelLegibility * 100).toFixed(0)}%`)
  }
  if (m.labelMeasurement.unmeasuredNodes > 0) {
    flag('labelLegibility', `label fit unmeasured for ${m.labelMeasurement.unmeasuredNodes} visible labels`)
  }
  if (m.labelMeasurement.unmeasuredEdges > 0) {
    flag('labelEdgeProximity', `edge-label clearance unmeasured for ${m.labelMeasurement.unmeasuredEdges} labels`)
  }
  if (m.labelMeasurement.unmeasuredLabels > 0) {
    flag('labelLegibility', `label fit unmeasured for ${m.labelMeasurement.unmeasuredLabels} painted labels`)
  }
  // Data plots preserve authored positions inside a fixed plot. Occupied mark
  // area is diagnostic; enlarging/moving marks to hit a box-fill band corrupts
  // their meaning. Box-based diagrams retain the existing density gate.
  const fixedDataPlot = layout.kind === 'quadrant' || layout.kind === 'xychart' || layout.kind === 'radar'
  if ((!fixedDataPlot || bounds.whitespaceBand !== undefined) && (m.whitespaceBalance < b.whitespaceBand[0] || m.whitespaceBalance > b.whitespaceBand[1])) {
    flag('whitespaceBalance', `whitespace balance ${(m.whitespaceBalance * 100).toFixed(1)}% outside band [${b.whitespaceBand[0] * 100}–${b.whitespaceBand[1] * 100}]%`)
  }
  if (m.labelEdgeProximity < b.minLabelEdgeProximity) {
    flag('labelEdgeProximity', `edge-label clearance ${m.labelEdgeProximity}px < min ${b.minLabelEdgeProximity}px`)
  }
  if (m.nodeCount >= 2 && m.minimumNodeSpacing < b.minNodeSpacing) {
    flag('minimumNodeSpacing', `minimum node spacing ${m.minimumNodeSpacing}px < min ${b.minNodeSpacing}px`)
  }
  if (m.nodeCount > 0 && (m.elementDensity < b.elementDensityBand[0] || m.elementDensity > b.elementDensityBand[1])) {
    flag('elementDensity', `element density ${m.elementDensity.toFixed(2)} outside band [${b.elementDensityBand[0]}–${b.elementDensityBand[1]}] per 10,000px²`)
  }
  if (m.minimumTextContrast === null) {
    flag('minimumTextContrast', 'minimum text contrast is unmeasurable because one or more requested paints could not be resolved')
  } else if (m.minimumTextContrast < b.minTextContrast) {
    flag('minimumTextContrast', `minimum text contrast ${m.minimumTextContrast.toFixed(2)}:1 < min ${b.minTextContrast}:1`)
  }
  if (m.aspectRatio < b.aspectBand[0] || m.aspectRatio > b.aspectBand[1]) {
    flag('aspectRatio', `aspect ratio ${m.aspectRatio.toFixed(2)} outside band [${b.aspectBand[0]}–${b.aspectBand[1]}]`)
  }
  const order: Record<ViolationSeverity, number> = { primary: 0, secondary: 1, sanity: 2 }
  ranked.sort((x, y) => order[x.severity] - order[y.severity])
  return { ok: ranked.length === 0, metrics: m, ranked }
}

// ---- spacing / density / contrast ----------------------------------------

interface SpacingItem { node: RenderedLayoutNode; box: Rectangle }
interface SpacingTree { box: Rectangle; items?: SpacingItem[]; left?: SpacingTree; right?: SpacingTree }

function unionBoxes(items: readonly SpacingItem[]): Rectangle {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const item of items) {
    minX = Math.min(minX, item.box.x)
    minY = Math.min(minY, item.box.y)
    maxX = Math.max(maxX, item.box.right)
    maxY = Math.max(maxY, item.box.bottom)
  }
  return rectangleFromSize(minX, minY, maxX - minX, maxY - minY)
}

function buildSpacingTree(items: SpacingItem[]): SpacingTree {
  const box = unionBoxes(items)
  if (items.length <= 8) return { box, items }
  const axis = box.width >= box.height ? 'x' : 'y'
  const sorted = [...items].sort((a, b) =>
    (axis === 'x' ? a.box.x + a.box.width / 2 - b.box.x - b.box.width / 2 : a.box.y + a.box.height / 2 - b.box.y - b.box.height / 2)
    || compareCodePointStrings(a.node.id, b.node.id))
  const middle = Math.floor(sorted.length / 2)
  return { box, left: buildSpacingTree(sorted.slice(0, middle)), right: buildSpacingTree(sorted.slice(middle)) }
}

interface XyMarkIdentity { type: 'bar' | 'line'; series: number; point: number }
interface RadarMarkIdentity { curve: string; vertex: number }

function xyMarkIdentity(node: RenderedLayoutNode): XyMarkIdentity | undefined {
  const match = node.id.match(/^(bar|line)#(\d+):pt#(\d+)$/)
  if (!match) return undefined
  return { type: match[1] as XyMarkIdentity['type'], series: Number(match[2]), point: Number(match[3]) }
}

function radarMarkIdentity(node: RenderedLayoutNode): RadarMarkIdentity | undefined {
  const match = node.id.match(/^dot:(.+):(\d+)$/)
  if (!match) return undefined
  return { curve: match[1]!, vertex: Number(match[2]) }
}

function spacingComparable(kind: RenderedLayout['kind'], a: RenderedLayoutNode, b: RenderedLayoutNode): boolean {
  if (kind === 'quadrant' && a.dataPosition && b.dataPosition &&
      a.dataPosition.x === b.dataPosition.x && a.dataPosition.y === b.dataPosition.y) return false
  if (kind === 'xychart') {
    const left = xyMarkIdentity(a)
    const right = xyMarkIdentity(b)
    if (!left || !right) return true
    // A bar and line at the same data coordinate deliberately occupy the same
    // plot space. Grouped bars deliberately touch within a category, and two
    // line series may coincide at that category. Keep within-series and
    // cross-category clearance measurable while excluding those chart-specific
    // arrangements from generic box-spacing penalties.
    if (left.type !== right.type) return left.point !== right.point
    return left.series === right.series || left.point !== right.point
  }
  if (kind === 'radar') {
    const left = radarMarkIdentity(a)
    const right = radarMarkIdentity(b)
    if (!left || !right) return true
    // Curves share one vertex slot per axis by design. Coincident values from
    // different curves are data overlays, not a layout-spacing defect.
    const coincident = a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h
    return left.curve === right.curve || left.vertex !== right.vertex || !coincident
  }
  return true
}

function nearestAcross(a: SpacingTree, b: SpacingTree, kind: RenderedLayout['kind'], current: number): number {
  if (rectDistance(a.box, b.box) >= current) return current
  if (a.items && b.items) {
    for (const left of a.items) for (const right of b.items) {
      if (!spacingComparable(kind, left.node, right.node)) continue
      current = Math.min(current, rectDistance(left.box, right.box))
      if (current === 0) return 0
    }
    return current
  }
  const splitA = !b.items && a.items ? false : !a.items && (b.items || a.box.width * a.box.height >= b.box.width * b.box.height)
  if (splitA) {
    current = nearestAcross(a.left!, b, kind, current)
    return nearestAcross(a.right!, b, kind, current)
  }
  current = nearestAcross(a, b.left!, kind, current)
  return nearestAcross(a, b.right!, kind, current)
}

function nearestWithin(tree: SpacingTree, kind: RenderedLayout['kind'], current = Infinity): number {
  if (tree.items) {
    for (let i = 0; i < tree.items.length; i++) for (let j = i + 1; j < tree.items.length; j++) {
      const a = tree.items[i]!, b = tree.items[j]!
      if (!spacingComparable(kind, a.node, b.node)) continue
      current = Math.min(current, rectDistance(a.box, b.box))
      if (current === 0) return 0
    }
    return current
  }
  current = nearestWithin(tree.left!, kind, current)
  if (current === 0) return 0
  current = nearestWithin(tree.right!, kind, current)
  if (current === 0) return 0
  return nearestAcross(tree.left!, tree.right!, kind, current)
}

function measureMinimumNodeSpacing(layout: RenderedLayout): number {
  if (layout.nodes.length < 2) return Infinity
  const items = layout.nodes.map(node => ({ node, box: nodeBox(node) }))
  return nearestWithin(buildSpacingTree(items), layout.kind)
}

function measureElementDensity(layout: RenderedLayout): number {
  const area = layout.bounds.w * layout.bounds.h
  if (area <= 0) return Infinity
  return (layout.nodes.length + layout.edges.length) / (area / 10_000)
}

type Rgb = readonly [number, number, number]
type Rgba = readonly [number, number, number, number]

function cssRgba(value: string): Rgba | undefined {
  return tryParseCssColor(value) ?? undefined
}

function contrastRatio(a: Rgb, b: Rgb): number {
  return luminanceContrastRatio(srgbRelativeLuminance(a), srgbRelativeLuminance(b))
}

function composite(foreground: Rgba, background: Rgb): Rgb {
  const alpha = foreground[3]
  return [0, 1, 2].map(index => foreground[index]! * alpha + background[index]! * (1 - alpha)) as unknown as Rgb
}

function opaqueBackground(value: string): Rgb | undefined {
  const parsed = cssRgba(value)
  return parsed && parsed[3] === 1 ? [parsed[0], parsed[1], parsed[2]] : undefined
}

function pairContrast(foregroundValue: string, backgroundValue: string, canvasValue: string): number | undefined {
  const foreground = cssRgba(foregroundValue)
  const surface = cssRgba(backgroundValue)
  const canvas = opaqueBackground(canvasValue)
  if (!foreground || !surface || !canvas) return undefined
  const background = composite(surface, canvas)
  return contrastRatio(composite(foreground, background), background)
}

function measureMinimumTextContrast(options: QualityMeasurementOptions): number | null {
  if (options.textPairs !== undefined) {
    if (options.textPairs.length === 0) return null
    const canvas = options.background ?? '#FFFFFF'
    let minimum = Infinity
    for (const pair of options.textPairs) {
      const ratio = pairContrast(pair.foreground, pair.background, canvas)
      if (ratio === undefined) return null
      minimum = Math.min(minimum, ratio)
    }
    return minimum
  }
  const foreground = cssRgba(options.foreground ?? '#27272A')
  const background = opaqueBackground(options.background ?? '#FFFFFF')
  if (!foreground || !background) return null
  const requestedSurfaces = options.surfaces ?? []
  const parsedSurfaces = requestedSurfaces.map(cssRgba)
  if (parsedSurfaces.some(surface => surface === undefined)) return null
  let minimum = contrastRatio(composite(foreground, background), background)
  for (const surface of parsedSurfaces) {
    const resolved = composite(surface!, background)
    minimum = Math.min(minimum, contrastRatio(composite(foreground, resolved), resolved))
  }
  return minimum
}

// ---- crossings -----------------------------------------------------------

function countEdgeCrossings(edges: RenderedLayoutEdge[]): number {
  return countPolylineCrossings(edges.map(edge => ({
    points: edge.path.map(([x, y]) => ({ x, y })), visible: edge.visibility !== 'hidden',
  })))
}

// ---- label legibility -----------------------------------------------------

function measureLabelLegibility(layout: RenderedLayout): number {
  const canvas = { x: 0, y: 0, w: layout.bounds.w, h: layout.bounds.h }
  const labels = [
    ...layout.nodes.map(node => ({ text: node.label, bounds: node.labelBounds, container: node.labelContainer ?? { x: node.x, y: node.y, w: node.w, h: node.h }, visibility: node.labelVisibility })),
    ...(layout.labels ?? []).map(label => ({ ...label, container: label.container ?? canvas })),
  ]
  const measured = labels.filter(label => label.text && label.visibility !== 'hidden' && label.visibility !== 'semantic' && label.bounds)
  if (measured.length === 0) return 1
  let fits = 0
  for (const n of measured) {
    const text = n.bounds!
    const region = n.container
    if (text.x >= region.x - GEOM_EPS && text.y >= region.y - GEOM_EPS &&
        text.x + text.w <= region.x + region.w + GEOM_EPS && text.y + text.h <= region.y + region.h + GEOM_EPS) fits++
  }
  return fits / measured.length
}

// ---- whitespace balance --------------------------------------------------

function measureWhitespaceBalance(layout: RenderedLayout): number {
  const total = layout.bounds.w * layout.bounds.h
  if (total <= 0) return 0
  let filled = 0
  for (const n of layout.nodes) filled += n.w * n.h
  return Math.min(1, filled / total)
}

// ---- edge-label proximity ------------------------------------------------

type Point = [number, number]

function nodeBox(n: RenderedLayoutNode): Rectangle {
  return rectangleFromSize(n.x, n.y, n.w, n.h)
}

function rectDistance(a: Rectangle, b: Rectangle): number {
  const dx = Math.max(0, Math.max(a.x - b.right, b.x - a.right))
  const dy = Math.max(0, Math.max(a.y - b.bottom, b.y - a.bottom))
  return Math.hypot(dx, dy)
}

function pointInRect(p: Point, r: Rectangle): boolean {
  return p[0] >= r.x && p[0] <= r.right && p[1] >= r.y && p[1] <= r.bottom
}

function pointToRectDistance(p: Point, r: Rectangle): number {
  const dx = Math.max(0, Math.max(r.x - p[0], p[0] - r.right))
  const dy = Math.max(0, Math.max(r.y - p[1], p[1] - r.bottom))
  return Math.hypot(dx, dy)
}

function pointToSegmentDistance(p: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const lenSq = dx * dx + dy * dy
  if (lenSq === 0) return Math.hypot(p[0] - a[0], p[1] - a[1])

  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq))
  const projX = a[0] + t * dx
  const projY = a[1] + t * dy
  return Math.hypot(p[0] - projX, p[1] - projY)
}

function segmentsIntersectInclusive(a: Point, b: Point, c: Point, d: Point): boolean {
  const orient = (p: Point, q: Point, r: Point): number =>
    (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
  const onSegment = (p: Point, q: Point, r: Point): boolean =>
    q[0] >= Math.min(p[0], r[0]) - GEOM_EPS && q[0] <= Math.max(p[0], r[0]) + GEOM_EPS &&
    q[1] >= Math.min(p[1], r[1]) - GEOM_EPS && q[1] <= Math.max(p[1], r[1]) + GEOM_EPS

  const o1 = orient(a, b, c)
  const o2 = orient(a, b, d)
  const o3 = orient(c, d, a)
  const o4 = orient(c, d, b)
  if (Math.abs(o1) <= GEOM_EPS && onSegment(a, c, b)) return true
  if (Math.abs(o2) <= GEOM_EPS && onSegment(a, d, b)) return true
  if (Math.abs(o3) <= GEOM_EPS && onSegment(c, a, d)) return true
  if (Math.abs(o4) <= GEOM_EPS && onSegment(c, b, d)) return true
  return (o1 > 0) !== (o2 > 0) && (o3 > 0) !== (o4 > 0)
}

function segmentIntersectsRect(a: Point, b: Point, r: Rectangle): boolean {
  if (pointInRect(a, r) || pointInRect(b, r)) return true

  const topLeft: Point = [r.x, r.y]
  const topRight: Point = [r.right, r.y]
  const bottomRight: Point = [r.right, r.bottom]
  const bottomLeft: Point = [r.x, r.bottom]
  return segmentsIntersectInclusive(a, b, topLeft, topRight) ||
    segmentsIntersectInclusive(a, b, topRight, bottomRight) ||
    segmentsIntersectInclusive(a, b, bottomRight, bottomLeft) ||
    segmentsIntersectInclusive(a, b, bottomLeft, topLeft)
}

function rectToSegmentDistance(r: Rectangle, a: Point, b: Point): number {
  if (segmentIntersectsRect(a, b, r)) return 0

  const corners: Point[] = [
    [r.x, r.y],
    [r.right, r.y],
    [r.right, r.bottom],
    [r.x, r.bottom],
  ]
  return Math.min(
    pointToRectDistance(a, r),
    pointToRectDistance(b, r),
    ...corners.map(c => pointToSegmentDistance(c, a, b)),
  )
}

function measureLabelEdgeProximity(layout: RenderedLayout): number {
  let min = Infinity
  const labels = layout.edges
    .filter((e): e is RenderedLayoutEdge & { label: NonNullable<RenderedLayoutEdge['label']> & { bounds: RenderedLabelBounds } } => e.label?.bounds !== undefined)
    .map(e => ({ edge: e, box: rectangleFromSize(e.label.bounds.x, e.label.bounds.y, e.label.bounds.w, e.label.bounds.h) }))

  for (const { edge, box } of labels) {
    for (const n of layout.nodes) {
      if (n.id === edge.from || n.id === edge.to) continue
      const d = rectDistance(box, nodeBox(n))
      if (d < min) min = d
    }
  }
  for (let i = 0; i < labels.length; i++) {
    for (let j = i + 1; j < labels.length; j++) {
      const d = rectDistance(labels[i]!.box, labels[j]!.box)
      if (d < min) min = d
    }
  }
  for (const { edge, box } of labels) {
    for (const other of layout.edges) {
      if (other === edge || other.visibility === 'hidden') continue
      for (let i = 0; i < other.path.length - 1; i++) {
        const d = rectToSegmentDistance(box, other.path[i]!, other.path[i + 1]!)
        if (d < min) min = d
      }
    }
  }
  return min
}
