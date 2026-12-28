/** The architecture layout on the slab, and the positioned architecture
 * diagram read back from it: the public layout shape that the layout JSON
 * projection, the agent surfaces and the drawing read. From the ELK solve on,
 * every placed geometry (canvas, service, junction and frame boxes, routes,
 * caption and label anchors, title anchor) lives in slab rows owned by its
 * identity. The faces hold the authored fields and text blocks; their
 * geometry properties read and write their rows, so the arrangement and
 * routing stages (arrange.ts, route.ts) move the rows themselves. The view
 * takes geometry only from the rows. */
import type { ArchitectureDiagram, ArchitectureEndpoint, PositionedArchitectureDiagram, PositionedArchitectureEdge, PositionedArchitectureGroup } from '../../../architecture/types.ts'
import type { PixelTextBlock } from '../../../shared/prepared-text.ts'
import { rectangleFromSize } from '../../../shared/rectangle.ts'
import type { Point } from '../../../types.ts'
import { observeNative } from '../../native-options.ts'
import { createIdentityTable } from '../../core/ids.ts'
import { createGeometrySlab } from '../../core/slab.ts'
import type { GeometrySlab } from '../../core/geometry.ts'

type Slab = GeometrySlab<'raw-pixel'>

/** A unit whose box is a slab row: `x`, `y`, `width` and `height` read the
 * row and a write sets it. */
