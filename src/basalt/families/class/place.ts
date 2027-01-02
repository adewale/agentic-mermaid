import type { ClassNamespace } from '../../../class/types.ts'
import { CLASS_PLAIN_TERMINAL_LEAD, classEndpointTextCandidates, classRelationshipTerminalClearance, RELATION_LABEL_HALO_WIDTH } from '../../../class/relationship-paint.ts'
import { ClassLayoutWorkLimitError } from '../../../class/errors.ts'
import { LayoutCertificationError } from '../../../layout/certification-error.ts'
import { directionToElk } from '../../../layout/backend.ts'
import type { LayoutOptions } from 'elkjs'
import { generatedIds } from '../../../shared/generated-identity.ts'
import { resolveLabelContent } from '../../../shared/display-text.ts'
import { VISIBLE_SHAFT } from '../../../shared/edge-label-geometry.ts'
import type { PixelTextBlock } from '../../../shared/prepared-text.ts'
import { rectangleFromEdges, rectangleFromSize, type Rectangle } from '../../../shared/rectangle.ts'
import { diagramTitleBand, positionDiagramTitle, type PositionedDiagramTitle, titleOnlyCanvas } from '../../../styles.ts'
import { LINE_HEIGHT_RATIO } from '../../../text-metrics.ts'
import type { Point } from '../../../types.ts'
import type { GeometrySlab } from '../../core/geometry.ts'
import { createGeometrySlab } from '../../core/slab.ts'
import { placeGraph } from '../../graph/place/direct.ts'
import { measureRenderStage } from '../../../render-stages.ts'
import { compilePlacementTopology, createPlacementTopology } from '../../graph/place/topology.ts'
import { type CardSize, CLASS_METRICS as M, type ClassModel, measureCards, roleText } from './model.ts'
import { noteFramesClear, rankedNoteSeats } from './notes.ts'
import { type ClassWork, classMarkerHeaderInsets, classMarkerMinimums, createClassWork } from './surfaces.ts'

/** A class card, in the order ELK's result lists it (namespace members nested). */
export interface ClassCard {
  /** Index into model.diagram.classes. */
  node: number
  box: number
  headerHeight: number
  attrHeight: number
  methodHeight: number
  /** An interface card's visible lollipop glyph box, once finishing seats it. */
  interfaceBox?: number
}
/** A namespace frame, parent first. */
export interface ClassFrame {
  /** Dotted authored path; the public namespace id. */
  path: string
  parentPath?: string
  namespace: ClassNamespace
  box: number
  headerHeight: number
  /** Wrapped header text when it is not the label on one line. */
  title?: string
  /** The header block the frame paints, fixed once placement converges. */
  labelBlock?: PixelTextBlock
}
/** One relationship, in diagram order. Anchors are slab points or -1. */
export interface ClassRoute {
  path: number
  label: number
  fromCardinality: number
  toCardinality: number
}
export interface ClassNotePlace {
  /** Index into model.diagram.notes. */
  note: number
  box: number
  /** The class contact and note contact of an attached note, or -1. */
  target: number
  anchor: number
}

/** Class geometry on Basalt's slab. Positions are exact raw pixels: the ELK
 * boundary snaps to the layout grid, title bands and note seats need not. */
export interface ClassPlacement {
  model: ClassModel
  slab: GeometrySlab<'raw-pixel'>
  width: number
  height: number
  sizes: CardSize[]
  cards: ClassCard[]
  /** Card index by diagram class index. */
  cardOf: number[]
  frames: ClassFrame[]
  routes: ClassRoute[]
  notes: ClassNotePlace[]
  title?: PositionedDiagramTitle
  /** The marker-ink check's verdict, when a relationship has a marker:
   * 'unverified' when it did not check every pair (or does not read the
   * paint backend's markers), else the cover it found. */
  markerInk?: import('./marker-ink.ts').MarkerInkVerdict
}

