/**
 * Ugly-layout detector — finds the defects defined in docs/design/system/ugly-layouts.md
 * in RENDERED output (SVG, PNG, ASCII), not the internal geometry. See that doc
 * for the definition of each defect.
 *
 * SVG is authoritative (vector paths + shapes recover exactly). PNG is a faithful
 * raster of an SVG, so its check analyses the source SVG plus a coarse pixel
 * orthogonality pass. ASCII is a glyph grid, so detection uses the renderer's
 * region metadata to find edge glyphs inside node interiors.
 */
import { onShapeOutline } from '../../src/layout-rubric.ts'
import { graphemes } from '../../src/shared/graphemes.ts'
import { visualWidth } from '../../src/ascii/width.ts'
import type { EdgeMarker, EdgeStyle, NodeShape, PositionedEdge, PositionedNode } from '../../src/types.ts'
import { countPolylineCrossings } from '../../src/shared/edge-crossings.ts'
import { routeCandidateMarkersClear } from '../../src/layout/route-marker-clearance.ts'
import { resolveRenderStyle } from '../../src/styles.ts'
import { textCollisions, type Painting } from '../shared/painted-text.ts'
import { DRAWABLE_PAINT_FAILURES, type PaintCertificationIssue, type PaintLayoutCertification } from '../../src/scene/paint-certification.ts'
import type { PngRasterWarning } from '../../src/shared/png-font-warnings.ts'
import type { TerminalLayoutCertification } from '../../src/ascii/terminal-certification.ts'

export interface Finding { kind: string; severity: 'hard' | 'soft'; detail: string }

// Evidence-based impact order, mirroring the QualityBounds provenance
// (src/agent/quality.ts BOUND_PROVENANCE, grounded in Purchase 1997/2002):
// readability-destroying defects (edges through nodes, overlaps) outrank
// routing-shape defects (diagonals, hitches, floating endpoints), which outrank
// raster-only sanity hints. detect()/detectSvg()/detectAscii() sort by this so
// the worst finding is read first instead of in discovery order.
const IMPACT_RANK: Record<string, number> = {
  'edge-through-node': 0, 'ascii-edge-through-node': 0, 'ascii-label-corrupted': 0, 'node-overlap': 0, 'text-over-text': 0,
  'diagonal-segment': 1, 'hitch': 1, 'floating-endpoint': 1,
  'png-diagonal-ink': 2,
}

export function findingRank(kind: string): number {
  return IMPACT_RANK[kind] ?? 1
}

/** Stable sort of findings by evidence-based impact (then discovery order). */
export function sortByImpact(findings: Finding[]): Finding[] {
  return findings
    .map((f, i) => [f, i] as const)
    .sort(([a, ai], [b, bi]) => (findingRank(a.kind) - findingRank(b.kind)) || (ai - bi))
    .map(([f]) => f)
}
export interface RNode { id: string; shape: NodeShape; x: number; y: number; w: number; h: number }
/** `start`/`end` name the drawn endpoint markers; absent means none. */
export interface REdge { from: string; to: string; pts: { x: number; y: number }[]; label?: string; style?: EdgeStyle; strokeWidth?: number; start?: EdgeMarker; end?: EdgeMarker }
interface RLabel { x: number; y: number; w: number; h: number; edge?: number }
export interface Rendered { nodes: RNode[]; edges: REdge[]; labels?: RLabel[] }

const EPS = 1.0 // a segment shorter than this on the off-axis is "axis-aligned"

function asPositioned(n: RNode): PositionedNode {
  return { id: n.id, label: n.id, shape: n.shape, x: n.x, y: n.y, width: n.w, height: n.h }
}

function asPositionedEdge(e: REdge): PositionedEdge {
  return {
    source: e.from, target: e.to, label: e.label, style: e.style ?? 'solid', points: e.pts,
    hasArrowStart: e.start !== undefined, hasArrowEnd: e.end !== undefined, startMarker: e.start, endMarker: e.end,
  }
}

/** Self-contained "does segment a→b pass through node n's body?" (rubric parity:
 *  shape footprint inset by a graze tolerance so a tangent on the outline is OK). */
