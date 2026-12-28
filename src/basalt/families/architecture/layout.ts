import { nativeEnabled, observeNative } from '../../native-options.ts'
import { placeArchitectureGrid } from './grid.ts'
import { countPolylineCrossings, measureRouteContacts } from '../../../shared/edge-crossings.ts'
import { architectureMarkerTerminal } from '../../../architecture/markers.ts'
import { architectureIconFallbackBlock } from '../../../architecture/icon-layout.ts'
import { assertArchitectureDiagramWork } from '../../../shared/family-work-limits.ts'
import { LayoutCertificationError } from '../../../layout/certification-error.ts'
import type { Point, RenderOptions } from '../../../types.ts'
import { ARCHITECTURE_DEFAULT_LAYER_SPACING, ARCHITECTURE_DEFAULT_NODE_SPACING, ARCHITECTURE_GROUP_ICON_TITLE_OFFSET, DEFAULT_ARCHITECTURE_VISUAL, architectureLayoutMetrics } from '../../../architecture/config.ts'
import type { ArchitectureLayoutMetrics } from '../../../architecture/config.ts'
import { runElkGraphBackend } from '../../../layout/backend.ts'
import { architectureToMermaidGraph } from '../../../architecture/parser.ts'
import { preparePixelText } from '../../../shared/prepared-text.ts'
import type { ArchitectureDiagram, ArchitectureEndpoint, PositionedArchitectureDiagram } from '../../../architecture/types.ts'
import { applyArchitectureAlignments, applyArchitectureSideConstraints, clearGroupTitlesOverTopContacts, expandGroupBounds, memberExtentX, trimGroupSides } from './arrange.ts'
import { placeArchitectureGraph, type ArchitecturePlacedGroup, type ArchitecturePlacement } from './place.ts'
import { ArchitectureEdgeFace, ArchitectureGroupFace, ArchitectureJunctionFace, ArchitectureServiceFace, createArchitectureLayout, edgeOwner, positionedArchitectureView, setCanvas, translateArchitecture, type ArchitectureLayout } from './positioned.ts'
import { ROUTE_EPSILON, SPREAD_CONTACT_MARGIN, SPREAD_CONTACT_PITCH, ancestorFrameLines, architectureHeaderObstacles, architectureRouteObstacles, edgeMidpoint, groupsEdgeEntersOrLeaves, routeArchitectureEdge, routeClearsObstacles, runsAlongFrame, separateEdgeLabels, titleStrips, type ArchitectureCandidate, type FrameLine } from './route.ts'
import { GROUP_EDGE_PAD, JUNCTION_PLACEMENT_PADDING, EMPTY_GROUP_BODY, ARCHITECTURE_TITLE_FONT_SIZE, ARCHITECTURE_TITLE_FONT_WEIGHT, TITLE_Y, EDGE_LABEL_PADDING, LABEL_CANVAS_MARGIN, TITLE_SIDE_PADDING } from './shared.ts'
/**
 * Place on discrete tracks when the authored constraints permit it, or
 * use ELK placement and family corrections. Both write the same slab and
 * use the same side-port router, header checks and canvas calculation.
 */
export function layoutArchitectureOnBasalt(
  diagram: ArchitectureDiagram,
  options: RenderOptions = {},
  metrics?: ArchitectureLayoutMetrics,
  readRows = false,
): PositionedArchitectureDiagram {
  return layoutArchitecture(diagram, options, metrics, true, readRows)
}

/** The placement half of layoutArchitectureOnBasalt: services, junctions,
 * group frames and title, after alignments, side constraints and the title
 * shift, with no edges. It computes no routes, so it neither moves the
 * drawing for routes or edge labels nor checks routes against group headers.
 * The terminal adapter projects this placement into cells. */
export function placeArchitectureOnBasalt(diagram: ArchitectureDiagram, options: RenderOptions = {}): PositionedArchitectureDiagram {
  return layoutArchitecture(diagram, options, undefined, false)
}

