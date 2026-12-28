/** Architecture side-port routing through the orthogonal router (K5): endpoint
 * anchors, route obstacles, header clearance and edge-label separation. */
import { extendTerminalRuns } from '../../../layout/terminal-clearance.ts'
import { countPolylineCrossings } from '../../../shared/edge-crossings.ts'
import { routeOrthogonal, type RouterDirection } from '../../../layout/orthogonal-router.ts'
import { LayoutCertificationError } from '../../../layout/certification-error.ts'
import type { Point } from '../../../types.ts'
import { ARCHITECTURE_GROUP_ICON_TITLE_OFFSET } from '../../../architecture/config.ts'
import type { ArchitectureLayoutMetrics } from '../../../architecture/config.ts'
import { preparePixelText } from '../../../shared/prepared-text.ts'
import { rectangleFromSize, rectangleFromEdges, type Rectangle } from '../../../shared/rectangle.ts'
import type { ArchitectureDiagram, ArchitectureEndpoint, ArchitectureService } from '../../../architecture/types.ts'
import type { ArchitectureEdgeFace, ArchitectureGroupFace, ArchitectureJunctionFace, ArchitectureRoute, ArchitectureServiceFace } from './positioned.ts'
import { EDGE_EXIT_GAP, GROUP_EDGE_PAD, type ResolvedEndpoint, unitRectangle } from './shared.ts'
import { OPPOSITE_SIDE } from './arrange.ts'
import { BasaltInvariantError } from '../../invariant-error.ts'

/** A direct proposal kept only for this fixed placement. Its middle is
 * independent of every other route until a previous relation crowds it. */
export interface ArchitectureCandidate {
  readonly route: ArchitectureRoute
  readonly directMiddle?: readonly Point[]
}