/** The sizing loop's inputs that a later pass may change. */
export interface ClassPlacementState {
  sizes: CardSize[]
  titles: ReadonlyMap<string, string>
  headerInsets: ReadonlyMap<string, number>
}

const NS_PREFIX = 'ns:'

interface NamespaceInfo { path: string; parentPath?: string; ns: ClassNamespace; ancestors: string[] }

function flattenNamespaces(namespaces: ClassNamespace[], parent: NamespaceInfo | undefined, hierarchical: boolean): NamespaceInfo[] {
  const out: NamespaceInfo[] = []
  for (const ns of namespaces) {
    const path = parent ? `${parent.path}.${ns.name}` : ns.name
    const info: NamespaceInfo = {
      path,
      parentPath: hierarchical ? parent?.path : undefined,
      ns: !hierarchical && ns.label === undefined ? { ...ns, label: path } : ns,
      ancestors: hierarchical && parent ? [...parent.ancestors, path] : [path],
    }
    if (hierarchical || ns.classIds.length > 0 || ns.label !== undefined || ns.children.length === 0) out.push(info)
    out.push(...flattenNamespaces(ns.children, info, hierarchical))
  }
  return out
}

function namespaceHeaderHeight(model: ClassModel, title: string | undefined): number {
  const style = model.style, lines = title === undefined ? 1 : title.split('\n').length
  return style.groupHeaderFontSize + 16 + (lines - 1) * style.groupHeaderFontSize * LINE_HEIGHT_RATIO
}

/** The stem each relationship end keeps before its first bend, and the
 * layer gap a straight relationship needs between its two cards: each end's
 * painted marker as the look scales it (the bounds the paint certificate
 * pairs markers by) and one visible shaft between them. Each end's terminal
 * clearance already counts a shaft. Official Class #14 in
 * accessible-high-contrast drew two 2.6-wide inheritance heads across the
 * 60px gap, one's fill over the other's stroke. */
function terminalDemands(model: ClassModel): { lead: number; corridor: number } {
  let lead = CLASS_PLAIN_TERMINAL_LEAD, corridor = 0
  for (const rel of model.diagram.relationships) {
    const terminal = classRelationshipTerminalClearance(rel, model.style)
    lead = Math.max(lead, terminal.start, terminal.end)
    if (rel.from !== rel.to) corridor = Math.max(corridor, terminal.start + terminal.end - (terminal.start && terminal.end ? VISIBLE_SHAFT : 0))
  }
  return { lead: lead + model.style.edgeBendRadius, corridor }
}

function hierarchyFan(model: ClassModel): boolean {
  const firstChild = new Map<string, string>()
  for (const rel of model.diagram.relationships) {
    if ((rel.type !== 'inheritance' && rel.type !== 'realization') || (rel.markerAt !== 'from' && rel.markerAt !== 'to')) continue
    const parent = rel.markerAt === 'from' ? rel.from : rel.to, child = rel.markerAt === 'from' ? rel.to : rel.from
    if (parent === child) continue
    const first = firstChild.get(parent)
    if (first !== undefined && first !== child) return true
    firstChild.set(parent, child)
  }
  return false
}

/** Bent class pairs that cannot pass final sharp-contact admission. */
const BENT_PAIR_LIMIT = 400

function assertRouteWork(model: ClassModel): void {
  if (model.style.edgeBendRadius !== 0) return
  const partners = new Map<string, Set<string>>()
  let pairs = 0
  for (const { from, to } of model.diagram.relationships) {
    if (from === to) continue
    const [low, high] = from < to ? [from, to] : [to, from]
    let seen = partners.get(low)
    if (!seen) partners.set(low, seen = new Set())
    if (!partners.has(high)) partners.set(high, new Set())
    if (!seen.has(high)) { seen.add(high); pairs++ }
  }
  if (partners.size >= 3 && pairs - (6 * partners.size - 12) >= BENT_PAIR_LIMIT) throw new ClassLayoutWorkLimitError()
}

