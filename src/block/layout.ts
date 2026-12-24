import { rectangleFromEdges } from '../shared/rectangle.ts'
import { blockMarkers, blockMarkerTerminal } from './markers.ts'
import { orthogonalFallback, routeOrthogonal, routeStraight, type OrthogonalRouteRequest, type RouterDirection } from '../layout/orthogonal-router.ts'
import { findLabelSlot, simplifyPolyline } from '../route-finishing.ts'
import { pillRectangle } from '../shared/edge-label-geometry.ts'
import type { InternalStyleFace } from '../scene/style-registry.ts'
import { pointOnRoutingBoundary, shapeCardinalPorts } from '../shape-outline.ts'
import { assertBlockDiagramWork } from '../shared/family-work-limits.ts'
import { preparePixelText } from '../shared/prepared-text.ts'
import { authoredFontSize, checkedAuthoredStyle, parseStyleProps } from '../shared/style-props.ts'
import { diagramTitleBand, positionDiagramTitle, resolveRenderStyle } from '../styles.ts'
import type { NodeShape, Point, PositionedEdge, PositionedNode, RenderOptions } from '../types.ts'
import { arrowMask, arrowSize, blockArrowPoints } from './arrows.ts'
import { ARRIVAL_SLOT_PITCH } from '../layout/terminal-assignment.ts'
import { type Cell, layout as layoutGrid } from './grid.ts'
import { blockTextPlan } from './text.ts'
import type { Block, BlockBody, PositionedBlock, PositionedBlockDiagram } from './types.ts'

/** Length of a connector's first and last runs, where the cells leave room. */
const BLOCK_STUB = 8
/** Distance a connector keeps from the cells it passes. */
const BLOCK_CLEARANCE = 6
/** Outlines whose faces are flat, so an end may move along one. */
const STRAIGHT_FACES = new Set<NodeShape>(['rectangle', 'rounded', 'subroutine'])
const REVERSE: Record<RouterDirection, RouterDirection> = { N: 'S', S: 'N', E: 'W', W: 'E' }
/** The opaque halo around an edge label's pill, as the label search keeps it. */
const LABEL_HALO = 8