export function routeArchitectureEdge(
  edge: ArchitectureDiagram['edges'][number],
  servicesById: Map<string, ArchitectureService>,
  serviceBounds: Map<string, ArchitectureServiceFace>,
  junctionBounds: Map<string, ArchitectureJunctionFace>,
  groups: Map<string, ArchitectureGroupFace>,
  services: ArchitectureServiceFace[],
  junctionsById: Map<string, ArchitectureJunctionFace>,
  terminal: { start: number; end: number },
  radius: number,
  drawn: () => Point[][],
  labelPadding: number,
  strips: readonly (readonly [number, number])[],
  apartLines: readonly FrameLine[],
  spread: { source?: number; target?: number } = {},
): ArchitectureCandidate {
  const obstacles = architectureRouteObstacles(edge, servicesById, groups, services, junctionsById, labelPadding)
  let direct: Point[] | undefined, crossings: Point[][] | undefined
  const groupFrames = ancestorFrameLines(edge, servicesById, groups, junctionsById)
  const cardFrames = [edge.source.id, edge.target.id].flatMap(id => { const card = serviceBounds.get(id); return card ? boxLines(unitRectangle(card)) : [] })
  // Only the anchor-to-exit lead may touch its incident card. The middle
  // route must remain outside both endpoints so it cannot reverse through
  // the target and hide an arrowhead under the card's paint.
  for (const endpoint of [edge.source, edge.target]) {
    const group = endpoint.boundary === 'group' ? groups.get(servicesById.get(endpoint.id)!.parentId!) : undefined
    const bounds = group ?? serviceBounds.get(endpoint.id) ?? junctionBounds.get(endpoint.id)!
    obstacles.push({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height, id: group?.id ?? endpoint.id, kind: group ? 'group' : serviceBounds.has(endpoint.id) ? 'service' : 'junction' })
  }
  const routeFrom = (along: { source?: number; target?: number }) => {
    const source = resolveEndpoint(edge.source, servicesById, serviceBounds, junctionBounds, groups, terminal.start ? terminal.start + radius : 0, along.source)
    const target = resolveEndpoint(edge.target, servicesById, serviceBounds, junctionBounds, groups, terminal.end ? terminal.end + radius : 0, along.target)
    // Facing contacts that alignment put on one line up to rounding (a card
    // centre is not always representable exactly) draw a hairline jog where a
    // straight run belongs: the target contact takes the source's line.
    if (OPPOSITE_SIDE[edge.source.side] === edge.target.side) {
      const cross = edge.source.side === 'L' || edge.source.side === 'R' ? 'y' : 'x'
      if (Math.abs(target.anchor[cross] - source.anchor[cross]) <= ROUTE_EPSILON) target.anchor[cross] = target.exit[cross] = source.anchor[cross]
    }
    // A fixed exit can land inside the clearance envelope of a neighboring
    // card. Stop at that envelope so the visibility search has a reachable
    // start/end, while retaining the authored attachment side.
    for (const [endpoint, side] of [[source, edge.source.side], [target, edge.target.side]] as const) {
      const horizontal = side === 'L' || side === 'R'
      const forward = side === 'R' || side === 'B'
      let distance = Math.abs(horizontal ? endpoint.exit.x - endpoint.anchor.x : endpoint.exit.y - endpoint.anchor.y)
      for (const obstacle of obstacles) {
        const cross = horizontal ? endpoint.anchor.y : endpoint.anchor.x
        const lo = horizontal ? obstacle.y : obstacle.x
        const size = horizontal ? obstacle.height : obstacle.width
        if (cross <= lo + ROUTE_EPSILON || cross >= lo + size - ROUTE_EPSILON) continue
        const face = horizontal ? obstacle.x + (forward ? 0 : obstacle.width) : obstacle.y + (forward ? 0 : obstacle.height)
        const gap = (face - (horizontal ? endpoint.anchor.x : endpoint.anchor.y)) * (forward ? 1 : -1)
        if (gap > ROUTE_EPSILON) distance = Math.min(distance, gap)
      }
      endpoint.exit = movePoint(endpoint.anchor, side, distance)
    }
    // `frames` are outline lines to keep off; `separate` adds the other
    // relations' ink. A route that cannot keep off them all is null.
    const route = (frames: readonly FrameLine[] | undefined, separate: boolean): Point[] | null => {
      // Leads stop a clearance short of a line they would end on head-on.
      const exits = frames ? { start: leadShortOfFrames(source, edge.source.side, frames), end: leadShortOfFrames(target, edge.target.side, frames) } : { start: source.exit, end: target.exit }
      const directMiddle = simplifyOrthogonalPoints([
        exits.start,
        ...routeBetween(exits.start, exits.end, edge.source.side, edge.target.side),
        exits.end,
      ])
      const clear = routeClearsObstacles(directMiddle, obstacles)
      if (clear && (!frames || !runsAlongFrame(directMiddle, frames)) && (!separate || !runsAlongFrame(directMiddle, apartLines))) {
        if (frames === groupFrames) direct = directMiddle
        return simplifyOrthogonalPoints([source.anchor, ...directMiddle, target.anchor])
      }
      const keepOff = separate ? [...frames ?? [], ...apartLines] : frames
      const startHeading = headingOf(source.anchor, exits.start), endHeading = headingOf(exits.end, target.anchor)
      const lanes = [...frames ? [...groupFrames, ...cardFrames] : [], ...separate ? apartLines : []]
      const middle = routeOrthogonalAroundObstacles(exits.start, exits.end, obstacles, startHeading, endHeading, crossings ??= drawn(), strips, keepOff, lanes)
        ?? (keepOff ? null : directMiddle)
      return middle && simplifyOrthogonalPoints([source.anchor, ...middle, target.anchor])
    }
    // A route on its own group's frame or header divider reads as part of
    // the container outline: keep off those lines whenever a clear route
    // exists, and off the other relations' ink where it can. Running beside
    // an endpoint's own card side is milder: keep off it too, unless that
    // costs a bend.
    const separate = apartLines.length > 0
    const routes = [[groupFrames, true], [groupFrames, false], [undefined, true], [undefined, false]] as const
    let offGroups: Point[] | null = null, separated = false
    for (const [frames, keepApart] of routes) {
      if (offGroups || (keepApart && !separate)) continue
      offGroups = route(frames, keepApart)
      separated = keepApart
    }
    const besideCard = runsAlongFrame(offGroups!, cardFrames)
    const offAll = besideCard ? route([...groupFrames, ...cardFrames], separated) : null
    if (besideCard) direct = undefined
    let points = offAll && offAll.length <= offGroups!.length ? offAll : offGroups!
    const extended = extendTerminalRuns(points, terminal)
    if (extended && extended !== points && routeClearsObstacles(extended, obstacles)) points = extended
    return { source, target, points }
  }
  let { source, target, points } = routeFrom(spread)
  // A `{group}` contact may sit anywhere along its group's side. When the
  // default contact puts this route on another relation's line, slide each
  // group contact to the clear place with the fewest crossings, then bends
  // (the declared layout objective's order), then the least displacement.
  if ((edge.source.boundary === 'group' || edge.target.boundary === 'group') && runsAlongFrame(points, apartLines)) {
    const choices = (end: 'source' | 'target'): Array<number | undefined> => {
      if (edge[end].boundary !== 'group') return [undefined]
      const endpoint = edge[end]
      const group = groups.get(servicesById.get(endpoint.id)!.parentId!)!
      const vertical = endpoint.side === 'L' || endpoint.side === 'R'
      const anchor = (end === 'source' ? source : target).anchor
      const preferred = vertical ? anchor.y : anchor.x
      const lo = vertical ? group.y + Math.max(GROUP_EDGE_PAD, (group.headerHeight ?? 0) + ROUTE_CLEARANCE) : group.x + GROUP_EDGE_PAD
      const hi = vertical ? group.y + group.height - GROUP_EDGE_PAD : group.x + group.width - GROUP_EDGE_PAD
      // Places just clear of another relation's parallel run, and the faces
      // of the obstacles a straight run there would pass.
      const near = [
        ...apartLines.filter(([p, q]) => (Math.abs(p.y - q.y) <= ROUTE_EPSILON) === vertical).flatMap(([p]) => {
          const at = vertical ? p.y : p.x
          return [at - 2 * ROUTE_CLEARANCE, at - ROUTE_CLEARANCE, at + ROUTE_CLEARANCE, at + 2 * ROUTE_CLEARANCE]
        }),
        ...obstacles.flatMap(obstacle => vertical ? [obstacle.y, obstacle.y + obstacle.height] : [obstacle.x, obstacle.x + obstacle.width]),
      ].filter(at => at >= lo - ROUTE_EPSILON && at <= hi + ROUTE_EPSILON && Math.abs(at - preferred) > ROUTE_EPSILON)
      const unique = [...new Set(near)].sort((a, b) => Math.abs(a - preferred) - Math.abs(b - preferred) || a - b)
      return [undefined, ...unique.slice(0, 8)]
    }
    const displacement = (end: 'source' | 'target', at: number | undefined): number => {
      if (at === undefined) return 0
      const anchor = (end === 'source' ? source : target).anchor
      return Math.abs(at - (edge[end].side === 'L' || edge[end].side === 'R' ? anchor.y : anchor.x))
    }
    const drawnRoutes = (crossings ??= drawn()).map(route => ({ points: route }))
    const sourceChoices = choices('source'), targetChoices = choices('target')
    const score = (sourceAt: number | undefined, targetAt: number | undefined) => {
      const result = routeFrom({ source: sourceAt, target: targetAt })
      if (runsAlongFrame(result.points, apartLines) || !routeClearsObstacles(result.points, obstacles)) return
      const cost = [countPolylineCrossings([{ points: result.points }, ...drawnRoutes], new Set([0])), result.points.length - 2, displacement('source', sourceAt) + displacement('target', targetAt)]
      return { cost, result }
    }
    // On disjoint parallel faces a straight route can only join contacts
    // on the same line. If one crosses nothing, a bent route cannot win.
    // Probe just those pairs first, retaining their scores for the normal
    // source-major tie order. Two tolerances allow for the default target
    // already having snapped to the source, then snapping to a new one.
    const cross = sideAxis(edge.source.side) === 'horizontal' ? 'y' : 'x'
    const along = cross === 'x' ? 'y' : 'x'
    const opposite = edge.source.boundary === 'group' && edge.target.boundary === 'group'
      && OPPOSITE_SIDE[edge.source.side] === edge.target.side && source.anchor[along] !== target.anchor[along]
    const trials = new Map<number, ReturnType<typeof score>>()
    let straight = false
    if (opposite) for (let i = 0; i < sourceChoices.length; i++) for (let j = 0; j < targetChoices.length; j++) {
      const a = sourceChoices[i], b = targetChoices[j]
      if ((i === 0 && j === 0) || Math.abs((a ?? source.anchor[cross]) - (b ?? target.anchor[cross])) > 2 * ROUTE_EPSILON) continue
      const proposal = score(a, b)
      trials.set(i * targetChoices.length + j, proposal)
      if (proposal && proposal.cost[0] === 0 && proposal.cost[1] === 0) straight = true
    }
    let best: ReturnType<typeof score>
    for (let i = 0; i < sourceChoices.length; i++) for (let j = 0; j < targetChoices.length; j++) {
      const key = i * targetChoices.length + j
      if (key === 0 || (straight && !trials.has(key))) continue
      const proposal = trials.has(key) ? trials.get(key) : score(sourceChoices[i], targetChoices[j])
      if (!proposal) continue
      const { cost } = proposal
      const index = best ? cost.findIndex((value, axis) => Math.abs(value - best!.cost[axis]!) > ROUTE_EPSILON) : 0
      if (!best || (index >= 0 && cost[index]! < best.cost[index]!)) best = proposal
    }
    if (best) ({ source, target, points } = best.result)
  }
  const sourceFacesTarget = sideFacesPoint(source.anchor, edge.source.side, target.anchor)
  const targetFacesSource = sideFacesPoint(target.anchor, edge.target.side, source.anchor)

  const result: ArchitectureRoute = {
    source: edge.source,
    target: edge.target,
    label: edge.label,
    hasArrowStart: edge.hasArrowStart,
    hasArrowEnd: edge.hasArrowEnd,
    points,
    labelPosition: edge.label ? edgeMidpoint(points) : undefined,
    placement: sourceFacesTarget && targetFacesSource ? 'satisfied' : 'conflicted',
    sourceFacesTarget,
    targetFacesSource,
    obstacleFree: routeClearsObstacles(points, obstacles),
  }
  // A search or a slide read the previous pass's crossing prices. A group
  // contact can also slide if other ink touches the leads, outside the middle.
  return { route: result, directMiddle: !crossings && edge.source.boundary !== 'group' && edge.target.boundary !== 'group' ? direct : undefined }
}