function segmentThroughNode(a: { x: number; y: number }, b: { x: number; y: number }, n: RNode): boolean {
  const GRAZE = 2.5
  const x0 = n.x + GRAZE, y0 = n.y + GRAZE, x1 = n.x + n.w - GRAZE, y1 = n.y + n.h - GRAZE
  if (x1 <= x0 || y1 <= y0) return false
  // sample the segment; a point strictly inside the (inset) body, shape-aware
  const steps = Math.max(2, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 3))
  const cx = n.x + n.w / 2, cy = n.y + n.h / 2, hw = n.w / 2 - GRAZE, hh = n.h / 2 - GRAZE
  for (let i = 1; i < steps; i++) {
    const t = i / steps, px = a.x + (b.x - a.x) * t, py = a.y + (b.y - a.y) * t
    const dx = Math.abs(px - cx), dy = Math.abs(py - cy)
    let inside = dx < hw && dy < hh // rect/default
    if (n.shape === 'diamond') inside = dx / hw + dy / hh < 1
    else if (n.shape === 'circle' || n.shape === 'doublecircle' || n.shape === 'stadium' || n.shape === 'rounded')
      inside = (dx / hw) ** 2 + (dy / hh) ** 2 < 1
    if (inside) return true
  }
  return false
}

/** A short jog alone does not prove a defect. Test the two existing lanes
 * and their midpoint against the rendered ink, without trusting certificates.
 * Keep endpoint attachment, orthogonality and crossings; occupied parallel
 * lanes and foreign label halos are obstacles too. */
function clearHitchAlternative(d: Rendered, edge: REdge, start: number, horizontal: boolean): boolean {
  const a = edge.pts[start]!, b = edge.pts[start + 3]!
  const cross = horizontal ? 'y' : 'x', main = horizontal ? 'x' : 'y'
  const edgeIndex = d.edges.indexOf(edge), involved = new Set([edgeIndex])
  const routes = d.edges.map(e => ({ points: e.pts }))
  const originalCrossings = countPolylineCrossings(routes, involved)
  for (const lane of [a[cross], b[cross], (a[cross] + b[cross]) / 2]) {
    const first = { ...a, [cross]: lane }, last = { ...b, [cross]: lane }
    // Moving an internal join would also change an adjacent segment. This
    // local proof only replaces the three inspected runs.
    if ((start > 0 && first[cross] !== a[cross])
      || (start + 4 < edge.pts.length && last[cross] !== b[cross])) continue
    const points = [...edge.pts.slice(0, start), first, last, ...edge.pts.slice(start + 4)]
    if (points.slice(1).some((p, i) => Math.abs(p.x - points[i]!.x) > EPS && Math.abs(p.y - points[i]!.y) > EPS)) continue
    const source = d.nodes.find(n => n.id === edge.from), target = d.nodes.find(n => n.id === edge.to)
    if (!source || !target || !onShapeOutline(asPositioned(source), points[0]!, 1.5)
      || !onShapeOutline(asPositioned(target), points.at(-1)!, 1.5)) continue
    const lo = Math.min(first[main], last[main]), hi = Math.max(first[main], last[main])
    const intersects = (box: { x: number; y: number; w: number; h: number }, padding: number): boolean => {
      const low = box[main] - padding, high = low + (horizontal ? box.w : box.h) + 2 * padding
      const side = box[cross] - padding, far = side + (horizontal ? box.h : box.w) + 2 * padding
      return lane > side && lane < far && Math.min(hi, high) - Math.max(lo, low) > EPS
    }
    if (d.nodes.some(n => n.id !== edge.from && n.id !== edge.to && intersects(n, 4))) continue
    if (d.labels?.some(label => label.edge === edgeIndex ? !intersects(label, 0) : intersects(label, 0))) continue
    if (d.edges.some(other => other !== edge && other.pts.slice(1).some((q, i) => {
      const p = other.pts[i]!
      return Math.abs(p[cross] - q[cross]) <= EPS && Math.abs(p[cross] - lane) < 4
        && Math.min(hi, Math.max(p[main], q[main])) - Math.max(lo, Math.min(p[main], q[main])) > EPS
    }))) continue
    const candidate = routes.map((route, index) => index === edgeIndex ? { points } : route)
    if (countPolylineCrossings(candidate, involved) > originalCrossings) continue
    // The engine refuses a lane whose moved arrowhead would not clear another
    // drawn marker; such a lane is no suggestion, and the jog no hitch.
    const peers = d.edges.map(asPositionedEdge)
    const style = { ...resolveRenderStyle({}), lineWidth: (edge.strokeWidth ?? 1) / (edge.style === 'thick' ? 2 : 1) }
    if (routeCandidateMarkersClear(peers[edgeIndex]!, points, peers, style)) return true
  }
  return false
}