export const boxOf = (slab: GeometrySlab<'raw-pixel'>, at: number): Rectangle => {
  const b = slab.boxes
  return { x: b.x[at]!, y: b.y[at]!, width: b.width[at]!, height: b.height[at]!, right: b.right[at]!, bottom: b.bottom[at]! }
}
export const pointOf = (slab: GeometrySlab<'raw-pixel'>, at: number): Point | undefined => at < 0 ? undefined : { x: slab.points.x[at]!, y: slab.points.y[at]! }
export const routePoints = (slab: GeometrySlab<'raw-pixel'>, path: number): Point[] => {
  const start = slab.paths.pointStart[path]!, count = slab.paths.pointCount[path]!, out: Point[] = []
  for (let i = 0; i < count; i++) out.push({ x: slab.points.x[start + i]!, y: slab.points.y[start + i]! })
  return out
}

/** One ELK pass: graph from the model and the loop state, Basalt's direct
 * kernel, then the class geometry read off the placement slab. */
export function placePass(model: ClassModel, state: ClassPlacementState): ClassPlacement {
  const { diagram, options, style } = model
  const { lead, corridor } = terminalDemands(model)
  const nodeSpacing = options.nodeSpacing ?? M.nodeSpacing, layerSpacing = Math.max(options.layerSpacing ?? M.layerSpacing, corridor)
  const namespaces = flattenNamespaces(diagram.namespaces, undefined, options.class?.hierarchicalNamespaces !== false)
  const rootOptions: LayoutOptions = {
    'elk.spacing.edgeNode': String(lead),
    'elk.layered.spacing.edgeNodeBetweenLayers': String(lead),
    'elk.algorithm': 'layered',
    'elk.direction': directionToElk(diagram.direction ?? 'TB'),
    'elk.spacing.nodeNode': String(nodeSpacing),
    'elk.layered.spacing.nodeNodeBetweenLayers': String(layerSpacing),
    'elk.padding': `[top=${M.padding},left=${M.padding},bottom=${M.padding},right=${M.padding}]`,
    'elk.edgeRouting': 'ORTHOGONAL',
    'elk.edgeLabels.placement': 'CENTER',
  }
  if (hierarchyFan(model)) rootOptions['elk.layered.nodePlacement.bk.fixedAlignment'] = 'BALANCED'
  if (namespaces.length) rootOptions['elk.hierarchyHandling'] = 'INCLUDE_CHILDREN'

  const { target, topology } = createPlacementTopology()
  const root = target.createNode({ id: 'root', layoutOptions: rootOptions }, { kind: 'root' }, true)
  const namespaceOf = new Map<string, NamespaceInfo>()
  for (const info of namespaces) for (const id of info.ns.classIds) if (!namespaceOf.has(id)) namespaceOf.set(id, info)
  const generated = generatedIds(diagram.classes.map(cls => cls.id))
  const handleOf = new Map<string, number>(), infoOf = new Map<number, { info: NamespaceInfo; headerHeight: number; labelWidth: number }>()
  for (const info of namespaces) {
    const block = roleText(style, resolveLabelContent(info.ns.label ?? info.ns.name, info.ns.labelContent), 'group')
    const headerHeight = namespaceHeaderHeight(model, state.titles.get(info.path) ?? block.text)
    const id = generated(NS_PREFIX + info.path, ['class', 'elk-namespace', info.path])
    model.identities.intern({ id, role: 'group' })
    const at = target.createNode({
      id,
      layoutOptions: {
        'elk.padding': `[top=${headerHeight + Math.max(style.groupPaddingY, state.headerInsets.get(info.path) ?? 0)},left=${style.groupPaddingX + 8},bottom=${style.groupPaddingY + 8},right=${style.groupPaddingX + 8}]`,
        'elk.spacing.nodeNode': String(nodeSpacing),
        'elk.layered.spacing.nodeNodeBetweenLayers': String(layerSpacing),
        'elk.edgeRouting': 'ORTHOGONAL',
        'elk.spacing.edgeNode': String(lead),
        'elk.layered.spacing.edgeNodeBetweenLayers': String(lead),
        'elk.edgeLabels.placement': 'CENTER',
      },
    }, { kind: 'group', id }, true)
    infoOf.set(at, { info, headerHeight, labelWidth: block.width })
    handleOf.set(info.path, at)
    target.addChild(info.parentPath ? handleOf.get(info.parentPath)! : root, at)
  }
  for (const [index, cls] of diagram.classes.entries()) {
    const size = state.sizes[index]!
    const at = target.createNode({ id: cls.id, width: size.width, height: size.height }, { kind: 'node', id: cls.id })
    const host = namespaceOf.get(cls.id)
    target.addChild(host ? handleOf.get(host.path)! : root, at)
  }
  // ELK ignores an empty compound's padding; give it the measured frame.
  for (const [at, { headerHeight, labelWidth }] of infoOf) {
    if (target.children(at)!.length) continue
    const input = target.node(at)
    input.width = labelWidth + 2 * Math.max(style.groupLabelPaddingX, style.groupPaddingX + 8)
    input.height = headerHeight + 2 * style.groupPaddingY + 8
  }
  for (const [index, rel] of diagram.relationships.entries()) {
    const edge: Parameters<typeof target.createEdge>[0] = { id: `e${index}`, sources: [rel.from], targets: [rel.to] }
    if (rel.label) {
      const metrics = model.relationText[index]!.label!
      if (metrics.lineBlocks.some(line => line.runs.some(run => run.text.trim().length > 0))) edge.labels = [{ text: metrics.text, width: metrics.width + 8, height: metrics.height + RELATION_LABEL_HALO_WIDTH }]
    }
    const fromChain = namespaceOf.get(rel.from)?.ancestors ?? [], toChain = namespaceOf.get(rel.to)?.ancestors ?? []
    let lca: string | undefined
    for (let k = 0; k < Math.min(fromChain.length, toChain.length); k++) {
      if (fromChain[k] === toChain[k]) lca = fromChain[k]
      else break
    }
    target.addEdge(lca ? handleOf.get(lca)! : root, target.createEdge(edge, index))
  }

  const slab = createGeometrySlab('raw-pixel', model.identities)
  const placement: ClassPlacement = { model, slab, width: 0, height: 0, sizes: state.sizes, cards: [], cardOf: [], frames: [], routes: [], notes: [] }
  const classIndex = new Map(diagram.classes.map((cls, index) => [cls.id, index]))
  const labelAnchors: (Point | undefined)[] = []
  const routes: Point[][] = []
  if (target.children(root)!.length || target.edges(root)!.length) {
    const dense = compilePlacementTopology(topology, root)
    const canvas = model.identities.intern({ id: 'class-canvas', role: 'chrome' })
    // The ELK solve is the 'elk' render stage, as on every graph family's path.
    const placed = measureRenderStage('elk', () => placeGraph(dense, { identities: model.identities, root: canvas, edges: model.relationOwners }))
    const grid = placed.geometry.boxes
    placement.width = grid.width[placed.nodes[root]!.box]! / 128
    placement.height = grid.height[placed.nodes[root]!.box]! / 128
    const walk = (handle: number): void => {
      for (const at of placed.nodes[handle]!.edges ?? []) {
        const edge = placed.edges[at]!, points: Point[] = []
        if (edge.path !== undefined) {
          const start = placed.geometry.paths.pointStart[edge.path]!, count = placed.geometry.paths.pointCount[edge.path]!
          for (let i = 0; i < count; i++) points.push({ x: placed.geometry.points.x[start + i]! / 128, y: placed.geometry.points.y[start + i]! / 128 })
        }
        // Grid-snapped points carry no ELK roundoff to align.
        routes[dense.edges[at]!.sourceIndex] = points
        const label = edge.labels[0]
        if (label !== undefined) {
          const box = placed.labels[label]!.box
          labelAnchors[dense.edges[at]!.sourceIndex] = { x: grid.x[box]! / 128 + grid.width[box]! / 256, y: grid.y[box]! / 128 + grid.height[box]! / 256 }
        }
      }
      for (const child of placed.nodes[handle]!.children ?? []) {
        const node = placed.nodes[child]!, box = node.box
        const x = grid.x[box]! / 128, y = grid.y[box]! / 128, width = grid.width[box]! / 128, height = grid.height[box]! / 128
        const frame = infoOf.get(child)
        if (frame) {
          placement.frames.push({
            path: frame.info.path,
            ...(frame.info.parentPath !== undefined ? { parentPath: frame.info.parentPath } : {}),
            namespace: frame.info.ns,
            box: slab.appendBox({ owner: node.owner, role: 'group', ...rectangleFromSize(x, y, width, height) }),
            headerHeight: frame.headerHeight,
            ...(state.titles.has(frame.info.path) ? { title: state.titles.get(frame.info.path)! } : {}),
          })
          walk(child)
          continue
        }
        const index = classIndex.get(node.id)!, size = state.sizes[index]!
        placement.cardOf[index] = placement.cards.length
        placement.cards.push({
          node: index,
          box: slab.appendBox({ owner: model.classOwners[index]!, role: 'node', ...rectangleFromSize(x, y, width, height) }),
          headerHeight: size.headerHeight,
          attrHeight: size.attrHeight,
          methodHeight: size.methodHeight + Math.max(0, height - size.height),
        })
      }
    }
    walk(root)
  }
  for (const [index] of diagram.relationships.entries()) {
    const owner = model.relationOwners[index]!, points = routes[index] ?? [], pointStart = slab.points.length
    for (const point of points) slab.appendPoint({ owner, role: 'route', x: point.x, y: point.y })
    const path = slab.appendPath({ owner, pointStart, pointCount: points.length })
    const anchor = labelAnchors[index]
    placement.routes.push({ path, label: anchor ? slab.appendPoint({ owner, role: 'text-anchor', ...anchor }) : -1, fromCardinality: -1, toCardinality: -1 })
  }
  seatCardinalities(placement)
  seatNotes(placement)
  return placement
}