export class ArchitectureBoxFace {
  readonly #slab: Slab
  readonly #row: number
  constructor(slab: Slab, row: number) { this.#slab = slab; this.#row = row }
  get row(): number { return this.#row }
  get x(): number { return this.#slab.boxes.x[this.#row]! }
  set x(value: number) { const b = this.#slab.boxes, at = this.#row; this.setBox(value, b.y[at]!, b.width[at]!, b.height[at]!) }
  get y(): number { return this.#slab.boxes.y[this.#row]! }
  set y(value: number) { const b = this.#slab.boxes, at = this.#row; this.setBox(b.x[at]!, value, b.width[at]!, b.height[at]!) }
  get width(): number { return this.#slab.boxes.width[this.#row]! }
  set width(value: number) { const b = this.#slab.boxes, at = this.#row; this.setBox(b.x[at]!, b.y[at]!, value, b.height[at]!) }
  get height(): number { return this.#slab.boxes.height[this.#row]! }
  set height(value: number) { const b = this.#slab.boxes, at = this.#row; this.setBox(b.x[at]!, b.y[at]!, b.width[at]!, value) }
  /** Set the whole box at once. */
  setBox(x: number, y: number, width: number, height: number): void {
    const b = this.#slab.boxes, at = this.#row
    this.#slab.setBox(at, { owner: b.owner[at]!, role: b.role[at]!, ...rectangleFromSize(x, y, width, height) })
  }
}

/** A service's authored fields and text blocks; its box and label anchor
 * are slab rows. */
export class ArchitectureServiceFace extends ArchitectureBoxFace {
  readonly #slab: Slab
  readonly #owner: number
  #anchor = -1
  readonly id: string
  readonly label: string
  readonly icon: string | undefined
  readonly parentId: string | undefined
  iconText?: string
  iconTextBlock?: PixelTextBlock
  iconFallbackBlock?: PixelTextBlock
  labelBlock?: PixelTextBlock
  constructor(slab: Slab, row: number, id: string, label: string, icon: string | undefined, parentId: string | undefined) {
    super(slab, row)
    this.id = id; this.label = label; this.icon = icon; this.parentId = parentId
    this.#slab = slab; this.#owner = slab.boxes.owner[row]!
  }
  get labelPosition(): Point | undefined { return this.#anchor < 0 ? undefined : { x: this.#slab.points.x[this.#anchor]!, y: this.#slab.points.y[this.#anchor]! } }
  set labelPosition(value: Point | undefined) { this.#anchor = writeAnchor(this.#slab, this.#owner, this.#anchor, value) }
}

/** A junction's authored fields; its box is a slab row. */
export class ArchitectureJunctionFace extends ArchitectureBoxFace {
  readonly id: string
  readonly parentId: string | undefined
  constructor(slab: Slab, row: number, id: string, parentId: string | undefined) {
    super(slab, row)
    this.id = id; this.parentId = parentId
  }
}

/** A group's authored fields, header and nested frames; its frame is a slab row. */
export class ArchitectureGroupFace extends ArchitectureBoxFace {
  readonly id: string
  readonly label: string
  readonly icon: string | undefined
  readonly parentId: string | undefined
  readonly headerHeight: number | undefined
  readonly children: ArchitectureGroupFace[]
  labelBlock?: PixelTextBlock
  iconFallbackBlock?: PixelTextBlock
  constructor(slab: Slab, row: number, id: string, label: string, icon: string | undefined, parentId: string | undefined,
    headerHeight: number | undefined, children: ArchitectureGroupFace[]) {
    super(slab, row)
    this.id = id; this.label = label; this.icon = icon; this.parentId = parentId
    this.headerHeight = headerHeight; this.children = children
  }
}

/** A relation's authored fields and routing facts; its route and caption
 * centre are slab rows. A route read is a fresh list: write it back whole. */
export class ArchitectureEdgeFace {
  readonly #slab: Slab
  readonly #owner: number
  readonly #path: number
  #anchor = -1
  labelBlock?: PixelTextBlock
  readonly source: ArchitectureEndpoint
  readonly target: ArchitectureEndpoint
  readonly label: string | undefined
  readonly hasArrowStart: boolean
  readonly hasArrowEnd: boolean
  placement: PositionedArchitectureEdge['placement']
  sourceFacesTarget: boolean
  targetFacesSource: boolean
  obstacleFree: boolean
  constructor(slab: Slab, owner: number, routed: ArchitectureRoute) {
    this.#slab = slab; this.#owner = owner
    this.source = routed.source; this.target = routed.target; this.label = routed.label
    this.hasArrowStart = routed.hasArrowStart; this.hasArrowEnd = routed.hasArrowEnd
    this.placement = routed.placement; this.sourceFacesTarget = routed.sourceFacesTarget; this.targetFacesSource = routed.targetFacesSource; this.obstacleFree = routed.obstacleFree
    const pointStart = slab.points.length
    for (const point of routed.points) slab.appendPoint({ owner, role: 'route', x: point.x, y: point.y })
    this.#path = slab.appendPath({ owner, pointStart, pointCount: routed.points.length })
    this.labelPosition = routed.labelPosition
  }
  get points(): Point[] {
    const s = this.#slab, start = s.paths.pointStart[this.#path]!, count = s.paths.pointCount[this.#path]!, points: Point[] = []
    for (let i = 0; i < count; i++) points.push({ x: s.points.x[start + i]!, y: s.points.y[start + i]! })
    return points
  }
  set points(value: readonly Point[]) { this.#slab.replacePathPoints(this.#path, this.#owner, value) }
  get labelPosition(): Point | undefined { return this.#anchor < 0 ? undefined : { x: this.#slab.points.x[this.#anchor]!, y: this.#slab.points.y[this.#anchor]! } }
  set labelPosition(value: Point | undefined) { this.#anchor = writeAnchor(this.#slab, this.#owner, this.#anchor, value) }
}

/** One relation as the router returns it: a candidate until the final pass
 * writes it to the relation's rows. */
export type ArchitectureRoute = Omit<PositionedArchitectureEdge, 'labelBlock'>

/** Write an anchor point row (appended on first use); removal leaves the
 * row unreferenced and returns -1. */
function writeAnchor(slab: Slab, owner: number, at: number, value: Point | undefined): number {
  if (!value) return -1
  const input = { owner, role: 'text-anchor' as const, x: value.x, y: value.y }
  if (at < 0) return slab.appendPoint(input)
  slab.setPoint(at, input)
  return at
}

export interface ArchitectureLayout {
  diagram: ArchitectureDiagram
  slab: Slab
  /** Canvas box row (origin 0, 0): its width and height are the canvas size. */
  canvas: number
  services: ArchitectureServiceFace[]
  junctions: ArchitectureJunctionFace[]
  /** Root frames, and every frame by id. */
  groups: ArchitectureGroupFace[]
  flatGroups: Map<string, ArchitectureGroupFace>
  /** By diagram relation index, once routed. */
  edges: ArchitectureEdgeFace[]
  /** The title's text and its anchor point row. */
  title?: { text: string; block?: PixelTextBlock; anchor: number }
  /** A unit's owner (interned if placement made a unit the diagram does not name). */
  owner(id: string, role: 'node' | 'group'): number
}

/** An empty layout with its identities and canvas row. */
export function createArchitectureLayout(diagram: ArchitectureDiagram): ArchitectureLayout {
  const identities = createIdentityTable('')
  const groupParent = new Map(diagram.groups.map(item => [item.id, item.parentId]))
  const groupOwners = new Map<string, number>()
  const group = (id: string): number => {
    const prior = groupOwners.get(id)
    if (prior !== undefined) return prior
    const parentId = groupParent.get(id)
    const owner = identities.intern({ id, role: 'group', parent: parentId === undefined ? undefined : group(parentId) })
    groupOwners.set(id, owner)
    return owner
  }
  for (const item of diagram.groups) group(item.id)
  for (const item of [...diagram.services, ...diagram.junctions]) identities.intern({ id: item.id, role: 'node', parent: item.parentId === undefined ? undefined : group(item.parentId) })
  const slab = createGeometrySlab('raw-pixel', identities)
  const chrome = identities.intern({ id: 'architecture-canvas', role: 'chrome' })
  return {
    diagram, slab, canvas: slab.appendBox({ owner: chrome, role: 'region', ...rectangleFromSize(0, 0, 0, 0) }),
    services: [], junctions: [], groups: [], flatGroups: new Map(), edges: [],
    owner: (id, role) => identities.intern({ id, role }),
  }
}

/** The owner of relation `index`, interned on first use. */
export function edgeOwner(layout: ArchitectureLayout, index: number): number {
  const edge = layout.diagram.edges[index]!, identities = layout.slab.identities
  return identities.intern({ id: `relation:${index}`, role: 'edge', from: identities.find(edge.source.id, 'node'), to: identities.find(edge.target.id, 'node') })
}

export function setCanvas(layout: ArchitectureLayout, width: number, height: number): void {
  const b = layout.slab.boxes, at = layout.canvas
  layout.slab.setBox(at, { owner: b.owner[at]!, role: b.role[at]!, ...rectangleFromSize(0, 0, width, height) })
}

/** Move every placed unit, route and label anchor; an axis left undefined
 * is not written. */
export function translateArchitecture(layout: ArchitectureLayout, dx: number | undefined, dy: number | undefined): void {
  for (const unit of [...layout.flatGroups.values(), ...layout.services, ...layout.junctions]) {
    if (dx !== undefined) unit.x += dx
    if (dy !== undefined) unit.y += dy
  }
  for (const edge of layout.edges) {
    edge.points = edge.points.map(point => ({ x: dx === undefined ? point.x : point.x + dx, y: dy === undefined ? point.y : point.y + dy }))
    const label = edge.labelPosition
    if (label) edge.labelPosition = { x: dx === undefined ? label.x : label.x + dx, y: dy === undefined ? label.y : label.y + dy }
  }
}

/** The positioned architecture diagram, read from the rows. */
export function positionedArchitectureView(layout: ArchitectureLayout, readRows = false): PositionedArchitectureDiagram {
  const b = layout.slab.boxes, title = layout.title
  if (readRows) observeNative('rows', 'used')
  const group = (face: ArchitectureGroupFace): PositionedArchitectureGroup => ({
    id: face.id, label: face.label, icon: face.icon, parentId: face.parentId,
    x: face.x, y: face.y, width: face.width, height: face.height, headerHeight: face.headerHeight,
    children: face.children.map(group), labelBlock: face.labelBlock, iconFallbackBlock: face.iconFallbackBlock,
  })
  return {
    width: b.width[layout.canvas]!,
    height: b.height[layout.canvas]!,
    ...(title ? { title: { text: title.text, x: layout.slab.points.x[title.anchor]!, y: layout.slab.points.y[title.anchor]!, block: title.block } } : {}),
    groups: readRows ? layout.groups : layout.groups.map(group),
    services: readRows ? layout.services : layout.services.map(face => ({
      x: face.x, y: face.y, width: face.width, height: face.height, id: face.id, label: face.label, labelBlock: face.labelBlock,
      ...(face.iconText !== undefined ? { iconText: face.iconText, iconTextBlock: face.iconTextBlock } : {}),
      iconFallbackBlock: face.iconFallbackBlock, icon: face.icon, parentId: face.parentId, labelPosition: face.labelPosition,
    })),
    junctions: readRows ? layout.junctions : layout.junctions.map(face => ({ x: face.x, y: face.y, width: face.width, height: face.height, id: face.id, parentId: face.parentId })),
    edges: readRows ? layout.edges : layout.edges.map(face => ({
      source: face.source, target: face.target, label: face.label, hasArrowStart: face.hasArrowStart, hasArrowEnd: face.hasArrowEnd,
      points: face.points, labelPosition: face.labelPosition, placement: face.placement, sourceFacesTarget: face.sourceFacesTarget,
      targetFacesSource: face.targetFacesSource, obstacleFree: face.obstacleFree, labelBlock: face.labelBlock,
    })),
    accessibilityTitle: layout.diagram.accessibilityTitle,
    accessibilityDescription: layout.diagram.accessibilityDescription,
  }
}