/** Core geometric detector over a normalized rendered diagram. */
export function detect(d: Rendered): Finding[] {
  const out: Finding[] = []
  const byId = new Map(d.nodes.map(n => [n.id, n]))
  for (const e of d.edges) {
    if (e.pts.length < 2) continue
    // diagonal segments
    for (let i = 1; i < e.pts.length; i++) {
      const dx = Math.abs(e.pts[i]!.x - e.pts[i - 1]!.x), dy = Math.abs(e.pts[i]!.y - e.pts[i - 1]!.y)
      if (dx > EPS && dy > EPS) out.push({ kind: 'diagonal-segment', severity: 'hard', detail: `${e.from}->${e.to} segment ${i}` })
    }
    // floating endpoints (not on the connected node's outline)
    const ends: Array<[RNode | undefined, { x: number; y: number }]> = [[byId.get(e.from), e.pts[0]!], [byId.get(e.to), e.pts[e.pts.length - 1]!]]
    for (const [n, p] of ends) {
      if (n && !onShapeOutline(asPositioned(n), p, 1.5)) out.push({ kind: 'floating-endpoint', severity: 'hard', detail: `${e.from}->${e.to} endpoint off ${n.id} outline` })
    }
    // edge through a non-endpoint node
    for (const n of d.nodes) {
      if (n.id === e.from || n.id === e.to) continue
      for (let i = 1; i < e.pts.length; i++) {
        if (segmentThroughNode(e.pts[i - 1]!, e.pts[i]!, n)) { out.push({ kind: 'edge-through-node', severity: 'hard', detail: `${e.from}->${e.to} crosses ${n.id}` }); break }
      }
    }
    // hitch: a short jog between two collinear runs (>=4 points, middle seg tiny
    // & perpendicular). The jog must clear the curved/pointed-shape CLIP_FLOOR:
    // attaching to a circle/diamond outline legitimately offsets the endpoint by
    // up to ~1.5px, and that sub-pixel wobble is not a visible dogleg.
    const CLIP_FLOOR = 1.5
    for (let i = 2; i < e.pts.length - 1; i++) {
      const a = e.pts[i - 2]!, b = e.pts[i - 1]!, c = e.pts[i]!, dd = e.pts[i + 1]!
      const run1Horiz = Math.abs(a.y - b.y) < EPS, run2Horiz = Math.abs(c.y - dd.y) < EPS
      const jog = Math.hypot(c.x - b.x, c.y - b.y)
      const run1 = Math.hypot(b.x - a.x, b.y - a.y), run2 = Math.hypot(dd.x - c.x, dd.y - c.y)
      const run1Vert = Math.abs(a.x - b.x) < EPS, run2Vert = Math.abs(c.x - dd.x) < EPS
      const horizontal = run1Horiz && run2Horiz && Math.abs(a.y - dd.y) < 6
      const vertical = run1Vert && run2Vert && Math.abs(a.x - dd.x) < 6
      if ((horizontal || vertical) && jog > CLIP_FLOOR && jog < 8 && run1 > 16 && run2 > 16
        && clearHitchAlternative(d, e, i - 2, horizontal))
        out.push({ kind: 'hitch', severity: 'hard', detail: `${e.from}->${e.to} ${jog.toFixed(1)}px jog on a clear lane` })
    }
  }
  // node overlaps
  for (let i = 0; i < d.nodes.length; i++) for (let j = i + 1; j < d.nodes.length; j++) {
    const a = d.nodes[i]!, b = d.nodes[j]!
    const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
    if (ox > 1 && oy > 1) out.push({ kind: 'node-overlap', severity: 'hard', detail: `${a.id} overlaps ${b.id} (${Math.round(ox * oy)}px²)` })
  }
  return sortByImpact(out)
}

// --------------------------------------------------------------------------
// SVG adapter — parse our renderer's output into the normalized form.
// --------------------------------------------------------------------------
function num(s: string | undefined): number { return s ? parseFloat(s) : NaN }