interface RouteObstacle {
  x: number
  y: number
  width: number
  height: number
  id: string
  /** `group-band` blocks only runs along the band (a header band crossed
   * edge to edge); `group-header` blocks every run through it. */
  kind: 'service' | 'junction' | 'group' | 'group-header' | 'group-band'
}

export const ROUTE_CLEARANCE = 6
/** Contacts several relations take along one side of one service. */
export const SPREAD_CONTACT_PITCH = 6, SPREAD_CONTACT_MARGIN = 6
/** How far a route crossing a header band keeps from the title's text. */
const TITLE_CLEARANCE = 2 * ROUTE_CLEARANCE
const ROUTE_BEND_COST = 1e4
const ROUTE_MIN_RUN = 8
export const ROUTE_EPSILON = 0.001

/** The family renderer uses this retained measured band verbatim. */
function architectureHeaderObstacle(group: ArchitectureGroupFace): RouteObstacle | undefined {
  const height = group.headerHeight
  // The writer uses the retained band height independently of its frame.
  if (height === undefined || !Number.isFinite(height) || height < 0) {
    throw new LayoutCertificationError([{ strategy: 'architecture-final-headers', violations: [`group ${group.id}: missing or invalid measured header height`] }])
  }
  return height > 0 ? { id: group.id, kind: 'group-header', x: group.x, y: group.y, width: group.width, height } : undefined
}