/** Allocate endpoint text clear of cards, captions and each other. */
export function seatCardinalities(placement: ClassPlacement, extraObstacles: readonly Rectangle[] = [], preserveExisting = false): void {
  const { model, slab } = placement, relationships = model.diagram.relationships
  if (!relationships.some(rel => rel.fromCardinality || rel.toCardinality)) return
  const strictIntersects = (a: Rectangle, b: Rectangle): boolean => Math.min(a.right, b.right) > Math.max(a.x, b.x) && Math.min(a.bottom, b.bottom) > Math.max(a.y, b.y)
  const intersects = (a: Rectangle, b: Rectangle): boolean => Math.min(a.right, b.right) - Math.max(a.x, b.x) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y) > 0.5
  const obstacles: Rectangle[] = placement.cards.map(card => {
    const b = boxOf(slab, card.box)
    return rectangleFromEdges(b.x - 1, b.y - 1, b.x + b.width + 1, b.y + b.height + 1)
  })
  for (const [index, rel] of relationships.entries()) {
    const position = pointOf(slab, placement.routes[index]!.label)
    if (!rel.label || !position) continue
    const metrics = model.relationText[index]!.label!
    obstacles.push(rectangleFromEdges(position.x - metrics.width / 2 - 2, position.y - 8 - metrics.height / 2 - 2, position.x + metrics.width / 2 + 2, position.y - 8 + metrics.height / 2 + 2))
  }
  const { width, height } = placement
  const allocate = (metrics: PixelTextBlock, endpoint: Point, toward: Point, preferred?: Point): Point => {
    const halfW = metrics.width / 2 + 2, halfH = metrics.height / 2 + 2
    const accepted = (box: Rectangle): boolean => box.x >= 0 && box.y >= 0 && box.right <= width && box.bottom <= height && obstacles.every(obstacle => !intersects(box, obstacle)) && extraObstacles.every(obstacle => !strictIntersects(box, obstacle))
    if (preserveExisting && preferred) {
      const box = rectangleFromEdges(preferred.x - halfW, preferred.y - halfH, preferred.x + halfW, preferred.y + halfH)
      if (accepted(box)) { obstacles.push(box); return preferred }
    }
    const candidates: Array<{ point: Point; box: Rectangle }> = []
    for (const point of classEndpointTextCandidates(endpoint, toward)) {
      const box = rectangleFromEdges(point.x - halfW, point.y - halfH, point.x + halfW, point.y + halfH)
      candidates.push({ point, box })
      if (accepted(box)) { obstacles.push(box); return point }
    }
    if (preserveExisting) throw new LayoutCertificationError([{ strategy: 'class-owned-cardinality', violations: ['No collision-free endpoint text seat in the existing bounded candidates'] }])
    const fallback = candidates.map(candidate => ({ ...candidate, collisions: obstacles.filter(obstacle => intersects(candidate.box, obstacle)).length })).sort((a, b) => a.collisions - b.collisions || a.point.y - b.point.y || a.point.x - b.point.x)[0] ?? { point: endpoint, box: rectangleFromEdges(endpoint.x, endpoint.y, endpoint.x, endpoint.y) }
    obstacles.push(fallback.box)
    return fallback.point
  }
  const seat = (route: ClassRoute, side: 'fromCardinality' | 'toCardinality', owner: number, point: Point): void => {
    if (route[side] >= 0) slab.setPoint(route[side], { owner, role: 'text-anchor', ...point })
    else route[side] = slab.appendPoint({ owner, role: 'text-anchor', ...point })
  }
  for (const [index, rel] of relationships.entries()) {
    const route = placement.routes[index]!, points = routePoints(slab, route.path), owner = model.relationOwners[index]!
    if (points.length < 2) continue
    if (rel.fromCardinality) seat(route, 'fromCardinality', owner, allocate(model.relationText[index]!.from!, points[0]!, points[1]!, pointOf(slab, route.fromCardinality)))
    if (rel.toCardinality) {
      const last = points.length - 1
      seat(route, 'toCardinality', owner, allocate(model.relationText[index]!.to!, points[last]!, points[last - 1]!, pointOf(slab, route.toCardinality)))
    }
  }
}