export function parseSvg(svg: string): Rendered {
  const nodes: RNode[] = []
  // node groups: <g class="node ..." data-id="X" ... data-shape="S"> <shape .../>
  const nodeRe = /<g class="node[^"]*"[^>]*?data-id="([^"]*)"[^>]*?data-shape="([^"]*)"[^>]*?>([\s\S]*?)<\/g>/g
  let m: RegExpExecArray | null
  while ((m = nodeRe.exec(svg))) {
    const [, id, shape, body] = m
    // A node's footprint is the UNION of every primitive in its group, not just
    // the first. Multi-primitive shapes (a cylinder = body rect + two cap
    // ellipses) under-measure if you take one rect, which makes an edge landing
    // on the cap read as a floating endpoint. Union covers all shapes uniformly.
    let lo = [Infinity, Infinity], hi = [-Infinity, -Infinity]
    const grow = (x0: number, y0: number, x1: number, y1: number) => {
      lo = [Math.min(lo[0]!, x0), Math.min(lo[1]!, y0)]; hi = [Math.max(hi[0]!, x1), Math.max(hi[1]!, y1)]
    }
    for (const r of body!.matchAll(/<rect[^>]*?x="([\d.-]+)"[^>]*?y="([\d.-]+)"[^>]*?width="([\d.-]+)"[^>]*?height="([\d.-]+)"/g))
      grow(num(r[1]), num(r[2]), num(r[1]) + num(r[3]), num(r[2]) + num(r[4]))
    for (const e of body!.matchAll(/<ellipse[^>]*?cx="([\d.-]+)"[^>]*?cy="([\d.-]+)"[^>]*?rx="([\d.-]+)"[^>]*?ry="([\d.-]+)"/g))
      grow(num(e[1]) - num(e[3]), num(e[2]) - num(e[4]), num(e[1]) + num(e[3]), num(e[2]) + num(e[4]))
    for (const p of body!.matchAll(/<polygon[^>]*?points="([^"]+)"/g)) {
      const ps = p[1]!.trim().split(/\s+/).map(q => q.split(',').map(Number))
      grow(Math.min(...ps.map(q => q[0]!)), Math.min(...ps.map(q => q[1]!)), Math.max(...ps.map(q => q[0]!)), Math.max(...ps.map(q => q[1]!)))
    }
    if (lo[0]! < hi[0]! && lo[1]! < hi[1]!) nodes.push({ id: id!, shape: shape as NodeShape, x: lo[0]!, y: lo[1]!, w: hi[0]! - lo[0]!, h: hi[1]! - lo[1]! })
  }
  const edges: REdge[] = []
  // Edge carriers: read attributes by name, since their order is the
  // writer's, not a contract.
  for (const tag of svg.matchAll(/<(polyline|path)\b([^>]*)>/g)) {
    const attrs = new Map([...tag[2]!.matchAll(/([A-Za-z_:][-A-Za-z0-9_:.]*)="([^"]*)"/g)].map(a => [a[1]!, a[2]!]))
    if (!(attrs.get('class') ?? '').split(/\s+/).includes('edge')) continue
    const from = attrs.get('data-from'), to = attrs.get('data-to')
    if (from === undefined || to === undefined) continue
    const marker = (end: 'start' | 'end'): EdgeMarker | undefined => attrs.get(`data-arrow-${end}`) === 'true' ? (attrs.get(`data-marker-${end}`) ?? 'arrow') as EdgeMarker : undefined
    const drawn = {
      label: attrs.get('data-label'), style: (attrs.get('data-style') ?? 'solid') as EdgeStyle,
      strokeWidth: num(attrs.get('stroke-width')) || 1, start: marker('start'), end: marker('end'),
    }
    if (tag[1] === 'polyline') {
      const points = attrs.get('points')
      if (!points) continue
      const pts = points.trim().split(/\s+/).map(p => { const [x, y] = p.split(',').map(Number); return { x: x!, y: y! } })
      edges.push({ from, to, pts, ...drawn })
    } else {
      // path-form edges (bendRadius>0): take M/L corner points; a rounded
      // corner `Q c e` contributes its control point c, the corner of the
      // orthogonal route it rounds (its end e lies on the next run). Other
      // arcs are approximated by their endpoints.
      const coords = [...(attrs.get('d') ?? '').matchAll(/([MLQ])\s*([\d.-]+)[ ,]([\d.-]+)/g)].map(c => ({ x: num(c[2]), y: num(c[3]) }))
      if (coords.length >= 2) edges.push({ from, to, pts: coords, ...drawn })
    }
  }
  const labels: RLabel[] = [], assigned = new Set<number>()
  for (const group of svg.matchAll(/<g class="edge-label"([^>]*)>([\s\S]*?)<\/g>/g)) {
    const attrs = new Map([...group[1]!.matchAll(/([\w-]+)="([^"]*)"/g)].map(a => [a[1]!, a[2]!]))
    const edge = edges.findIndex((e, i) => !assigned.has(i) && e.from === attrs.get('data-from') && e.to === attrs.get('data-to') && e.label === attrs.get('data-label'))
    if (edge >= 0) assigned.add(edge)
    const halo = group[2]!.match(/<rect class="edge-label-halo"[^>]*x="([\d.-]+)"[^>]*y="([\d.-]+)"[^>]*width="([\d.-]+)"[^>]*height="([\d.-]+)"/)
    if (halo) labels.push({ x: num(halo[1]), y: num(halo[2]), w: num(halo[3]), h: num(halo[4]), ...(edge >= 0 ? { edge } : {}) })
  }
  return { nodes, edges, labels }
}

export function detectSvg(svg: string): Finding[] { return detect(parseSvg(svg)) }

/** Severity of text drawn over other text: it hides content, so a finished
 * render must have none (docs/contributing/diagram-quality.md, "What we
 * detect"). */
const TEXT_OVER_TEXT: Finding['severity'] = 'hard'

/** Text other paint covers, in the painting of any family's render
 * (eval/shared/painted-text.ts): two texts whose glyphs overlap, and text
 * drawn over another subject's mark. A mark through a label leaves it
 * readable with effort, so text-over-mark is soft. */
export function detectText(painting: Painting): Finding[] {
  return sortByImpact(textCollisions(painting).map(c => ({ kind: c.kind, severity: c.kind === 'text-over-text' ? TEXT_OVER_TEXT : 'soft', detail: c.detail })))
}

/** The final paint certification a render issued with its SVG
 * (src/scene/paint-certification.ts), read as findings. A failed proof is a
 * drawing whose artwork covers or crosses other artwork (covered text or
 * markers, a connector across an unrelated card, text past its region) or
 * paint past the canvas: each failing issue is a hard `paint-uncertified`
 * finding. An unverified proof only marks where the proof stops (a rough
 * backend, a potential overlap it cannot decide), so it is no finding. A
 * connector across a card that the markup or group checks already report
 * for the same route and obstacle (`edge-through-node`, `foreignGroupPass`)
 * is not counted again. */
export function detectPaintCertification(certification: Pick<PaintLayoutCertification, 'status' | 'issues'> | undefined, reported: readonly Finding[] = []): Finding[] {
  if (certification?.status !== 'failed') return []
  let failing = certification.issues.filter(issue => DRAWABLE_PAINT_FAILURES.has(issue.code))
  // The only other failure is retained paint the final viewport clips.
  if (!failing.length) failing = certification.issues.filter(issue => issue.code === 'UNMEASURED_PAINT' && issue.message.startsWith('Final viewport'))
  if (!failing.length) return [{ kind: 'paint-uncertified', severity: 'hard', detail: 'final paint certification failed past its bounded issue list' }]
  const subject = (id: string | undefined) => id?.slice(id.indexOf(':') + 1).replace(/#\d+$/, '')
  const alreadyReported = (issue: PaintCertificationIssue) => {
    if (issue.code !== 'CONNECTOR_CARD_CROSSING') return false
    const route = subject(issue.id), obstacle = subject(issue.by)
    return reported.some(finding => finding.severity === 'hard'
      && (finding.kind === 'edge-through-node' && finding.detail === `${route} crosses ${obstacle}` || finding.kind === 'foreignGroupPass' && finding.detail === `${route} passes through ${obstacle}`))
  }
  return failing.filter(issue => !alreadyReported(issue)).map(issue => ({
    kind: 'paint-uncertified',
    severity: 'hard',
    detail: `${issue.code} ${issue.id ?? 'scene'}${issue.by ? ` by ${issue.by}` : ''}: ${issue.message}`,
  }))
}

// --------------------------------------------------------------------------
// PNG adapter — a PNG is a deterministic raster of the SVG, so every STRUCTURAL
// defect (diagonal segment, through-node, float, overlap) is decided by the SVG
// vector geometry and inherited exactly; detectSvg on the source SVG is the
// authoritative result. The PNG-specific pass is a coarse pixel sanity check
// that the rasterizer didn't corrupt structure: edge ink lives in the gaps
// BETWEEN nodes and, in an orthogonal drawing, runs horizontally/vertically.
// We mask out node footprints (their borders are legitimately curved/slanted)
// and measure the fraction of off-node edge ink whose only neighbours are
// diagonal. A clean orthogonal render is ~0; a gross raster bug spikes it.
// --------------------------------------------------------------------------
export interface Pixels { data: Uint8Array | Uint8ClampedArray; width: number; height: number }
/** nodes are in SVG user units; `scale` maps them to pixel space (viewBox at 0,0). */
export function detectPngPixels(px: Pixels, nodes: RNode[], scale: number): Finding[] {
  const { data, width: W, height: H } = px
  const ink = (x: number, y: number): boolean => {
    if (x < 0 || y < 0 || x >= W || y >= H) return false
    const i = (y * W + x) * 4, a = data[i + 3]!
    if (a < 32) return false // transparent
    const lum = 0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!
    return lum < 128
  }
  // node footprints in pixel space, grown a touch so curved borders don't leak
  const M = Math.ceil(scale)
  const boxes = nodes.map(n => ({ x0: n.x * scale - M, y0: n.y * scale - M, x1: (n.x + n.w) * scale + M, y1: (n.y + n.h) * scale + M }))
  const offNode = (x: number, y: number): boolean => !boxes.some(b => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1)
  let total = 0, diagonalOnly = 0
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    if (!ink(x, y) || !offNode(x, y)) continue
    total++
    const axis = ink(x - 1, y) || ink(x + 1, y) || ink(x, y - 1) || ink(x, y + 1)
    if (!axis && (ink(x - 1, y - 1) || ink(x + 1, y - 1) || ink(x - 1, y + 1) || ink(x + 1, y + 1))) diagonalOnly++
  }
  const out: Finding[] = []
  if (total < 50) return out // too little edge ink off-node to judge
  const frac = diagonalOnly / total
  if (frac > 0.35) out.push({ kind: 'png-diagonal-ink', severity: 'soft', detail: `${(frac * 100).toFixed(0)}% of off-node edge ink is diagonal-only (raster may not match orthogonal SVG)` })
  return out
}

/** The warnings the real PNG path emits (renderMermaidPNG's onWarning) as
 * findings. A script no loaded face covers draws as tofu, or misshapes its
 * grapheme clusters: text is lost, so it is hard. Text rasterized below the
 * readable size stays legible with effort, so it, and any other warning, is
 * soft. */
export function detectPngWarnings(warnings: readonly PngRasterWarning[]): Finding[] {
  return warnings.map(warning => warning.code === 'PNG_FONT_COVERAGE'
    ? { kind: 'png-font-coverage', severity: 'hard' as const, detail: `${warning.script}: ${warning.message}` }
    : { kind: `png-${warning.code.toLowerCase().replaceAll('_', '-')}`, severity: 'soft' as const, detail: warning.message })
}

/** The terminal cell certification a terminal render issued
 * (src/ascii/terminal-certification.ts), read as findings: every issue of a
 * proof that did not pass is hard, failed or unverified, since every
 * built-in family draws its cell document directly and the proof covers it. A text cell
 * the proof finds changed or omitted in an element that the glyph-grid check
 * already reports corrupted or crossed (`ascii-label-corrupted`,
 * `ascii-edge-through-node`) is not counted twice. */
export function detectTerminalCertification(certification: Pick<TerminalLayoutCertification, 'status' | 'issues'> | undefined, reported: readonly Finding[] = []): Finding[] {
  if (!certification) return [{ kind: 'terminal-uncertified', severity: 'hard', detail: 'the render issued no terminal cell certification' }]
  if (certification.status === 'passed') return []
  const reportedElements = new Set(reported.filter(finding => finding.severity === 'hard' && (finding.kind === 'ascii-label-corrupted' || finding.kind === 'ascii-edge-through-node')).map(finding => finding.detail.slice(0, finding.detail.indexOf(': '))))
  const findings = certification.issues
    .filter(issue => !((issue.code === 'TERMINAL_TEXT_CHANGED' || issue.code === 'TERMINAL_TEXT_OMITTED') && issue.elementId !== undefined && reportedElements.has(issue.elementId)))
    .map(issue => ({
      kind: 'terminal-uncertified',
      severity: 'hard' as const,
      detail: `${issue.code} (${issue.status})${issue.elementId === undefined ? '' : ` ${issue.elementId}`}${issue.cell ? ` at (${issue.cell.column},${issue.cell.row})` : ''}: ${issue.message}`,
    }))
  if (findings.length || certification.issues.length) return findings
  return [{ kind: 'terminal-uncertified', severity: 'hard', detail: `terminal cell certification ${certification.status} past its bounded issue list` }]
}

// --------------------------------------------------------------------------
// ASCII adapter — a glyph grid has no diagonals, so the reliably-detectable
// defect is an edge GLYPH sitting on a node's interior. The renderer's region
// metadata (renderMermaidASCIIWithMeta) marks each node's LABEL band, which is
// strictly inside the box border — so a line glyph among those cells means an
// edge was routed through the node body. This is conservative (it samples the
// label band, not the full interior) but has no false positives: nothing but
// the label and blank padding should ever occupy those cells.
// --------------------------------------------------------------------------
const UNICODE_LINE_GLYPHS = new Set(graphemes('─│┌┐└┘├┤┬┴┼╴╵╶╷▶◀▲▼►◄↑↓←→'))
const ASCII_LINE_GLYPHS = new Set(graphemes('-|+<>^v'))

function displayCellAt(line: string | undefined, column: number): string | undefined {
  if (line === undefined || column < 0) return undefined
  let cursor = 0
  for (const cluster of graphemes(line)) {
    const width = visualWidth(cluster)
    if (column >= cursor && column < cursor + width) return cluster
    cursor += width
  }
  return undefined
}

/** Subset of renderMermaidASCIIWithMeta's AsciiRegion that we read. */
export interface AsciiRegion {
  kind: string; id: string
  canvasRow: number; canvasColStart: number; canvasColEnd: number; rowSpan?: number
  projectedText?: string
  authoredTextCells?: Array<{ row: number; column: number; glyph: string }>
  ownedCellSpans?: Array<{ row: number; start: number; end: number }>
}
export function detectAscii(ascii: string, regions: AsciiRegion[], options: { useAscii?: boolean } = {}): Finding[] {
  const out: Finding[] = []
  const rows = ascii.split('\n')
  const lineGlyphs = options.useAscii ? ASCII_LINE_GLYPHS : UNICODE_LINE_GLYPHS
  for (const r of regions) {
    if (r.kind !== 'node') continue
    // Family region bounds may describe a whole card or repeated/disjoint text. Check
    // emitted label coordinates directly: borders within a card are expected,
    // and literal punctuation is text. This also catches non-line corruption.
    if (r.ownedCellSpans !== undefined) {
      for (const cell of r.authoredTextCells ?? []) {
        const actual = displayCellAt(rows[cell.row], cell.column)
        if (actual !== cell.glyph) {
          out.push({ kind: 'ascii-label-corrupted', severity: 'hard', detail: `${r.id}: expected text ${JSON.stringify(cell.glyph)} at (${cell.column},${cell.row}), found ${JSON.stringify(actual)}` })
          break
        }
      }
      continue
    }
    const authoredCells = new Set((r.authoredTextCells ?? []).map(cell => `${cell.row}\0${cell.column}\0${cell.glyph}`))
    const r0 = r.canvasRow, r1 = r.canvasRow + (r.rowSpan ?? 1)
    for (let gy = r0; gy < r1; gy++) {
      for (let gx = r.canvasColStart; gx < r.canvasColEnd; gx++) {
        const glyph = displayCellAt(rows[gy], gx)
        if (glyph && lineGlyphs.has(glyph) && !authoredCells.has(`${gy}\0${gx}\0${glyph}`)) {
          out.push({ kind: 'ascii-edge-through-node', severity: 'hard', detail: `${r.id}: line glyph '${glyph}' on label band at (${gx},${gy})` })
          gy = r1; break
        }
      }
    }
  }
  return sortByImpact(out)
}

/** A group as the graphical layout draws it: its direct node members and the
 * axis its flow runs along (the direction both layouts resolve for it:
 * its own unless they drop it, else its nearest directed ancestor's, else
 * the diagram's). */
export interface ArrangedGroup { id: string; members: readonly string[]; horizontal: boolean }
type Extent = { x0: number; x1: number; y0: number; y1: number }

/** Order of two extents along x and y: -1 when the first ends before the
 * second starts, 1 when it starts after the second ends, 0 when they overlap. */
const order = (a: Extent, b: Extent): [number, number] => [a.x1 <= b.x0 ? -1 : b.x1 <= a.x0 ? 1 : 0, a.y1 <= b.y0 ? -1 : b.y1 <= a.y0 ? 1 : 0]

/** Groups whose members the terminal render arranges differently from the
 * graphical layout. A pair of direct members disagrees when one output sets
 * them side by side in a row and the other stacks them in a column, when one
 * output puts them on one level along the group's flow and the other on
 * different levels (a rank the SVG lays out together, staggered in the
 * terminal), or when the two outputs order them oppositely along the
 * group's flow axis (as,
 * before both outputs read the same resolved directions, mermaid#7477's TB
 * group was a 2×2 grid in SVG and a row with A stranded below in the
 * terminal, and official flowchart.md#99's RL and BT subgraphs ran forwards
 * in the terminal). Order across the flow is not compared: each output minimises
 * its own crossings and may order a rank's members differently. A terminal
 * node's extent is its owned cells (its label cells when it owns none). One
 * finding per group, soft: the terminal is a projection with its own grid
 * layout, and neither output is shown to be the wrong one (mermaid#660's
 * SVG draws `receive wage` before `work` against its LR flow; the terminal
 * does not). `levels: false` leaves the level comparison out, for a caller
 * that records a known level gap and checks the rest. */
export function detectGroupArrangement(
  layout: { nodes: readonly { id: string; x: number; y: number; w: number; h: number }[] },
  groups: readonly ArrangedGroup[],
  regions: readonly AsciiRegion[],
  { levels = true }: { levels?: boolean } = {},
): Finding[] {
  const drawn = new Map<string, Extent>(layout.nodes.map(node => [node.id, { x0: node.x, x1: node.x + node.w, y0: node.y, y1: node.y + node.h }]))
  const cells = new Map<string, Extent>()
  for (const region of regions) {
    if (region.kind !== 'node') continue
    const spans = region.ownedCellSpans ?? []
    cells.set(region.id, spans.length
      ? { x0: Math.min(...spans.map(span => span.start)), x1: Math.max(...spans.map(span => span.end)), y0: Math.min(...spans.map(span => span.row)), y1: Math.max(...spans.map(span => span.row)) + 1 }
      : { x0: region.canvasColStart, x1: region.canvasColEnd, y0: region.canvasRow, y1: region.canvasRow + (region.rowSpan ?? 1) })
  }
  const out: Finding[] = []
  for (const group of groups) {
    const members = group.members.filter(id => drawn.has(id) && cells.has(id))
    const pairs: string[] = []
    for (let i = 0; i < members.length; i++) for (let j = i + 1; j < members.length; j++) {
      const a = members[i]!, b = members[j]!
      const [sx, sy] = order(drawn.get(a)!, drawn.get(b)!), [tx, ty] = order(cells.get(a)!, cells.get(b)!)
      const row = (x: number, y: number) => x !== 0 && y === 0, column = (x: number, y: number) => x === 0 && y !== 0
      if ((row(sx, sy) && column(tx, ty)) || (column(sx, sy) && row(tx, ty))) pairs.push(`${a}/${b} a ${row(sx, sy) ? 'row' : 'column'} in SVG, a ${row(tx, ty) ? 'row' : 'column'} in the terminal`)
      else if (group.horizontal ? sx * tx < 0 : sy * ty < 0) pairs.push(`${a}/${b} in opposite order along the flow`)
      else if (levels && (group.horizontal ? (sx === 0) !== (tx === 0) : (sy === 0) !== (ty === 0))) {
        const level = (along: number) => along === 0 ? 'on one level' : 'on different levels'
        pairs.push(`${a}/${b} ${level(group.horizontal ? sx : sy)} in SVG, ${level(group.horizontal ? tx : ty)} in the terminal`)
      }
    }
    if (pairs.length) out.push({ kind: 'group-arrangement-disagrees', severity: 'soft', detail: `${group.id}: ${pairs.length} of ${members.length * (members.length - 1) / 2} member pairs arranged differently from the SVG (${pairs[0]})` })
  }
  return out
}