/**
 * How a group's measured header band blocks a route (the header rule of
 * graph-group-header.ts): a route entering or leaving the group (`crossed`)
 * may cross the band edge to edge, vertically, clear of the title, which
 * runs from the frame's left side to the end of its label; any other route
 * keeps off the whole band.
 */
export function architectureHeaderObstacles(group: ArchitectureGroupFace, crossed: boolean, labelPadding: number): RouteObstacle[] {
  const band = architectureHeaderObstacle(group)
  if (!band || !crossed) return band ? [band] : []
  const title = titleClearX(group, labelPadding) - group.x
  return [{ ...band, kind: 'group-band' }, { ...band, width: Math.min(band.width, title) }]
}

/** The least x of a route crossing a group's header band beside its title:
 * the end of the painted title (icon offset, or label padding, plus the
 * label, as the renderer draws it) and TITLE_CLEARANCE. */
export function titleClearX(group: ArchitectureGroupFace, labelPadding: number): number {
  return group.x + (group.icon ? ARCHITECTURE_GROUP_ICON_TITLE_OFFSET : labelPadding) + (group.labelBlock?.width ?? 0) + TITLE_CLEARANCE
}

/** Groups that hold exactly one end of `edge`: the route enters or leaves
 * them. A `{group}` end sits on its group's frame, inside neither it nor out. */
export function groupsEdgeEntersOrLeaves(
  edge: Pick<ArchitectureDiagram['edges'][number], 'source' | 'target'>,
  servicesById: Map<string, ArchitectureService>,
  groups: Map<string, ArchitectureGroupFace>,
  junctionsById: Map<string, { parentId?: string }>,
): Set<string> {
  const chain = (end: ArchitectureEndpoint): Set<string> => {
    const parent = servicesById.get(end.id)?.parentId ?? junctionsById.get(end.id)?.parentId
    const result = new Set<string>()
    for (let current = end.boundary === 'group' ? parent && groups.get(parent)?.parentId : parent; current && !result.has(current); current = groups.get(current)?.parentId) result.add(current)
    return result
  }
  const source = chain(edge.source), target = chain(edge.target)
  return new Set([...source].filter(id => !target.has(id)).concat([...target].filter(id => !source.has(id))))
}

/**
 * Node cards, junctions, and unrelated group interiors are hard route
 * obstacles. An endpoint ancestor keeps its measured header as an obstacle
 * (architectureHeaderObstacles): a route entering or leaving it may cross the
 * band beside the title, and any other keeps off the band. A `{group}` north
 * exterior contact touches only the open band boundary.
 */
export function architectureRouteObstacles(
  edge: ArchitectureDiagram['edges'][number],
  servicesById: Map<string, ArchitectureService>,
  groups: Map<string, ArchitectureGroupFace>,
  services: ArchitectureServiceFace[],
  junctionsById: Map<string, ArchitectureJunctionFace>,
  labelPadding: number,
): RouteObstacle[] {
  const excludedGroups = endpointAncestorGroups(edge, servicesById, groups, junctionsById)
  const crossed = groupsEdgeEntersOrLeaves(edge, servicesById, groups, junctionsById)
  const inflate = (id: string, kind: RouteObstacle['kind'], bounds: Rectangle): RouteObstacle => ({
    id,
    kind,
    x: bounds.x - ROUTE_CLEARANCE,
    y: bounds.y - ROUTE_CLEARANCE,
    width: bounds.width + ROUTE_CLEARANCE * 2,
    height: bounds.height + ROUTE_CLEARANCE * 2,
  })
  const obstacles: RouteObstacle[] = []
  for (const service of services) {
    if (service.id === edge.source.id || service.id === edge.target.id) continue
    obstacles.push(inflate(service.id, 'service', unitRectangle(service)))
  }
  for (const junction of junctionsById.values()) {
    if (junction.id === edge.source.id || junction.id === edge.target.id) continue
    obstacles.push(inflate(junction.id, 'junction', unitRectangle(junction)))
  }
  for (const group of groups.values()) {
    if (excludedGroups.has(group.id)) obstacles.push(...architectureHeaderObstacles(group, crossed.has(group.id), labelPadding))
    else obstacles.push(inflate(group.id, 'group', unitRectangle(group)))
  }
  return obstacles
}

/**
 * The lead's exit, stopped a clearance short of a frame line it would end on
 * (or just short of) when meeting it head-on, so the route does not turn onto it.
 */
function leadShortOfFrames(endpoint: { anchor: Point; exit: Point }, side: ArchitectureEndpoint['side'], frames: readonly FrameLine[]): Point {
  const horizontal = side === 'L' || side === 'R'
  const forward = side === 'R' || side === 'B'
  let distance = Math.abs(horizontal ? endpoint.exit.x - endpoint.anchor.x : endpoint.exit.y - endpoint.anchor.y)
  for (const [p, q] of frames) {
    if ((Math.abs(p.x - q.x) <= ROUTE_EPSILON) !== horizontal) continue
    const cross = horizontal ? endpoint.anchor.y : endpoint.anchor.x
    if (cross < Math.min(horizontal ? p.y : p.x, horizontal ? q.y : q.x) - ROUTE_EPSILON || cross > Math.max(horizontal ? p.y : p.x, horizontal ? q.y : q.x) + ROUTE_EPSILON) continue
    const face = ((horizontal ? p.x : p.y) - (horizontal ? endpoint.anchor.x : endpoint.anchor.y)) * (forward ? 1 : -1)
    if (face > ROUTE_CLEARANCE + ROUTE_EPSILON && Math.abs(distance - face) < ROUTE_CLEARANCE - ROUTE_EPSILON) distance = face - ROUTE_CLEARANCE
  }
  return movePoint(endpoint.anchor, side, distance)
}