/** First note seating: the nearest seat clear of cards and earlier notes. */
function seatNotes(placement: ClassPlacement): void {
  const { model, slab } = placement, notes = model.diagram.notes
  if (!notes.length) return
  const frames = placement.frames.map(frame => ({ ...boxOf(slab, frame.box) }))
  const occupied: Rectangle[] = placement.cards.map(card => boxOf(slab, card.box))
  const overlaps = (a: Rectangle, b: Rectangle, gap = 8): boolean => a.x < b.right + gap && a.right + gap > b.x && a.y < b.bottom + gap && a.bottom + gap > b.y
  let width = placement.width, height = placement.height
  let freestandingY = Math.max(height + 16, M.padding)
  for (const [index, note] of notes.entries()) {
    const metrics = model.noteText[index]!
    const noteWidth = Math.max(90, metrics.width + 24), noteHeight = Math.max(40, metrics.height + 18)
    const cardIndex = note.for ? placement.cards.findIndex(card => model.diagram.classes[card.node]!.id === note.for) : -1
    const owner = model.identities.intern({ id: `note:${index}`, role: 'note' })
    let x: number, y: number, target = -1, anchor = -1
    if (cardIndex >= 0) {
      const card = placement.cards[cardIndex]!, node = { ...boxOf(slab, card.box), ...(model.diagram.classes[card.node]!.isInterface ? { isInterface: true } : {}) }
      const seats = rankedNoteSeats(node, { width: noteWidth, height: noteHeight }, Math.max(4, notes.length + 1), model.style.cornerRadius ?? 0, width, M.padding, M.padding, frames)
      const clear = (seat: { x: number; y: number }): boolean => {
        const box = { x: seat.x, y: seat.y, width: noteWidth, height: noteHeight }
        return !occupied.some(other => overlaps(rectangleFromSize(box.x, box.y, box.width, box.height), other)) && noteFramesClear(box, frames, node)
      }
      const seat = seats.find(clear) ?? seats.at(-1)!
      x = seat.x; y = seat.y
      target = slab.appendPoint({ owner, role: 'port', x: seat.targetX, y: seat.targetY })
      anchor = slab.appendPoint({ owner, role: 'text-anchor', x: seat.noteX, y: seat.noteY })
    } else {
      x = M.padding; y = freestandingY
      freestandingY += noteHeight + 12
    }
    const box = slab.appendBox({ owner, role: 'region', ...rectangleFromSize(x, y, noteWidth, noteHeight) })
    occupied.push(rectangleFromSize(x, y, noteWidth, noteHeight))
    width = Math.max(width, x + noteWidth + M.padding)
    height = Math.max(height, y + noteHeight + M.padding)
    placement.notes.push({ note: index, box, target, anchor })
  }
  placement.width = width
  placement.height = height
}