function layoutArchitecture(
  diagram: ArchitectureDiagram,
  options: RenderOptions,
  metrics: ArchitectureLayoutMetrics | undefined,
  routed: boolean,
  readRows = false,
): PositionedArchitectureDiagram {
  assertArchitectureDiagramWork(diagram)
  const typography = metrics ?? architectureLayoutMetrics(DEFAULT_ARCHITECTURE_VISUAL)
  const roleBlock = (source: string, role: 'service' | 'group' | 'edge') => preparePixelText(source, {
    display: 'formatted', transform: typography[`${role}TextTransform`], fontSize: typography[`${role}FontSize`],
    fontWeight: typography[`${role}FontWeight`], letterSpacing: typography[`${role}LetterSpacing`],
    fontFamily: role === 'group' ? typography.groupFont : undefined,
  })
  const serviceText = new Map(diagram.services.map(service => [service.id, roleBlock(service.label, 'service')]))
  const groupText = new Map(diagram.groups.map(group => [group.id, roleBlock(group.label, 'group')]))
  const edgeText = diagram.edges.map(edge => edge.label === undefined ? undefined : roleBlock(edge.label, 'edge'))
  const requestedHeaderMinimum = options.architecture?.visual?.groupHeaderHeight
  if (requestedHeaderMinimum !== undefined && (!Number.isFinite(requestedHeaderMinimum) || requestedHeaderMinimum <= 0)) throw new RangeError('Invalid Architecture group-header minimum')
  const reservedHeaderPadding = requestedHeaderMinimum === undefined ? undefined : Math.max(GROUP_EDGE_PAD, typography.groupPaddingY)
  const junctionDiameter = 2 * (typography.junctionOuterRadius ?? DEFAULT_ARCHITECTURE_VISUAL.junctionOuterRadius)
  const iconTextBlocks = new Map(diagram.services.filter(service => service.iconText !== undefined).map(service => [service.id, preparePixelText(service.iconText!, {
    display: 'literal', fontSize: typography.serviceFontSize, fontWeight: 700,
  })]))
  const servicesById = new Map(diagram.services.map((service) => [service.id, service]))
  const groupsById = new Map(diagram.groups.map((group) => [group.id, group]))
  const junctionsById = new Map(diagram.junctions.map((junction) => [junction.id, junction]))

  // Selection owns the completed family artifact. A raw placement cannot
  // publish success before its alignments, contacts and headers have passed.
  const finish = (layout: ArchitectureLayout, positioned: ArchitecturePlacement, grid = false): PositionedArchitectureDiagram => {
    const { slab, services, junctions } = layout
    const serviceBounds = new Map<string, ArchitectureServiceFace>()
    const junctionBounds = new Map<string, ArchitectureJunctionFace>()

    for (const node of positioned.nodes) {
      if (servicesById.has(node.id)) {
        const service = servicesById.get(node.id)!
        const placed = new ArchitectureServiceFace(slab, node.box, service.id, service.label, service.icon, service.parentId)
        placed.labelBlock = serviceText.get(service.id)
        if (service.iconText !== undefined) { placed.iconText = service.iconText; placed.iconTextBlock = iconTextBlocks.get(service.id) }
        placed.iconFallbackBlock = architectureIconFallbackBlock(service.icon, typography.serviceIconSize ?? DEFAULT_ARCHITECTURE_VISUAL.serviceIconSize)
        services.push(placed)
        serviceBounds.set(node.id, placed)
      } else if (junctionsById.has(node.id)) {
        const junction = junctionsById.get(node.id)!
        const placed = new ArchitectureJunctionFace(slab, node.box, junction.id, junction.parentId)
        // The ring sits centred in its placement clearance.
        placed.setBox(placed.x + (placed.width - junctionDiameter) / 2, placed.y + (placed.height - junctionDiameter) / 2, junctionDiameter, junctionDiameter)
        junctions.push(placed)
        junctionBounds.set(node.id, placed)
      }
    }

    // Keep architecture SVG layering stable even when the graph engine changes
    // compound-node layout order: root services render before grouped services,
    // then source order decides ties.
    const serviceOrder = new Map(diagram.services.map((service, index) => [service.id, index]))
    services.sort((a, b) => {
      const topLevelDelta = Number(Boolean(a.parentId)) - Number(Boolean(b.parentId))
      return topLevelDelta || (serviceOrder.get(a.id) ?? 0) - (serviceOrder.get(b.id) ?? 0)
    })

    // Upstream `align row|column` is a geometry constraint, not parser
    // tolerance. Apply it after the graph engine establishes a deterministic
    // order and before group bounds/architecture routes are frozen. Directive
    // order seeds the free-axis positions; complete-component gap repair then
    // preserves visibility when row and column requests intersect.
    if (!grid || diagram.alignments.length > 1) applyArchitectureAlignments(
      diagram,
      services,
      junctions,
      options.nodeSpacing ?? ARCHITECTURE_DEFAULT_NODE_SPACING,
    )
    // Arrays and route lookups share the actual positioned items, so every
    // alignment/side-constraint move updates their authored contacts together.

    const flatGroups = layout.flatGroups, groups = layout.groups
    const frame = (placed: ArchitecturePlacedGroup): ArchitectureGroupFace => {
      const meta = groupsById.get(placed.id)
      const face = new ArchitectureGroupFace(slab, placed.box, placed.id, meta?.label ?? placed.id, meta?.icon, meta?.parentId, placed.headerHeight, placed.children.map(frame))
      flatGroups.set(face.id, face)
      return face
    }
    groups.push(...positioned.groups.map(frame))
    for (const group of flatGroups.values()) {
      group.labelBlock = groupText.get(group.id)
      group.iconFallbackBlock = architectureIconFallbackBlock(group.icon, typography.iconSize ?? DEFAULT_ARCHITECTURE_VISUAL.iconSize)
    }
    expandGroupBounds(groups, services, junctions, diagram.alignments.length > 0, reservedHeaderPadding)
    // The side padding placement gave each frame, kept when packing below
    // pulls the frame's members closer together.
    const sidePadding = new Map([...flatGroups.values()].map(group => {
      const extent = memberExtentX(group, services, junctions)
      return [group.id, extent ? { left: extent.left - group.x, right: group.x + group.width - extent.right } : undefined] as const
    }))
    const labelPadding = typography.groupLabelPaddingX ?? DEFAULT_ARCHITECTURE_VISUAL.groupLabelPaddingX
    const sideConstraintsChanged = (!grid || diagram.alignments.length > 1) && applyArchitectureSideConstraints(
      diagram,
      services,
      junctions,
      flatGroups,
      options.nodeSpacing ?? ARCHITECTURE_DEFAULT_NODE_SPACING,
      servicesById,
      groupsById,
      junctionsById,
      serviceBounds,
      junctionBounds,
      edgeText,
      labelPadding,
      reservedHeaderPadding,
    )
    if (sideConstraintsChanged) {
      // Port constraints can reorder a child or a whole nested group. Refit once
      // more before resolving `{group}` anchors and route obstacles.
      expandGroupBounds(groups, services, junctions, true, reservedHeaderPadding)
      // Refitting only grows a frame, so a frame whose members packing drew
      // together kept its old width as empty space at one side. Trim it back
      // to its members and placement's side padding, never narrower than its
      // title.
      trimGroupSides(groups, services, junctions, sidePadding, group =>
        (group.icon ? ARCHITECTURE_GROUP_ICON_TITLE_OFFSET : labelPadding) + (group.labelBlock?.width ?? 0) + labelPadding)
    }
    const titlesMoved = clearGroupTitlesOverTopContacts(diagram, groups, flatGroups, services, junctions, servicesById, labelPadding, reservedHeaderPadding)

    if (diagram.alignments.length) {
      // Side ordering and container cleanup must preserve every fixed-axis
      // component before final contacts and route obstacles are derived.
      const alignedItems = new Map([...services, ...junctions].map(item => [item.id, item]))
      const alignmentFailures = diagram.alignments.flatMap(alignment => {
        const centers = alignment.members.map(id => {
          const item = alignedItems.get(id)!
          return alignment.axis === 'row' ? item.y + item.height / 2 : item.x + item.width / 2
        })
        return Math.max(...centers) - Math.min(...centers) <= ROUTE_EPSILON ? [] : [`${alignment.axis} alignment lost for ${alignment.members.join(', ')}`]
      })
      if (alignmentFailures.length) throw new LayoutCertificationError([{ strategy: 'architecture-final-alignments', violations: alignmentFailures }])
    }

    // The canvas and title after the route-independent moves: the alignment
    // margins and the title shift. Both translate the whole layout.
    const frameCanvas = () => {
      const titleBlock = diagram.title ? preparePixelText(diagram.title, {
        display: 'formatted', transform: metrics?.groupTextTransform,
        fontSize: ARCHITECTURE_TITLE_FONT_SIZE, fontWeight: ARCHITECTURE_TITLE_FONT_WEIGHT, safeFont: true,
      }) : undefined
      const titleText = titleBlock?.text
      const titleHeight = titleBlock ? titleBlock.height - (titleBlock.lineHeight - titleBlock.fontSize) : 0
      let width = positioned.width
      let height = positioned.height
      if (diagram.alignments.length > 0 || sideConstraintsChanged || titlesMoved) {
        // Alignment may collapse several old ranks into one; derive the canvas
        // from post-constraint geometry instead of retaining ELK's stale extent.
        // That holds for the top and left margins too: lining units up can move
        // the unit that started the drawing away from its corner.
        const items = [...services, ...junctions, ...groups]
        const outX = Math.max(0, Math.min(...items.map(item => item.x)) - 40), outY = Math.max(0, Math.min(...items.map(item => item.y)) - 40)
        if (outX > 0 || outY > 0) translateArchitecture(layout, -outX, -outY)
        width = Math.max(
          80,
          ...services.map(service => service.x + service.width + 40),
          ...junctions.map(junction => junction.x + junction.width + 40),
          ...groups.map(group => group.x + group.width + 40),
        )
        height = Math.max(
          80,
          ...services.map(service => service.y + service.height + 40),
          ...junctions.map(junction => junction.y + junction.height + 40),
          ...groups.map(group => group.y + group.height + 40),
        )
      }
      if (titleText) {
        width = Math.max(width, titleBlock!.width + TITLE_SIDE_PADDING * 2)
        // The centered title owns its complete block. Move the graph as one unit
        // so nested groups, ports and routed labels retain their relative geometry.
        const titleTop = TITLE_Y - ARCHITECTURE_TITLE_FONT_SIZE / 2
        const contentTop = Math.min(...services.map(s => s.y), ...junctions.map(j => j.y), ...[...flatGroups.values()].map(g => g.y))
        const shiftY = Math.max(0, titleTop + titleHeight + 11 - contentTop)
        translateArchitecture(layout, undefined, shiftY)
        height = Math.max(height + shiftY, titleTop + titleHeight + 20)
      }
      return { width, height, titleBlock, titleText, titleHeight }
    }
    // Members sit below the band (and an explicit header minimum's padding):
    // a route may cross a band, a member never covers one.
    const membersAboveHeader = (): string[] => [...flatGroups.values()].flatMap(group =>
      [...group.children, ...services.filter(service => service.parentId === group.id), ...junctions.filter(junction => junction.parentId === group.id)]
        .filter(child => child.y < group.y + group.headerHeight! + (reservedHeaderPadding ?? 0) - ROUTE_EPSILON)
        .map(child => `group ${group.id}: child ${child.id} lacks reserved header clearance`))
    if (!routed) {
      const { width, height, titleBlock, titleText, titleHeight } = frameCanvas()
      const headerFailures = membersAboveHeader()
      if (headerFailures.length) throw new LayoutCertificationError([{ strategy: 'architecture-final-headers', violations: headerFailures }])
      setCanvas(layout, width, height)
      if (titleText) layout.title = { text: titleText, block: titleBlock, anchor: slab.appendPoint({ owner: slab.boxes.owner[layout.canvas]!, role: 'text-anchor', x: width / 2, y: TITLE_Y + (titleHeight - ARCHITECTURE_TITLE_FONT_SIZE) / 2 }) }
      return positionedArchitectureView(layout, readRows)
    }

    // Relations from different sources arriving on one side of one service
    // each take their own contact along that side, in the order of their
    // sources, so a reader can follow each back (mermaid#6194: six
    // bidirectional relations into vCenter's right side drew one trunk).
    // Relations leaving one contact fan out from it and keep sharing it, as
    // does a side too short for a contact pitch each.
    const spread: Array<{ source?: number; target?: number }> = diagram.edges.map(() => ({}))
    const sharedSides = new Map<string, Array<{ index: number; end: 'source' | 'target' }>>()
    diagram.edges.forEach((edge, index) => {
      if (edge.source.id === edge.target.id) return
      for (const end of ['target'] as const) {
        const endpoint = edge[end]
        if (endpoint.boundary === 'group' || !serviceBounds.has(endpoint.id)) continue
        const key = `${endpoint.id}:${endpoint.side}`
        sharedSides.set(key, [...sharedSides.get(key) ?? [], { index, end }])
      }
    })
    for (const members of sharedSides.values()) {
      if (new Set(members.map(member => diagram.edges[member.index]!.source.id)).size < 2) continue
      const { index, end } = members[0]!, endpoint = diagram.edges[index]![end], bounds = serviceBounds.get(endpoint.id)!
      const vertical = endpoint.side === 'L' || endpoint.side === 'R', axis = vertical ? 'y' : 'x'
      const lo = vertical ? bounds.y : bounds.x, length = vertical ? bounds.height : bounds.width
      const min = lo + SPREAD_CONTACT_MARGIN, max = lo + length - SPREAD_CONTACT_MARGIN
      if ((members.length - 1) * SPREAD_CONTACT_PITCH > max - min) continue
      // Each contact sits facing its other end where it can, a pitch from its
      // neighbours: a relation straight across keeps its straight run.
      const far = (member: { index: number; end: 'source' | 'target' }): number => {
        const other = diagram.edges[member.index]![member.end === 'source' ? 'target' : 'source']
        const box = serviceBounds.get(other.id) ?? junctionBounds.get(other.id)
        return box ? box[axis] + (vertical ? box.height : box.width) / 2 : lo + length / 2
      }
      const ordered = members.toSorted((a, b) => far(a) - far(b) || a.index - b.index)
      const at = ordered.map(member => Math.min(max, Math.max(min, far(member))))
      for (let rank = 1; rank < at.length; rank++) at[rank] = Math.max(at[rank]!, at[rank - 1]! + SPREAD_CONTACT_PITCH)
      for (let rank = at.length - 1; rank >= 0; rank--) at[rank] = Math.min(at[rank]!, rank + 1 < at.length ? at[rank + 1]! - SPREAD_CONTACT_PITCH : max)
      ordered.forEach((member, rank) => { spread[member.index]![member.end] = at[rank] })
    }
    const strips = titleStrips(flatGroups, services, junctionBounds)
    const contact = (end: ArchitectureEndpoint): string => `${end.boundary ?? 'item'}:${end.id}:${end.side}`
    const contacts = diagram.edges.map(edge => ({ source: contact(edge.source), target: contact(edge.target) }))
    const terminal = diagram.edges.map(edge => ({
      start: edge.hasArrowStart ? architectureMarkerTerminal('architecture-arrow-start', typography.edgeLineWidth, 'start') : 0,
      end: edge.hasArrowEnd ? architectureMarkerTerminal('architecture-arrow-end', typography.edgeLineWidth, 'end') : 0,
    }))
    // A detour is priced against all *other* routes from the previous
    // pass. The second and third passes also keep each edge apart from
    // earlier edges in this pass, except for a shared contact. The third
    // pass still matters when an earlier detour moved (mermaid#6519).
    const sameLine = (a: ArchitectureCandidate, b: ArchitectureCandidate): boolean => {
      if (a === b) return true
      const left = a.route.points, right = b.route.points
      return left.length === right.length && left.every((p, i) => Object.is(p.x, right[i]!.x) && Object.is(p.y, right[i]!.y))
    }
    const routeEdges = () => {
      const spreadEnds = new Set<ArchitectureEndpoint>()
      spread.forEach((at, i) => { if (at.target !== undefined) spreadEnds.add(diagram.edges[i]!.target) })
      const pass = (previous?: ArchitectureCandidate[], onlyChanged?: number): ArchitectureCandidate[] => {
        const routed: ArchitectureCandidate[] = []
        for (const [index, edge] of diagram.edges.entries()) {
          const prior = previous?.[index]
          // If just this route moved in pass two, its own crossing prices
          // are unchanged. Its separation inputs also have to match.
          if (prior && onlyChanged === index && routed.every((earlier, i) => sameLine(earlier, previous![i]!))) {
            routed.push(prior)
            continue
          }
          const apart: FrameLine[] = []
          if (prior) {
            const own = contacts[index]!
            for (let i = 0; i < index; i++) {
              const other = contacts[i]!
              if ((!spreadEnds.has(edge.source) && (own.source === other.source || own.source === other.target))
                || (!spreadEnds.has(edge.target) && (own.target === other.source || own.target === other.target))) continue
              const points = routed[i]!.route.points
              for (let k = 1; k < points.length; k++) apart.push([points[k - 1]!, points[k]!])
            }
            if (prior.directMiddle && !runsAlongFrame(prior.directMiddle, apart)) {
              routed.push(prior)
              continue
            }
          }
          const drawn = () => {
            const points: Point[][] = []
            if (previous) for (let i = 0; i < previous.length; i++) if (i !== index) points.push(previous[i]!.route.points)
            return points
          }
          routed.push(routeArchitectureEdge(edge, servicesById, serviceBounds, junctionBounds, flatGroups, services, junctionBounds,
            terminal[index]!, typography.edgeBendRadius, drawn, labelPadding, strips, apart, spread[index]))
        }
        return routed
      }
      const first = pass(), second = pass(first)
      // Identical points mean identical crossing prices. By authored order,
      // the third pass then sees identical earlier routes too.
      let changed = -1
      for (let i = 0; i < second.length; i++) {
        if (sameLine(first[i]!, second[i]!)) continue
        if (changed >= 0) return pass(second).map(candidate => candidate.route)
        changed = i
      }
      return (changed === -1 ? second : pass(second, changed)).map(candidate => candidate.route)
    }
    // Routing passes produce candidates; the final pass's routes become the
    // relations' rows.
    let candidates = routeEdges()
    // A side whose spread contacts leave an arrival more than its one turn
    // (no lane for it beside its neighbours, so it detours: mermaid#6194's
    // iscsiHead --> veeam in status-dashboard), or two arrivals on one line
    // (cnode1 and cnode6 in chalkboard), keeps its one shared contact.
    const runsTogether = (a: Point[], b: Point[]): boolean => a.some((p, i) => i > 0 && b.some((q, k) => {
      if (k === 0) return false
      const p0 = a[i - 1]!, q0 = b[k - 1]!
      const vertical = p0.x === p.x && q0.x === q.x && p.x === q.x, horizontal = p0.y === p.y && q0.y === q.y && p.y === q.y
      if (!vertical && !horizontal) return false
      const axis = vertical ? 'y' : 'x'
      return Math.min(Math.max(p0[axis], p[axis]), Math.max(q0[axis], q[axis])) - Math.max(Math.min(p0[axis], p[axis]), Math.min(q0[axis], q[axis])) > ROUTE_EPSILON
    }))
    let respread = false
    for (const members of sharedSides.values()) {
      const moved = members.filter(member => spread[member.index]!.target !== undefined)
      if (!moved.some((member, i) => candidates[member.index]!.points.length > 4 || moved.slice(i + 1).some(other => runsTogether(candidates[member.index]!.points, candidates[other.index]!.points)))) continue
      for (const member of members) delete spread[member.index]!.target
      respread = true
    }
    if (respread) candidates = routeEdges()
    const edges = layout.edges
    candidates.forEach((route, index) => edges.push(new ArchitectureEdgeFace(slab, edgeOwner(layout, index), route)))
    // Two arrivals at spread contacts of one side that each turn once onto
    // their contact cross when the router laid their lanes out of nesting
    // order (mermaid#6194 in accessible-high-contrast). Swapping the two
    // lanes, when that removes their crossing and adds none elsewhere,
    // nests them.
    const lanePair = (a: Point[], b: Point[]): boolean => a.length === 4 && b.length === 4
      && a[1]!.y === a[0]!.y && a[2]!.y === a[3]!.y && a[1]!.x === a[2]!.x && b[1]!.y === b[0]!.y && b[2]!.y === b[3]!.y && b[1]!.x === b[2]!.x
    const swapped = (a: Point[], x: number): Point[] => [a[0]!, { x, y: a[1]!.y }, { x, y: a[2]!.y }, a[3]!]
    for (const members of sharedSides.values()) for (const [i, first] of members.entries()) for (const second of members.slice(i + 1)) {
      const a = edges[first.index]!, b = edges[second.index]!
      if (spread[first.index]!.target === undefined || spread[second.index]!.target === undefined || !lanePair(a.points, b.points)) continue
      const routes = edges.map(edge => ({ points: edge.points })), involved = new Set([first.index, second.index])
      const before = countPolylineCrossings(routes, involved)
      if (before === 0) continue
      const pa = swapped(a.points, b.points[1]!.x), pb = swapped(b.points, a.points[1]!.x)
      routes[first.index] = { points: pa }; routes[second.index] = { points: pb }
      if (countPolylineCrossings(routes, involved) >= before) continue
      // Each swapped lane clears what the router keeps the route clear of.
      const clear = (index: number, points: Point[]): boolean => {
        const edge = diagram.edges[index]!
        return routeClearsObstacles(points, architectureRouteObstacles(edge, servicesById, flatGroups, services, junctionBounds, labelPadding))
          && !runsAlongFrame(points, ancestorFrameLines(edge, servicesById, flatGroups, junctionBounds))
      }
      if (!clear(first.index, pa) || !clear(second.index, pb)) continue
      if (edges.some((edge, index) => !involved.has(index) && (runsTogether(pa, edge.points) || runsTogether(pb, edge.points)))) continue
      a.points = pa; b.points = pb
      if (a.labelPosition) a.labelPosition = edgeMidpoint(pa)
      if (b.labelPosition) b.labelPosition = edgeMidpoint(pb)
    }
    edges.forEach((edge, index) => { edge.labelBlock = edgeText[index] })
    separateEdgeLabels(edges, services, metrics)

    const framed = frameCanvas()
    const { titleBlock, titleText, titleHeight } = framed
    let { width, height } = framed
    // Every edge label's painted box, card, junction, group frame and route
    // lies on the canvas. Packing can leave a route near the canvas edge, a
    // label seated on it then reaches past the left or top edge, and lining
    // relations up can move a unit past it: move the whole drawing in by
    // what it needs.
    const labelBoxes = edges.flatMap(edge => { const at = edge.labelPosition; return at && edge.labelBlock ? [{
      x0: at.x - edge.labelBlock.width / 2 - EDGE_LABEL_PADDING, y0: at.y - edge.labelBlock.height / 2 - EDGE_LABEL_PADDING,
      x1: at.x + edge.labelBlock.width / 2 + EDGE_LABEL_PADDING, y1: at.y + edge.labelBlock.height / 2 + EDGE_LABEL_PADDING,
    }] : [] })
    const drawn = [...services, ...junctions, ...flatGroups.values(), ...edges.flatMap(edge => edge.points.map(point => ({ ...point, width: 0, height: 0 })))]
    const inX = Math.max(0, LABEL_CANVAS_MARGIN - Math.min(Infinity, ...labelBoxes.map(box => box.x0), ...drawn.map(box => box.x)))
    const inY = Math.max(0, LABEL_CANVAS_MARGIN - Math.min(Infinity, ...labelBoxes.map(box => box.y0), ...drawn.map(box => box.y)))
    if (inX > 0 || inY > 0) {
      translateArchitecture(layout, inX, inY)
      for (const box of labelBoxes) { box.x0 += inX; box.x1 += inX; box.y0 += inY; box.y1 += inY }
      width += inX
      height += inY
    }
    for (const box of labelBoxes) {
      width = Math.max(width, box.x1 + LABEL_CANVAS_MARGIN)
      height = Math.max(height, box.y1 + LABEL_CANVAS_MARGIN)
    }
    for (const edge of edges) {
      for (const point of edge.points) {
        width = Math.max(width, point.x + 40)
        height = Math.max(height, point.y + 40)
      }
      const at = edge.labelPosition
      if (at) {
        width = Math.max(width, at.x + 72)
        height = Math.max(height, at.y + 28)
      }
    }

    for (const service of services) {
      const iconX = service.x + typography.servicePaddingX
      service.labelPosition = {
        x: service.iconTextBlock
          ? iconX + service.iconTextBlock.width + (service.iconTextBlock.width ? 10 : 0)
          : service.icon
          ? iconX + (typography.serviceIconSize ?? DEFAULT_ARCHITECTURE_VISUAL.serviceIconSize) + Math.max(10, typography.servicePaddingX * 0.7)
          : iconX,
        y: service.y + service.height / 2,
      }
    }
    // Route proposals are checked again after all side constraints, slot moves
    // and title translations, against the actual final family header geometry.
    // A route may cross the band of a group it enters or leaves edge to edge
    // beside the title, and no other header (graph-group-header.ts).
    const headerFailures = edges.flatMap(edge => {
      const crossed = groupsEdgeEntersOrLeaves(edge, servicesById, flatGroups, junctionBounds)
      return [...flatGroups.values()]
        .filter(group => !routeClearsObstacles(edge.points, architectureHeaderObstacles(group, crossed.has(group.id), labelPadding)))
        .map(group => `edge ${edge.source.id}->${edge.target.id}: crosses group ${group.id} header`)
    })
    headerFailures.push(...membersAboveHeader())
    if (headerFailures.length) throw new LayoutCertificationError([{ strategy: 'architecture-final-headers', violations: headerFailures }])
    setCanvas(layout, width, height)
    if (titleText) layout.title = { text: titleText, block: titleBlock, anchor: slab.appendPoint({ owner: slab.boxes.owner[layout.canvas]!, role: 'text-anchor', x: width / 2, y: TITLE_Y + (titleHeight - ARCHITECTURE_TITLE_FONT_SIZE) / 2 }) }
    return positionedArchitectureView(layout, readRows)
  }
  if (nativeEnabled('architecture') && routed) {
    if (!options.graphLayout && !options.architecture?.visual && !iconTextBlocks.size && diagram.edges.length &&
      (options.layerSpacing ?? ARCHITECTURE_DEFAULT_LAYER_SPACING) === ARCHITECTURE_DEFAULT_LAYER_SPACING &&
      (options.nodeSpacing ?? ARCHITECTURE_DEFAULT_NODE_SPACING) === ARCHITECTURE_DEFAULT_NODE_SPACING &&
      !diagram.edges.some(edge => edge.label || edge.source.id === edge.target.id)) {
      const layout = createArchitectureLayout(diagram)
      const grid = placeArchitectureGrid(diagram, layout, typography, serviceText, groupText,
        options.nodeSpacing ?? ARCHITECTURE_DEFAULT_NODE_SPACING, options.layerSpacing ?? ARCHITECTURE_DEFAULT_LAYER_SPACING,
        options.padding ?? 40, junctionDiameter)
      if (grid) {
        try {
          const result = finish(layout, grid, true)
          if (cleanGridRoutes(result)) {
            observeNative('architecture', 'used')
            return result
          }
        } catch (error) {
          if (!(error instanceof LayoutCertificationError)) throw error
        }
      }
    }
    observeNative('architecture', 'fallback')
  }
  const graph = architectureToMermaidGraph(diagram)
  for (const [id, block] of serviceText) graph.nodes.get(id)!.label = block.text
  for (const [id, iconBlock] of iconTextBlocks) {
    const labelBlock = serviceText.get(id)!
    // Placement reserves the combined footprint; lowering retains two text
    // blocks so literal icon text never acquires label formatting semantics.
    graph.nodes.get(id)!.labelBlock = { ...labelBlock, width: labelBlock.width + iconBlock.width + (iconBlock.width ? 10 : 0), height: Math.max(labelBlock.height, iconBlock.height) }
  }
  // An empty group still owns a visible frame: give placement an unpainted
  // body the width of its header, which no authored id (no colon) can name.
  const emptyGroupBodies = new Map<string, { width: number; height: number }>()
  const prepareGroup = (group: typeof graph.subgraphs[number]): void => {
    group.label = groupText.get(group.id)!.text
    if (requestedHeaderMinimum !== undefined) group.headerMinHeight = requestedHeaderMinimum
    if (group.nodeIds.length === 0 && group.children.length === 0) {
      const id = `empty-group:${group.id}`
      graph.nodes.set(id, { id, label: '', shape: 'rectangle' })
      group.nodeIds.push(id)
      emptyGroupBodies.set(id, { width: Math.max(EMPTY_GROUP_BODY.width, groupText.get(group.id)!.width + (group.titleOffset ?? 0)), height: EMPTY_GROUP_BODY.height })
    }
    group.children.forEach(prepareGroup)
  }
  graph.subgraphs.forEach(prepareGroup)
  graph.edges.forEach((edge, index) => { edge.label = edgeText[index]?.text })
  const placementOptions = {
    // Keep placement clearance separate from the drawn surface. Larger rings
    // reserve their own footprint instead of borrowing State's fixed size.
    nodeSizes: new Map([...diagram.junctions.map(junction => [junction.id, {
      width: junctionDiameter + 2 * JUNCTION_PLACEMENT_PADDING,
      height: junctionDiameter + 2 * JUNCTION_PLACEMENT_PADDING,
    }] as const), ...emptyGroupBodies]),
    padding: options.padding ?? 40,
    nodeSpacing: options.nodeSpacing ?? ARCHITECTURE_DEFAULT_NODE_SPACING,
    layerSpacing: options.layerSpacing ?? ARCHITECTURE_DEFAULT_LAYER_SPACING,
    // The graph's temporary routes do not describe the side-constrained paths
    // below. Their cosmetic score cannot rank Architecture's final artifact.
    compareRoutePreferences: false,
    styleFace: metrics ? {
      node: {
        fontSize: metrics.serviceFontSize,
        fontWeight: metrics.serviceFontWeight,
        letterSpacing: metrics.serviceLetterSpacing,
        textTransform: undefined,
        paddingX: metrics.servicePaddingX,
        paddingY: metrics.servicePaddingY,
        cornerRadius: metrics.serviceCornerRadius,
        lineWidth: metrics.serviceLineWidth,
      },
      edge: {
        fontSize: metrics.edgeFontSize,
        fontWeight: metrics.edgeFontWeight,
        letterSpacing: metrics.edgeLetterSpacing,
        textTransform: undefined,
        lineWidth: metrics.edgeLineWidth,
        bendRadius: metrics.edgeBendRadius,
      },
      group: {
        fontSize: metrics.groupFontSize,
        fontWeight: metrics.groupFontWeight,
        letterSpacing: metrics.groupLetterSpacing,
        fontFamily: metrics.groupFont,
        textTransform: undefined,
        paddingX: metrics.groupPaddingX,
        paddingY: metrics.groupPaddingY,
        cornerRadius: metrics.groupCornerRadius,
        lineWidth: metrics.groupLineWidth,
      },
    } : undefined,
  }
  return runElkGraphBackend(options, () => {
    const layout = createArchitectureLayout(diagram)
    return finish(layout, placeArchitectureGraph(graph, { ...placementOptions, preserveSubgraphChildOrder: true }, layout))
  })
}


/** A grid proposal is accepted only if each connector takes a direct
 * channel, with no obstacle detour, false junction or crossing. */
function cleanGridRoutes(drawing: PositionedArchitectureDiagram): boolean {
  const routes = []
  for (const edge of drawing.edges) {
    const points = edge.points
    const horizontal = (side: string): boolean => side === 'L' || side === 'R'
    const bends = horizontal(edge.source.side) === horizontal(edge.target.side) ? 2 : 1
    if (edge.placement !== 'satisfied' || !edge.obstacleFree || points.length > 2 + bends) return false
    routes.push({ points, ends: [edge.source.id, edge.target.id] as const })
  }
  if (countPolylineCrossings(routes)) return false
  const contacts = measureRouteContacts(routes)
  return !contacts.touches && !contacts.overlaps
}