/** Groups that contain either endpoint, innermost first per endpoint. */
function endpointAncestorGroups(
  edge: ArchitectureDiagram['edges'][number],
  servicesById: Map<string, ArchitectureService>,
  groups: Map<string, ArchitectureGroupFace>,
  junctionsById: Map<string, ArchitectureJunctionFace>,
): Set<string> {
  const ancestors = new Set<string>()
  for (const endpoint of [edge.source, edge.target]) {
    let current = servicesById.get(endpoint.id)?.parentId ?? junctionsById.get(endpoint.id)?.parentId
    while (current && !ancestors.has(current)) {
      ancestors.add(current)
      current = groups.get(current)?.parentId
    }
  }
  return ancestors
}

export type FrameLine = readonly [Point, Point]

/**
 * The drawn frame sides and header divider of every group that contains an
 * endpoint. A route may cross these lines but should not run along them.
 * (Unrelated groups and cards are already obstacles inflated by the route
 * clearance; the endpoints' own cards are added by the caller.)
 */
export function ancestorFrameLines(
  edge: ArchitectureDiagram['edges'][number],
  servicesById: Map<string, ArchitectureService>,
  groups: Map<string, ArchitectureGroupFace>,
  junctionsById: Map<string, ArchitectureJunctionFace>,
): FrameLine[] {
  const lines: FrameLine[] = []
  for (const id of endpointAncestorGroups(edge, servicesById, groups, junctionsById)) {
    const group = groups.get(id)
    if (!group) continue
    lines.push(...boxLines(unitRectangle(group)))
    if (group.headerHeight) lines.push([{ x: group.x, y: group.y + group.headerHeight }, { x: group.x + group.width, y: group.y + group.headerHeight }])
  }
  return lines
}

/** The four sides of a drawn box. */
function boxLines(box: Rectangle): FrameLine[] {
  const x0 = box.x, y0 = box.y, x1 = box.x + box.width, y1 = box.y + box.height
  return [[{ x: x0, y: y0 }, { x: x1, y: y0 }], [{ x: x0, y: y1 }, { x: x1, y: y1 }], [{ x: x0, y: y0 }, { x: x0, y: y1 }], [{ x: x1, y: y0 }, { x: x1, y: y1 }]]
}

/** Whether a segment runs on, or within ROUTE_CLEARANCE beside, a frame line. */
export function runsAlongFrame(points: readonly Point[], frames: readonly FrameLine[]): boolean {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!
    const vertical = Math.abs(a.x - b.x) <= ROUTE_EPSILON
    if (!vertical && Math.abs(a.y - b.y) > ROUTE_EPSILON) continue
    for (const [p, q] of frames) {
      if ((Math.abs(p.x - q.x) <= ROUTE_EPSILON) !== vertical) continue
      const offset = vertical ? Math.abs(p.x - a.x) : Math.abs(p.y - a.y)
      const lo = Math.max(Math.min(vertical ? a.y : a.x, vertical ? b.y : b.x), Math.min(vertical ? p.y : p.x, vertical ? q.y : q.x))
      const hi = Math.min(Math.max(vertical ? a.y : a.x, vertical ? b.y : b.x), Math.max(vertical ? p.y : p.x, vertical ? q.y : q.x))
      if (offset < ROUTE_CLEARANCE - ROUTE_EPSILON && hi - lo > ROUTE_EPSILON) return true
    }
  }
  return false
}

function sideFacesPoint(anchor: Point, side: ArchitectureEndpoint['side'], other: Point): boolean {
  switch (side) {
    case 'L': return other.x < anchor.x - ROUTE_EPSILON
    case 'R': return other.x > anchor.x + ROUTE_EPSILON
    case 'T': return other.y < anchor.y - ROUTE_EPSILON
    case 'B': return other.y > anchor.y + ROUTE_EPSILON
  }
}

export function routeClearsObstacles(points: Point[], obstacles: RouteObstacle[]): boolean {
  for (let i = 1; i < points.length; i++) {
    if (obstacles.some(obstacle => segmentCrossesObstacleInterior(points[i - 1]!, points[i]!, obstacle))) return false
  }
  return true
}