/** The header text a namespace draws, wrapped to the frame's inner width. */
export function frameTitleBlock(placement: ClassPlacement, frame: ClassFrame): PixelTextBlock {
  const { model, slab } = placement, style = model.style, ns = frame.namespace
  const label = ns.label ?? ns.name
  const room = slab.boxes.width[frame.box]! - 2 * style.groupLabelPaddingX
  const parts = ns.labelContent ? [] : label.split(/(?<=\.)(?=.)/)
  if (parts.length > 1) {
    const members = new Set<string>()
    const collect = (path: string): void => {
      for (const each of placement.frames) {
        if (each.path === path) each.namespace.classIds.forEach(id => members.add(id))
        if (each.parentPath === path) collect(each.path)
      }
    }
    collect(frame.path)
    if (model.diagram.relationships.some(rel => members.has(rel.from) !== members.has(rel.to))) {
      const widest = Math.max(...parts.map(part => roleText(style, part, 'group').width))
      return roleText(style, parts.join('\u200b'), 'group', Math.min(room, Math.ceil(widest)))
    }
  }
  return roleText(style, resolveLabelContent(label, ns.labelContent), 'group', room)
}

function wrappedTitles(placement: ClassPlacement): Map<string, string> {
  const titles = new Map<string, string>()
  for (const frame of placement.frames) {
    const ns = frame.namespace
    const block = frameTitleBlock(placement, frame)
    const unwrapped = roleText(placement.model.style, resolveLabelContent(ns.label ?? ns.name, ns.labelContent), 'group')
    if (block.text !== unwrapped.text) titles.set(frame.path, block.text)
  }
  return titles
}