export const BLOCK_SHAPES: Record<string, NodeShape> = {
  na: 'rectangle',
  square: 'rectangle',
  round: 'rounded',
  circle: 'circle',
  rect_left_inv_arrow: 'asymmetric',
  diamond: 'diamond',
  hexagon: 'hexagon',
  stadium: 'stadium',
  subroutine: 'subroutine',
  cylinder: 'cylinder',
  doublecircle: 'doublecircle',
  lean_right: 'lean-r',
  lean_left: 'lean-l',
  trapezoid: 'trapezoid',
  inv_trapezoid: 'trapezoid-alt',
}
export function blockShapeNode(node: PositionedBlock): PositionedNode {
  return { id: node.id, label: node.block.label ?? node.id, shape: BLOCK_SHAPES[node.block.type ?? 'na'] ?? 'rectangle', x: node.x, y: node.y, width: node.width, height: node.height }
}
interface View extends Cell {
  block: Block
  parentId?: string
  label: ReturnType<typeof preparePixelText>
  style: Record<string, string>
}
export function layoutBlockDiagram(model: BlockBody, options: RenderOptions = {}, face?: Readonly<InternalStyleFace>, config: Record<string, unknown> = {}): PositionedBlockDiagram {
  assertBlockDiagramWork(model)
  const style = resolveRenderStyle(options, undefined, face),
    pad = options.padding ?? 32
  const edgeLabels = model.edges.map(edge => preparePixelText(blockTextPlan(edge.label ?? ''), { fontSize: style.edgeLabelFontSize, fontWeight: style.edgeLabelFontWeight, maxWidth: 320, transform: style.edgeTextTransform, letterSpacing: style.edgeLetterSpacing }))
  let terminalLead = 0
  for (const edge of model.edges) terminalLead = Math.max(terminalLead,
    blockMarkerTerminal(blockMarkers[`${edge.arrowTypeStart}:start`]?.id, style.lineWidth, 'start'),
    blockMarkerTerminal(blockMarkers[`${edge.arrowTypeEnd}:end`]?.id, style.lineWidth, 'end'))
  const gap = Math.max(terminalLead ? 2 * (terminalLead + style.edgeBendRadius) : 0, typeof config.padding === 'number' && config.padding >= 0 ? Math.min(config.padding, 200) : 20, ...edgeLabels.filter(b => b.text).map(b => b.width + 40))
  const classes = new Map(model.classDefs.map(d => [d.id, d])),
    views: View[] = []
  const make = (block: Block, parentId?: string): View => {
    const composite = block.type === 'composite'
    const declarations = [...(classes.get('default')?.styles ?? []), ...(block.classes ?? []).flatMap(name => classes.get(name)?.styles ?? []), ...(block.styles ?? [])]
    const props = checkedAuthoredStyle(parseStyleProps(declarations.join(',')), `style ${block.id}`),
      fontSize = authoredFontSize(props, `style ${block.id}`) ?? (composite ? style.groupHeaderFontSize : style.nodeLabelFontSize)
    const authoredWeight = props['font-weight']?.trim().toLowerCase(),
      fontWeight = authoredWeight === undefined ? (composite ? style.groupHeaderFontWeight : style.nodeLabelFontWeight) : authoredWeight === 'normal' ? 400 : authoredWeight === 'bold' ? 700 : Number(authoredWeight)
    if (!Number.isFinite(fontWeight) || fontWeight < 1 || fontWeight > 1000) throw new Error(`style ${block.id}: font-weight must be normal, bold, or a number from 1 to 1000`)
    const label = preparePixelText(blockTextPlan(block.label ?? (composite ? '' : block.id)), {
      fontSize,
      fontWeight,
      maxWidth: 320,
      transform: composite ? style.groupTextTransform : style.nodeTextTransform,
      letterSpacing: composite ? style.groupLetterSpacing : style.nodeLetterSpacing,
      fontFamily: composite ? (style.groupFont ?? options.font) : options.font,
    })
    let nw = Math.max(80, label.width + (composite ? style.groupLabelPaddingX : style.nodePaddingX) * 2),
      nh = Math.max(44, label.height + (composite ? style.groupPaddingY : style.nodePaddingY) * 2)
    if (['diamond', 'hexagon', 'lean_right', 'lean_left', 'trapezoid', 'inv_trapezoid'].includes(block.type ?? '')) {
      nw += 48
      nh += 24
    }
    if (['circle', 'doublecircle'].includes(block.type ?? '')) nw = nh = Math.max(nw, nh)
    if (block.type === 'cylinder') nh += 24
    if (block.type === 'block_arrow') {
      const s = arrowSize(arrowMask(block.directions), label.width, label.height)
      nw = s.w
      nh = s.h
    }
    if (block.type === 'space') {
      nw = 40
      nh = 24
    }
    const head = block.type === 'composite' && label.text ? label.height + 16 : 0
    return {
      block,
      parentId,
      label,
      style: props,
      children: [],
      columns: block.columns ?? -1,
      span: block.widthInColumns ?? 1,
      space: block.type === 'space',
      head,
      insetX: face?.group?.paddingX,
      insetY: face?.group?.paddingY,
      nw: block === model.root ? 0 : nw,
      nh: block === model.root ? 0 : nh,
      col: 0,
      row: 0,
      cols: 0,
      heights: [],
      x: 0,
      y: 0,
      w: 0,
      h: 0,
    }
  }
  const root = make(model.root),
    pending = [root]
  for (let i = 0; i < pending.length; i++) {
    const p = pending[i]!
    for (const block of p.block.children ?? []) {
      const v = make(block, p === root ? undefined : p.block.id)
      p.children.push(v)
      pending.push(v)
      views.push(v)
    }
  }
  const bounds = layoutGrid(root, gap),
    band = diagramTitleBand(model.title, style),
    width = Math.max(bounds.width + pad * 2, (band?.width ?? 0) + pad * 2),
    titleHeight = band?.height ?? 0
  const ox = pad + (width - pad * 2 - bounds.width) / 2,
    oy = pad + titleHeight
  const nodes: PositionedBlock[] = views.map(v => {
    let width = v.w,
      height = v.h
    if (['circle', 'doublecircle'].includes(v.block.type ?? '')) width = height = Math.min(v.w, v.h)
    return { id: v.block.id, block: v.block, parentId: v.parentId, x: v.x - width / 2 + ox, y: v.y - height / 2 + oy, width, height, label: v.label, style: v.style }
  })
  const byId = new Map(nodes.map(n => [n.id, n])),
    shapeNodes = nodes.filter(node => node.block.type !== 'space').map(blockShapeNode),
    ports = new Map(shapeNodes.map(node => [node.id, shapeCardinalPorts(node)])),
    arrowBoundaries = new Map(
      nodes.filter(node => node.block.type === 'block_arrow').map(node => [node.id, { kind: 'polygon' as const, points: blockArrowPoints(arrowMask(node.block.directions), node.width, node.height).map(point => ({ x: point.x + node.x + node.width / 2, y: point.y + node.y + node.height / 2 })) }]),
    ),
    ordinaryObstacles = shapeNodes.filter(node => byId.get(node.id)!.block.type !== 'composite'),
    pairs = new Map<string, number[]>()
  const pairKey = (edge: Block) => (edge.start! < edge.end! ? `${edge.start}\0${edge.end}` : `${edge.end}\0${edge.start}`)
  model.edges.forEach((edge, index) => {
    const key = pairKey(edge),
      siblings = pairs.get(key) ?? []
    siblings.push(index)
    pairs.set(key, siblings)
  })
  const pairSlots = new Map<number, { slot: number; count: number; width: number; height: number }>()
  for (const siblings of pairs.values()) {
    const width = Math.max(...siblings.map(index => edgeLabels[index]!.width)),
      height = Math.max(...siblings.map(index => edgeLabels[index]!.height))
    siblings.forEach((index, slot) => pairSlots.set(index, { slot, count: siblings.length, width, height }))
  }
  const within = (outer: PositionedBlock, inner: PositionedBlock) => {
    for (let at = inner.parentId; at !== undefined; at = byId.get(at)?.parentId) if (at === outer.id) return true
    return false
  }
  // Places every connector and label. A link between a composite and a block inside it runs
  // inside the frame unless `outside` holds it, `turns[index]` sides further round than its rank gives.
  const place = (outside: ReadonlySet<number>, turns: readonly number[] = []) => {
    const incomingContacts = new Set<string>(), outgoingContacts = new Set<string>()
    // The request each connector between two different cells was routed by,
    // where both ends could move along their faces for a straight run.
    const straightenable = new Map<number, { request: OrthogonalRouteRequest; exit: RouterDirection }>()
    const contactKey = (id: string, point: Point) => `${id}\0${point.x}\0${point.y}`
    // Links drawn inside their composite's frame, and how many of them each inner block holds so far.
    const inside: number[] = [], innerLinks = new Map<string, number>()
    const edges = model.edges.map((edge, index) => {
      const source = byId.get(edge.start!),
        target = byId.get(edge.end!)
      if (!source || !target) throw new Error(`Block edge ${edge.id} references undeclared endpoints`)
      const labelBlock = edgeLabels[index]!
      const { slot: occurrence, count, width: labelWidth, height: labelHeight } = pairSlots.get(index)!,
        lane = occurrence - (count - 1) / 2,
        s = ports.get(source.id) ?? shapeCardinalPorts(blockShapeNode(source)),
        t = ports.get(target.id) ?? shapeCardinalPorts(blockShapeNode(target))
      const sc = { x: source.x + source.width / 2, y: source.y + source.height / 2 },
        tc = { x: target.x + target.width / 2, y: target.y + target.height / 2 }
      // Cells a gap apart on one axis only face each other across it, whatever
      // their sizes: a look's larger padding must not turn a cell below another
      // into a side link whose faces point away from each other. Cells apart on
      // both axes, or on neither (touching), take the axis their centres differ
      // more on.
      const apartX = source.x > target.x + target.width || target.x > source.x + source.width,
        apartY = source.y > target.y + target.height || target.y > source.y + source.height
      let horizontal = apartX !== apartY ? apartX : Math.abs(tc.x - sc.x) >= Math.abs(tc.y - sc.y)
      const horizontalPorts = [tc.x >= sc.x ? s.E : s.W, tc.x >= sc.x ? t.W : t.E] as const,
        verticalPorts = [tc.y >= sc.y ? s.S : s.N, tc.y >= sc.y ? t.N : t.S] as const,
        opposing = (contacts: readonly Point[]) => incomingContacts.has(contactKey(source.id, contacts[0]!)) || outgoingContacts.has(contactKey(target.id, contacts[1]!))
      // Keep an arriving and departing route from counterflowing through one
      // physical contact when the other axis has a free pair of ports.
      if (count === 1 && source !== target && opposing(horizontal ? horizontalPorts : verticalPorts) && !opposing(horizontal ? verticalPorts : horizontalPorts)) horizontal = !horizontal
      // Block owns the faces, the ports and the corridor it prefers; the shared
      // router finds the route around every other cell. `exit` and `entry` are
      // directions of travel, leaving the source face and arriving at the
      // target face.
      let exit: RouterDirection, entry: RouterDirection, from: Point, to: Point, via: Point[] = []
      const channels: { x: number[]; y: number[] } = { x: [], y: [] }
      // A composite's link to a block inside it (either way) stays inside its frame: it leaves the frame
      // side nearest that block, level with the block's own port on that side, and runs in to it.
      // Each further such link at the same inner block takes the next nearest side, so runs and labels stay apart.
      const nested = outside.has(index) ? undefined : within(source, target) ? ([source, target] as const) : within(target, source) ? ([target, source] as const) : undefined
      if (nested) {
        const [outer, inner] = nested,
          port = inner === source ? s : t,
          rank = innerLinks.get(inner.id) ?? 0
        innerLinks.set(inner.id, rank + 1)
        inside.push(index)
        const gaps: [RouterDirection, number][] = [['N', inner.y - outer.y], ['S', outer.y + outer.height - inner.y - inner.height], ['W', inner.x - outer.x], ['E', outer.x + outer.width - inner.x - inner.width]]
        const [side] = gaps.sort((a, b) => a[1] - b[1])[(rank + (turns[index] ?? 0)) % gaps.length]!
        const frame = side === 'N' ? { x: port.N.x, y: outer.y } : side === 'S' ? { x: port.S.x, y: outer.y + outer.height } : side === 'W' ? { x: outer.x, y: port.W.y } : { x: outer.x + outer.width, y: port.E.y }
        ;[from, to, exit, entry] = outer === source ? [frame, port[side], REVERSE[side], REVERSE[side]] : [port[side], frame, side, side]
      } else if (source === target) {
        // A self-link loops out past the label's room.
        const r = 28 + occurrence * (Math.max(labelWidth, labelHeight) + 24)
        ;[from, to, exit, entry] = [s.E, s.N, 'E', 'S']
        via = [{ x: s.E.x + r, y: source.y - r }]
      } else if (count > 1 && lane !== 0) {
        // Reciprocal and duplicate links share one allocation. Outer corridors
        // keep labels readable without changing the author's grid or shapes;
        // the route passes through the corridor's middle.
        const separation = (horizontal ? labelHeight : labelWidth) + 24
        if (horizontal) {
          ;[from, to, exit, entry] = lane < 0 ? [s.N, t.N, 'N', 'S'] : [s.S, t.S, 'S', 'N']
          via = [{ x: (from.x + to.x) / 2, y: lane < 0 ? Math.min(source.y, target.y) + lane * separation : Math.max(source.y + source.height, target.y + target.height) + lane * separation }]
        } else {
          ;[from, to, exit, entry] = lane < 0 ? [s.W, t.W, 'W', 'E'] : [s.E, t.E, 'E', 'W']
          via = [{ x: lane < 0 ? Math.min(source.x, target.x) + lane * separation : Math.max(source.x + source.width, target.x + target.width) + lane * separation, y: (from.y + to.y) / 2 }]
        }
      } else if (horizontal) {
        // Diagonal cells still use their nearer cardinal faces. Preferring a
        // vertical port merely because rows are disjoint can make an input share
        // the opposite direction of an outgoing edge at the same contact.
        ;[from, to, exit, entry] = tc.x >= sc.x ? [s.E, t.W, 'E', 'E'] : [s.W, t.E, 'W', 'W']
        channels.x.push((from.x + to.x) / 2 + occurrence * 12)
      } else {
        ;[from, to, exit, entry] = tc.y >= sc.y ? [s.S, t.N, 'S', 'S'] : [s.N, t.S, 'N', 'N']
        channels.y.push((from.y + to.y) / 2 + occurrence * 12)
      }
      // Authored grid cells remain fixed. Composite cells are frames around
      // their children: only leaf cells, and the two endpoints themselves,
      // block the route.
      // A frame around the other end contains every cell the route passes, so it blocks nothing.
      const obstacles = (source.block.type === 'composite' || target.block.type === 'composite' ? shapeNodes.filter(node => byId.get(node.id)!.block.type !== 'composite' || ((node.id === source.id || node.id === target.id) && node.id !== nested?.[0].id)) : ordinaryObstacles)
        .map(node => { const margin = node.id === source.id || node.id === target.id ? 0 : BLOCK_CLEARANCE; return rectangleFromEdges(node.x - margin, node.y - margin, node.x + node.width + margin, node.y + node.height + margin) })
      // Composite frames the route does not attach to are crossed, never
      // followed: a run along one reads as the frame. Only where no route keeps
      // off them does the route ask again without them.
      const frames = { boxes: shapeNodes.filter(node => node.id !== source.id && node.id !== target.id && byId.get(node.id)!.block.type === 'composite').map(node => rectangleFromEdges(node.x, node.y, node.x + node.width, node.y + node.height)), clearance: BLOCK_CLEARANCE }
      const request = { start: from, end: to, exit, entry, obstacles, clearance: 0, channels, offChannelCost: 0.05, via }
      const framed = frames.boxes.length ? { ...request, frames } : undefined
      // A stub keeps the first and last runs visible; cells packed closer than
      // that still route, from the faces themselves.
      if (count === 1 && source !== target && !nested && exit === entry && [source, target].every(node => !arrowBoundaries.has(node.id) && STRAIGHT_FACES.has(blockShapeNode(node).shape))) straightenable.set(index, { request: framed ?? request, exit })
      let points: Point[] = ((framed && (routeOrthogonal({ ...framed, stub: BLOCK_STUB }) ?? routeOrthogonal(framed)))
        ?? routeOrthogonal({ ...request, stub: BLOCK_STUB }) ?? routeOrthogonal(request)
        ?? routeOrthogonal({ ...request, obstacles: [] }) ?? routeOrthogonal({ ...request, obstacles: [], via: [] }) ?? orthogonalFallback({ ...request, stub: BLOCK_STUB })).map(point => ({ x: point.x, y: point.y }))
      outgoingContacts.add(contactKey(source.id, points[0]!))
      incomingContacts.add(contactKey(target.id, points.at(-1)!))
      points = simplifyPolyline(points)
      // Conservative box repair owns the corridor. Pull only an arrow's final
      // terminal run onto its painted polygon; the run stays axis-aligned and
      // extends inside its own envelope, so foreign-obstacle clearance is kept.
      for (const [node, at, adjacent] of [
        [source, 0, 1],
        [target, points.length - 1, points.length - 2],
      ] as const) {
        const boundary = arrowBoundaries.get(node.id)
        if (!boundary) continue
        const point = points[at]!,
          next = points[adjacent]!,
          dx = next.x - point.x,
          dy = next.y - point.y,
          horizontal = Math.abs(dx) > Math.abs(dy),
          side = horizontal ? (dx > 0 ? 'E' : 'W') : dy > 0 ? 'S' : 'N',
          contact = pointOnRoutingBoundary(boundary, side, horizontal ? point.y : point.x)
        if (contact) points[at] = contact
      }
      let best = 0
      for (let i = 1; i < points.length - 1; i++) if (Math.hypot(points[i + 1]!.x - points[i]!.x, points[i + 1]!.y - points[i]!.y) > Math.hypot(points[best + 1]!.x - points[best]!.x, points[best + 1]!.y - points[best]!.y)) best = i
      const a = points[best]!,
        b = points[best + 1]!,
        labelPosition = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
      return { ...edge, points, labelBlock, labelPosition }
    })
    // Every cell face that a connector end touches, by the cell and the side.
    const faceUse = new Map<string, number>()
    const faceKey = (id: string, side: RouterDirection) => `${id}\0${side}`
    const travel = (a: Point, b: Point): RouterDirection => Math.abs(b.x - a.x) >= Math.abs(b.y - a.y) ? (b.x >= a.x ? 'E' : 'W') : b.y >= a.y ? 'S' : 'N'
    for (const edge of edges) {
      const p = edge.points
      for (const key of [faceKey(edge.start!, travel(p[0]!, p[1]!)), faceKey(edge.end!, REVERSE[travel(p.at(-2)!, p.at(-1)!)])]) faceUse.set(key, (faceUse.get(key) ?? 0) + 1)
    }
    // Fixed centre ports jog where two facing cells are offset by less than
    // their faces overlap (mermaid#5313). A connector whose two faces carry no
    // other end moves both ends along their faces, within the middle half of
    // each, to one straight run, where that run keeps every rule its route
    // was searched under. A connector alone on its source face may also run
    // straight into a target face other ends share (official block.md#0:
    // C --> D bent over to join ID --> D's arrowhead, riding most of that
    // short drop): its source end stays within the middle half of its face,
    // nearest its centre, and its target end lands clear of that face's
    // corners and a slot pitch from every other end on it.
    for (const [index, { request, exit }] of straightenable) {
      const edge = edges[index]!
      if (edge.points.length === 2) continue
      const source = byId.get(edge.start!)!, target = byId.get(edge.end!)!
      if (faceUse.get(faceKey(source.id, exit)) !== 1) continue
      const shared = faceUse.get(faceKey(target.id, REVERSE[exit])) !== 1
      const across = exit === 'N' || exit === 'S', along = across ? 'x' : 'y'
      const middle = (node: PositionedBlock) => (across ? [node.x + node.width / 4, node.x + node.width * 3 / 4] : [node.y + node.height / 4, node.y + node.height * 3 / 4]) as [number, number]
      const face = (node: PositionedBlock) => (across ? [node.x + ARRIVAL_SLOT_PITCH, node.x + node.width - ARRIVAL_SLOT_PITCH] : [node.y + ARRIVAL_SLOT_PITCH, node.y + node.height - ARRIVAL_SLOT_PITCH]) as [number, number]
      const slide = { start: middle(source), end: shared ? face(target) : middle(target) }
      const prefer = shared ? request.start[along] : undefined
      const straight = routeStraight({ ...request, stub: BLOCK_STUB }, slide, prefer) ?? routeStraight(request, slide, prefer)
      if (!straight) continue
      if (shared) {
        // The other ends on the target's face, as the routes now stand.
        const tip = straight.at(-1)!
        const crowded = edges.some((other, at) => at !== index && other.points.length >= 2 && ([[other.start, other.points[0]!, other.points[1]!], [other.end, other.points.at(-1)!, other.points.at(-2)!]] as const)
          .some(([id, end, next]) => id === target.id && travel(end, next) === REVERSE[exit] && Math.abs(end[along] - tip[along]) < ARRIVAL_SLOT_PITCH))
        if (crowded) continue
      }
      edge.points = straight.map(point => ({ x: point.x, y: point.y }))
      edge.labelPosition = { x: (straight[0]!.x + straight[1]!.x) / 2, y: (straight[0]!.y + straight[1]!.y) / 2 }
    }
    // Reuse the graph route allocator's bounded on-route label candidates. Its
    // final clearance protects actual opaque halos, nearby cards and terminal
    // markers; the longest segment alone can put text over a neighboring input.
    if (edges.some(edge => edge.label)) {
      const labelRoutes: PositionedEdge[] = edges.map(edge => ({ ...edge, source: edge.start!, target: edge.end!, style: 'solid', hasArrowStart: false, hasArrowEnd: false }))
      for (let index = 0; index < edges.length; index++) {
        const edge = edges[index]!, route = labelRoutes[index]!
        if (!edge.label) continue
        const segments = edge.points.slice(1).map((end, index) => ({ start: edge.points[index]!, end }))
          .sort((a, b) => Math.hypot(b.end.x - b.start.x, b.end.y - b.start.y) - Math.hypot(a.end.x - a.start.x, a.end.y - a.start.y))
        for (const { start, end } of segments) {
          const position = findLabelSlot(route, start, end, { nodes: ordinaryObstacles, edges: labelRoutes, axis: { main: 'x', cross: 'y', sign: 1 }, style, finalLabelClearance: true })
          if (!position) continue
          edge.labelPosition = route.labelPosition = position
          break
        }
      }
    }
    return { edges, inside }
  }
  // A link inside its frame is crowded where something else meets its run: another route runs
  // along it or ends on it, or a label covers either of its ends or another label.
  const crowdedInside = ({ edges, inside }: ReturnType<typeof place>): number[] => inside.filter(index => {
    const edge = edges[index]!, runs = edge.points.slice(1).map((end, at) => [edge.points[at]!, end] as const)
    const on = (point: Point, [a, b]: readonly [Point, Point]) => Math.abs((b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x)) < 1e-6
      && Math.min(a.x, b.x) - 1e-6 <= point.x && point.x <= Math.max(a.x, b.x) + 1e-6 && Math.min(a.y, b.y) - 1e-6 <= point.y && point.y <= Math.max(a.y, b.y) + 1e-6
    // Routes are axis-aligned: two runs lie along each other when they share a line and some length.
    const along = ([a, b]: readonly [Point, Point], [c, d]: readonly [Point, Point]) => (['x', 'y'] as const).some(axis => {
      const other = axis === 'x' ? 'y' : 'x'
      return Math.abs(a[axis] - b[axis]) < 1e-6 && Math.abs(c[axis] - d[axis]) < 1e-6 && Math.abs(a[axis] - c[axis]) < 1e-6
        && Math.min(Math.max(a[other], b[other]), Math.max(c[other], d[other])) - Math.max(Math.min(a[other], b[other]), Math.min(c[other], d[other])) > 1e-6
    })
    const halo = (other: (typeof edges)[number]) => {
      const pill = pillRectangle(other.labelPosition.x, other.labelPosition.y, other.labelBlock)
      return { x: pill.x - LABEL_HALO, y: pill.y - LABEL_HALO, right: pill.right + LABEL_HALO, bottom: pill.bottom + LABEL_HALO }
    }
    type Box = ReturnType<typeof halo>
    const meets = (a: Box, b: Box) => a.x < b.right && b.x < a.right && a.y < b.bottom && b.y < a.bottom
    const covers = (box: Box, point: Point) => box.x < point.x && point.x < box.right && box.y < point.y && point.y < box.bottom
    // Every end marker is painted over its end point.
    const ends = (other: (typeof edges)[number]) => [other.points[0]!, other.points.at(-1)!]
    return edges.some((other, at) => {
      if (other.label && ends(edge).some(end => covers(halo(other), end))) return true
      if (edge.label && ends(other).some(end => covers(halo(edge), end))) return true
      if (at === index) return false
      if (edge.label && other.label && meets(halo(edge), halo(other))) return true
      const otherRuns = other.points.slice(1).map((end, i) => [other.points[i]!, end] as const)
      return runs.some(run => ends(other).some(end => on(end, run)) || otherRuns.some(otherRun => along(run, otherRun)))
    })
  })
  // A crowded link inside its frame tries the next side round. Where links are still crowded
  // after three such rounds, every link inside its frame is routed as a link between two cells, so the
  // drawing is the one links between cells alone give.
  const turns: number[] = []
  let placed = place(new Set())
  for (let round = 1, crowded = crowdedInside(placed); crowded.length; round++, crowded = crowdedInside(placed)) {
    if (round === 4) {
      placed = place(new Set(placed.inside))
      break
    }
    for (const index of crowded) turns[index] = (turns[index] ?? 0) + 1
    placed = place(new Set(), turns)
  }
  const { edges } = placed
  const minX = Math.min(pad, ...edges.flatMap(e => e.points.map(q => q.x))),
    minY = Math.min(pad + titleHeight, ...edges.flatMap(e => e.points.map(q => q.y))),
    dx = Math.max(0, pad - minX),
    dy = Math.max(0, pad + titleHeight - minY)
  if (dx || dy) {
    for (const n of nodes) {
      n.x += dx
      n.y += dy
    }
    for (const e of edges) {
      for (const q of e.points) {
        q.x += dx
        q.y += dy
      }
      e.labelPosition.x += dx
      e.labelPosition.y += dy
    }
  }
  let height = bounds.height + pad * 2 + titleHeight + dy,
    finalWidth = width + dx
  for (const e of edges)
    for (const q of e.points) {
      height = Math.max(height, q.y + pad)
      finalWidth = Math.max(finalWidth, q.x + pad)
    }
  return { model, width: finalWidth, height, nodes, edges, style, ...(band ? { title: positionDiagramTitle(band, finalWidth, pad) } : {}) }
}