function segmentCrossesObstacleInterior(a: Point, b: Point, obstacle: RouteObstacle): boolean {
  if (obstacle.kind === 'group-band') {
    if (Math.abs(a.x - b.x) <= ROUTE_EPSILON) return false
    if (Math.abs(a.y - b.y) > ROUTE_EPSILON) return true
    return a.y > obstacle.y + ROUTE_EPSILON && a.y < obstacle.y + obstacle.height - ROUTE_EPSILON
      && Math.min(a.x, b.x) < obstacle.x + obstacle.width - ROUTE_EPSILON && Math.max(a.x, b.x) > obstacle.x + ROUTE_EPSILON
  }
  if (obstacle.kind === 'group-header') {
    let low = 0, high = 1
    for (const [start, delta, min, max] of [
      [a.x, b.x - a.x, obstacle.x, obstacle.x + obstacle.width],
      [a.y, b.y - a.y, obstacle.y, obstacle.y + obstacle.height],
    ]) {
      // A run level or upright up to rounding is one, as in the branches below.
      if (Math.abs(delta!) <= ROUTE_EPSILON) { if (start! <= min! + ROUTE_EPSILON || start! >= max! - ROUTE_EPSILON) return false; continue }
      const first = (min! - start!) / delta!, last = (max! - start!) / delta!
      low = Math.max(low, Math.min(first, last)); high = Math.min(high, Math.max(first, last))
      if (low >= high) return false
    }
    return low < high
  }
  if (Math.abs(a.y - b.y) <= ROUTE_EPSILON) {
    return a.y > obstacle.y + ROUTE_EPSILON
      && a.y < obstacle.y + obstacle.height - ROUTE_EPSILON
      && Math.min(a.x, b.x) < obstacle.x + obstacle.width - ROUTE_EPSILON
      && Math.max(a.x, b.x) > obstacle.x + ROUTE_EPSILON
  }
  if (Math.abs(a.x - b.x) <= ROUTE_EPSILON) {
    return a.x > obstacle.x + ROUTE_EPSILON
      && a.x < obstacle.x + obstacle.width - ROUTE_EPSILON
      && Math.min(a.y, b.y) < obstacle.y + obstacle.height - ROUTE_EPSILON
      && Math.max(a.y, b.y) > obstacle.y + ROUTE_EPSILON
  }
  return true
}

/** Cost per pixel of a level run in a group's title strip: below one bend
 * over any route, so it only settles a jog between equal routes elsewhere. */
const TITLE_STRIP_COST = 0.5

/** The strip of each group between its header band and its first member or
 * child group (`lo`, `hi`): a level run there reads as underlining the title
 * (EDGE_UNDER_GROUP_TITLE). */
export function titleStrips(groups: Map<string, ArchitectureGroupFace>, services: readonly ArchitectureServiceFace[], junctions: Map<string, ArchitectureJunctionFace>): [number, number][] {
  const members = [...services, ...junctions.values(), ...groups.values()]
  return [...groups.values()].flatMap(group => {
    const tops = members.filter(member => member.parentId === group.id).map(member => member.y)
    const lo = group.y + (group.headerHeight ?? 0), hi = Math.min(group.y + group.height, ...tops)
    return group.headerHeight && hi > lo ? [[lo, hi] as [number, number]] : []
  })
}

/**
 * The shared orthogonal router over the obstacle faces and endpoint lanes,
 * never through an obstacle's interior. Turning off an anchor lead counts as
 * a bend; crossing another relation costs half a bend, so a detour avoids it
 * unless that needs another bend; no turn follows the last by less than
 * ROUTE_MIN_RUN, so a detour never makes a visible tiny jog.
 */
function routeOrthogonalAroundObstacles(start: Point, end: Point, obstacles: RouteObstacle[], startHeading: RouterDirection | undefined, endHeading: RouterDirection | undefined, drawn: readonly Point[][], strips: readonly (readonly [number, number])[], frames?: readonly FrameLine[], lanes: readonly FrameLine[] = frames ?? []): Point[] | null {
  // Lanes a clearance either side of each outline line (`lanes`, every frame
  // and endpoint card side), so a route keeping off `frames` still has
  // somewhere to run.
  const frameX = lanes.filter(([p, q]) => p.x === q.x).flatMap(([p]) => [p.x - ROUTE_CLEARANCE, p.x + ROUTE_CLEARANCE])
  const frameY = lanes.filter(([p, q]) => p.y === q.y).flatMap(([p]) => [p.y - ROUTE_CLEARANCE, p.y + ROUTE_CLEARANCE])
  const channelY = [...obstacles.flatMap(obstacle => [obstacle.y, obstacle.y + obstacle.height]), ...frameY]
  const route = routeOrthogonal({
    start, end, exit: ANY_DIRECTION, entry: ANY_DIRECTION, startHeading, endHeading, clearance: 0, channelsOnly: true,
    bendCost: ROUTE_BEND_COST, minRun: ROUTE_MIN_RUN,
    crossings: { segments: drawn.flatMap(points => points.slice(1).map((point, index) => [points[index]!, point] as const)), cost: ROUTE_BEND_COST / 2 },
    obstacles: obstacles.filter(obstacle => obstacle.kind !== 'group-band').map(routerBox),
    axisObstacles: { horizontal: obstacles.filter(obstacle => obstacle.kind === 'group-band').map(routerBox) },
    channels: { x: [...obstacles.flatMap(obstacle => [obstacle.x, obstacle.x + obstacle.width]), ...frameX], y: channelY },
    lineCosts: { y: channelY.filter(at => strips.some(([lo, hi]) => at > lo && at < hi)).map(at => ({ at, cost: TITLE_STRIP_COST })) },
    ...(frames ? { avoid: { segments: frames, separation: ROUTE_CLEARANCE, gap: 0 } } : {}),
  })
  return route ? route.map(point => ({ x: point.x, y: point.y })) : null
}
const ANY_DIRECTION = ['E', 'S', 'W', 'N'] as const
const routerBox = (obstacle: RouteObstacle): Rectangle => rectangleFromEdges(obstacle.x, obstacle.y, obstacle.x + obstacle.width, obstacle.y + obstacle.height)
/** Direction of an axis-aligned lead from `from` to `to`, when it has length. */
function headingOf(from: Point, to: Point): RouterDirection | undefined {
  if (from.x === to.x && from.y === to.y) return undefined
  if (from.y === to.y) return to.x > from.x ? 'E' : 'W'
  return from.x === to.x ? (to.y > from.y ? 'S' : 'N') : undefined
}