/** Whether marker admission applies: a canonical paint backend and markers. */
export function classMarkersAdmitted(model: ClassModel): boolean {
  const id = model.paintBackendId, diagram = model.diagram
  const canonical = id === undefined || id === 'backend:default' || ((id === 'backend:rough' || id === 'backend:hybrid') && diagram.notes.length === 0)
  return canonical && diagram.relationships.some(rel => rel.markerAt !== 'none')
}

/** Whether the paint backend is a built-in sketch one, which draws the
 * canonical markers (its notes are what keep them from admission). */
export function classSketchMarkers(model: ClassModel): boolean {
  return model.paintBackendId === 'backend:rough' || model.paintBackendId === 'backend:hybrid'
}

export interface ClassPlacementRun {
  placement: ClassPlacement
  state: ClassPlacementState
  /** The pass that produced `placement`, 0 to 2. */
  pass: number
  /** Whether the loop state converged (false after the third pass). */
  converged: boolean
  work: ClassWork
}

const sameMap = <V>(a: ReadonlyMap<string, V>, b: ReadonlyMap<string, V>): boolean => a.size === b.size && [...a].every(([key, value]) => b.get(key) === value)

/** The bounded sizing loop: relayout while wrapped namespace titles, marker
 * header insets or marker face reservations change, at most three passes. */