/**
 * Edge labels default to their route midpoints; two edges running the same
 * corridor put both labels in the same spot (2026-07 overlap audit: the
 * curated Event Spine sample's `private link`/`persists events` pair, 37% of
 * fuzzed diagrams). Slide the later label along its OWN polyline to the first
 * arc position (center-out, deterministic) whose box clears every earlier
 * label box and every service box; leave it when nothing clears (surfaced by
 * eval/overlap-audit rather than hidden).
 */
export function separateEdgeLabels(
  edges: ArchitectureEdgeFace[],
  services: ArchitectureServiceFace[],
  metrics?: ArchitectureLayoutMetrics,
): void {
  const FS = metrics?.edgeFontSize ?? 11
  const FW = metrics?.edgeFontWeight ?? 400
  const PAD = 6
  const boxAt = (edge: ArchitectureEdgeFace, cx: number, cy: number): Rectangle => {
    const block = edge.labelBlock ?? preparePixelText(edge.label!, { display: 'formatted', fontSize: FS, fontWeight: FW, letterSpacing: metrics?.edgeLetterSpacing })
    const w = block.width + PAD * 2
    const h = block.height + PAD * 2
    return rectangleFromEdges(cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2)
  }
  const intersects = (a: Rectangle, b: Rectangle): boolean =>
    Math.min(a.right, b.right) - Math.max(a.x, b.x) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y) > 0.5
  const serviceBoxes: Rectangle[] = services.map(sv => rectangleFromSize(sv.x, sv.y, sv.width, sv.height))
  const labeled = edges.filter(e => e.label && e.labelPosition && e.points.length >= 2)
  const placed: Rectangle[] = []
  for (const edge of labeled) {
    const current = boxAt(edge, edge.labelPosition!.x, edge.labelPosition!.y)
    const collides = (b: Rectangle): boolean => placed.some(o => intersects(b, o)) || serviceBoxes.some(o => intersects(b, o))
    if (!collides(current)) { placed.push(current); continue }
    // Arc-length candidates along the polyline, center-out.
    const pts = edge.points
    const segLens: number[] = []
    let total = 0
    for (let i = 1; i < pts.length; i++) { const l = Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y); segLens.push(l); total += l }
    const at = (dist: number): { x: number; y: number } => {
      let d = dist
      for (let i = 0; i < segLens.length; i++) {
        if (d <= segLens[i]! || i === segLens.length - 1) {
          const t = segLens[i]! === 0 ? 0 : Math.max(0, Math.min(1, d / segLens[i]!))
          return { x: pts[i]!.x + (pts[i + 1]!.x - pts[i]!.x) * t, y: pts[i]!.y + (pts[i + 1]!.y - pts[i]!.y) * t }
        }
        d -= segLens[i]!
      }
      return pts[pts.length - 1]!
    }
    const fractions = [0.5, 0.4, 0.6, 0.3, 0.7, 0.25, 0.75, 0.2, 0.8, 0.15, 0.85]
    let chosen = current
    for (const f of fractions) {
      const q = at(total * f)
      const b = boxAt(edge, q.x, q.y)
      if (!collides(b)) { edge.labelPosition = { x: q.x, y: q.y }; chosen = b; break }
    }
    placed.push(chosen)
  }
}

function resolveEndpoint(
  endpoint: ArchitectureEndpoint,
  servicesById: Map<string, ArchitectureService>,
  serviceBounds: Map<string, ArchitectureServiceFace>,
  junctionBounds: Map<string, ArchitectureJunctionFace>,
  groups: Map<string, ArchitectureGroupFace>,
  lead = 0,
  along?: number,
): ResolvedEndpoint {
  if (endpoint.boundary === 'group') {
    const service = servicesById.get(endpoint.id)!
    const serviceBoundsEntry = serviceBounds.get(endpoint.id)!
    const group = groups.get(service.parentId!)!
    const anchor = groupAnchor(group, unitRectangle(serviceBoundsEntry), endpoint.side)
    if (along !== undefined) anchor[endpoint.side === 'L' || endpoint.side === 'R' ? 'y' : 'x'] = along
    return { anchor, exit: movePoint(anchor, endpoint.side, Math.max(EDGE_EXIT_GAP, lead)) }
  }

  const serviceBoundsEntry = serviceBounds.get(endpoint.id)
  if (serviceBoundsEntry) {
    const anchor = rectAnchor(unitRectangle(serviceBoundsEntry), endpoint.side)
    if (along !== undefined) anchor[endpoint.side === 'L' || endpoint.side === 'R' ? 'y' : 'x'] = along
    return { anchor, exit: movePoint(anchor, endpoint.side, Math.max(EDGE_EXIT_GAP, lead)) }
  }

  const junctionBoundsEntry = junctionBounds.get(endpoint.id)
  if (!junctionBoundsEntry) {
    throw new BasaltInvariantError(`Unknown architecture endpoint "${endpoint.id}"`)
  }

  const anchor = circleAnchor(unitRectangle(junctionBoundsEntry), endpoint.side)
  return { anchor, exit: movePoint(anchor, endpoint.side, Math.max(EDGE_EXIT_GAP * 0.75, lead)) }
}

export function rectAnchor(bounds: Rectangle, side: ArchitectureEndpoint['side']): Point {
  switch (side) {
    case 'L': return { x: bounds.x, y: bounds.y + bounds.height / 2 }
    case 'R': return { x: bounds.x + bounds.width, y: bounds.y + bounds.height / 2 }
    case 'T': return { x: bounds.x + bounds.width / 2, y: bounds.y }
    case 'B': return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height }
  }
}

function circleAnchor(bounds: Rectangle, side: ArchitectureEndpoint['side']): Point {
  const cx = bounds.x + bounds.width / 2
  const cy = bounds.y + bounds.height / 2
  const r = Math.min(bounds.width, bounds.height) / 2

  switch (side) {
    case 'L': return { x: cx - r, y: cy }
    case 'R': return { x: cx + r, y: cy }
    case 'T': return { x: cx, y: cy - r }
    case 'B': return { x: cx, y: cy + r }
  }
}

function groupAnchor(group: ArchitectureGroupFace, child: Rectangle, side: ArchitectureEndpoint['side']): Point {
  const childCx = child.x + child.width / 2
  const childCy = child.y + child.height / 2

  switch (side) {
    case 'L':
      return {
        x: group.x,
        y: clamp(childCy, group.y + GROUP_EDGE_PAD, group.y + group.height - GROUP_EDGE_PAD),
      }
    case 'R':
      return {
        x: group.x + group.width,
        y: clamp(childCy, group.y + GROUP_EDGE_PAD, group.y + group.height - GROUP_EDGE_PAD),
      }
    case 'T':
      return {
        x: clamp(childCx, group.x + GROUP_EDGE_PAD, group.x + group.width - GROUP_EDGE_PAD),
        y: group.y,
      }
    case 'B':
      return {
        x: clamp(childCx, group.x + GROUP_EDGE_PAD, group.x + group.width - GROUP_EDGE_PAD),
        y: group.y + group.height,
      }
  }
}

function routeBetween(
  start: Point,
  end: Point,
  sourceSide: ArchitectureEndpoint['side'],
  targetSide: ArchitectureEndpoint['side'],
): Point[] {
  if (start.x === end.x || start.y === end.y) return []

  const sourceAxis = sideAxis(sourceSide)
  const targetAxis = sideAxis(targetSide)

  if (sourceAxis !== targetAxis) {
    return sourceAxis === 'horizontal'
      ? [{ x: end.x, y: start.y }]
      : [{ x: start.x, y: end.y }]
  }

  if (sourceAxis === 'horizontal') {
    const midX = (start.x + end.x) / 2
    return [
      { x: midX, y: start.y },
      { x: midX, y: end.y },
    ]
  }

  const midY = (start.y + end.y) / 2
  return [
    { x: start.x, y: midY },
    { x: end.x, y: midY },
  ]
}

function sideAxis(side: ArchitectureEndpoint['side']): 'horizontal' | 'vertical' {
  return side === 'L' || side === 'R' ? 'horizontal' : 'vertical'
}

function movePoint(point: Point, side: ArchitectureEndpoint['side'], distance: number): Point {
  switch (side) {
    case 'L': return { x: point.x - distance, y: point.y }
    case 'R': return { x: point.x + distance, y: point.y }
    case 'T': return { x: point.x, y: point.y - distance }
    case 'B': return { x: point.x, y: point.y + distance }
  }
}

export function simplifyOrthogonalPoints(points: Point[]): Point[] {
  const simplified: Point[] = []
  let previousInput: Point | undefined
  for (const point of points) {
    // Deduplicate authored neighbors before reducing collinearity: a U-turn
    // can introduce equal endpoints which the old reduction retained.
    if (previousInput && previousInput.x === point.x && previousInput.y === point.y) continue
    previousInput = point
    while (simplified.length > 1) {
      const prev = simplified[simplified.length - 2]!, curr = simplified[simplified.length - 1]!
      if ((prev.x === curr.x && curr.x === point.x) || (prev.y === curr.y && curr.y === point.y)) simplified.pop()
      else break
    }
    simplified.push(point)
  }
  return simplified
}

/** The point halfway along an edge route, measuring each segment by its
 * Manhattan length (routes are orthogonal). The renderer uses it too, for
 * edges that reach it without a laid-out label position. */
export function edgeMidpoint(points: Point[]): Point {
  if (points.length === 0) return { x: 0, y: 0 }
  if (points.length === 1) return points[0]!

  let total = 0
  for (let i = 1; i < points.length; i++) {
    total += segmentLength(points[i - 1]!, points[i]!)
  }

  let remaining = total / 2
  for (let i = 1; i < points.length; i++) {
    const start = points[i - 1]!
    const end = points[i]!
    const length = segmentLength(start, end)
    if (remaining <= length) {
      const ratio = length === 0 ? 0 : remaining / length
      return {
        x: start.x + (end.x - start.x) * ratio,
        y: start.y + (end.y - start.y) * ratio,
      }
    }
    remaining -= length
  }

  return points[points.length - 1]!
}

function segmentLength(a: Point, b: Point): number {
  return Math.abs(b.x - a.x) + Math.abs(b.y - a.y)
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}