export function placeClass(model: ClassModel, work: ClassWork = createClassWork(), from?: { state: ClassPlacementState; pass: number }): ClassPlacementRun {
  const markers = classMarkersAdmitted(model)
  let state: ClassPlacementState = from?.state ?? { sizes: measureCards(model), titles: new Map(), headerInsets: new Map() }
  let placement: ClassPlacement | undefined
  let pass = from?.pass ?? 0
  assertRouteWork(model)
  for (; pass < 3; pass++) {
    placement = placePass(model, state)
    const titles = wrappedTitles(placement)
    const headerInsets = placement.frames.length ? classMarkerHeaderInsets(placement, state.headerInsets, work) : state.headerInsets
    const minimums = markers ? classMarkerMinimums(placement, work) : new Map<number, { width: number; height: number }>()
    let sizes = state.sizes
    for (const [index, minimum] of minimums) {
      const size = state.sizes[index]!
      const width = Math.max(size.width, minimum.width), height = Math.max(size.height, minimum.height)
      if (width === size.width && height === size.height) continue
      if (sizes === state.sizes) sizes = state.sizes.slice()
      sizes[index] = { ...size, width, height, methodHeight: size.methodHeight + height - size.height }
    }
    if (sizes === state.sizes && sameMap(titles, state.titles) && sameMap(headerInsets, state.headerInsets)) {
      if (pass === 2) break
      return { placement, state, pass, converged: true, work }
    }
    if (pass === 2) break
    state = { sizes, titles, headerInsets }
  }
  return { placement: placement!, state, pass: Math.min(pass, 2), converged: false, work }
}

/** The diagram title takes a band above everything the layout placed. */
export function placeClassTitle(placement: ClassPlacement): void {
  const { model, slab } = placement, style = model.style
  const band = diagramTitleBand(model.diagram.title, style)
  if (!band) return
  if (placement.width === 0 && placement.height === 0) {
    const canvas = titleOnlyCanvas(band, M.padding)
    placement.width = canvas.width; placement.height = canvas.height; placement.title = canvas.title
    return
  }
  const dy = band.height
  const b = slab.boxes
  for (let at = 0; at < b.length; at++) slab.setBox(at, { owner: b.owner[at]!, role: b.role[at]!, ...rectangleFromSize(b.x[at]!, b.y[at]! + dy, b.width[at]!, b.height[at]!) })
  const p = slab.points
  for (let at = 0; at < p.length; at++) if (p.active[at]) slab.setPoint(at, { owner: p.owner[at]!, role: p.role[at]!, x: p.x[at]!, y: p.y[at]! + dy })
  placement.width = Math.max(placement.width, band.width + 2 * M.padding)
  placement.height += dy
  placement.title = positionDiagramTitle(band, placement.width, M.padding)
}

/** Placement for an empty diagram: nothing to lay out but a title. */
export function emptyClassPlacement(model: ClassModel): ClassPlacement {
  const placement: ClassPlacement = { model, slab: createGeometrySlab('raw-pixel', model.identities), width: 0, height: 0, sizes: [], cards: [], cardOf: [], frames: [], routes: [], notes: [] }
  placeClassTitle(placement)
  return placement
}
