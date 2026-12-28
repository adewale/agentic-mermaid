/** The er layout on the slab, and the positioned er diagram read back from
 * it: the public layout shape that the layout JSON projection, the agent
 * surfaces, paint certification and the drawing read. From the ELK solve on,
 * every placed geometry (canvas, entity and frame boxes, routes, caption
 * centres, title anchor) lives in slab rows owned by its identity; routing
 * and finishing (route.ts) read and write those rows. The faces hold only the
 * authored fields and text blocks. The view takes geometry only from the
 * rows. */
import type { PositionedErDiagram, PositionedErEntity, PositionedErGroup, PositionedErRelationship } from '../../../er/types.ts'
import type { PixelTextBlock } from '../../../shared/prepared-text.ts'
import { rectangleFromSize } from '../../../shared/rectangle.ts'
import type { Point } from '../../../types.ts'
import type { GeometrySlab } from '../../core/geometry.ts'
import type { ErModel } from './model.ts'
import { pathPoints } from './place.ts'
import { BasaltInvariantError } from '../../invariant-error.ts'

/** An entity's authored fields and text blocks; its box is a slab row. */
export type ErEntityFace = Omit<PositionedErEntity, 'x' | 'y' | 'width' | 'height'>
/** A frame's authored fields and header; its box is a slab row. */
export type ErGroupFace = Omit<PositionedErGroup, 'x' | 'y' | 'width' | 'height'>
/** A relationship's authored fields; its route and caption centres are slab rows. */
export type ErRelationshipFace = Omit<PositionedErRelationship, 'points' | 'labelPosition' | 'finalLabelPosition'>
/** A relationship's rows: its route path, and the preferred and final
 * caption centre points (-1 when absent). */
export interface ErRouteRows { path: number; preferred: number; final: number }

export interface ErLayout {
  model: ErModel
  slab: GeometrySlab<'raw-pixel'>
  /** Canvas box row (origin 0, 0): its width and height are the canvas size. */
  canvas: number
  /** Entities in placement order, with their box rows. */
  entities: ErEntityFace[]
  entityBoxes: number[]
  /** Frames in layout order, with their box rows. */
  groups: ErGroupFace[]
  groupBoxes: number[]
  /** By diagram relationship index. */
  relationships: ErRelationshipFace[]
  routes: ErRouteRows[]
  /** The title's text and its anchor point row. */
  title?: { text: string; block?: PixelTextBlock; anchor: number }
  /** Entity and frame indices by id. */
  entityIndex: Map<string, number>
  groupIndex: Map<string, number>
}

/** A box row's position and size. */
export interface ErBox { x: number; y: number; width: number; height: number }

/** An empty layout on a fresh canvas row. */
export function createErLayout(model: ErModel, slab: GeometrySlab<'raw-pixel'>): ErLayout {
  const chrome = model.identities.intern({ id: 'er-canvas', role: 'chrome' })
  return {
    model, slab, canvas: slab.appendBox({ owner: chrome, role: 'region', ...rectangleFromSize(0, 0, 0, 0) }),
    entities: [], entityBoxes: [], groups: [], groupBoxes: [], relationships: [], routes: [], entityIndex: new Map(), groupIndex: new Map(),
  }
}

export const boxAt = (layout: ErLayout, at: number): ErBox => {
  const b = layout.slab.boxes
  return { x: b.x[at]!, y: b.y[at]!, width: b.width[at]!, height: b.height[at]! }
}
export function placeBox(layout: ErLayout, at: number, x: number, y: number, width: number, height: number): void {
  const b = layout.slab.boxes
  layout.slab.setBox(at, { owner: b.owner[at]!, role: b.role[at]!, ...rectangleFromSize(x, y, width, height) })
}
export function moveBox(layout: ErLayout, at: number, dx: number, dy: number): void {
  const b = layout.slab.boxes
  placeBox(layout, at, b.x[at]! + dx, b.y[at]! + dy, b.width[at]!, b.height[at]!)
}
/** Canvas size. */
export const canvasOf = (layout: ErLayout): { width: number; height: number } => ({ width: layout.slab.boxes.width[layout.canvas]!, height: layout.slab.boxes.height[layout.canvas]! })
export const setCanvas = (layout: ErLayout, width: number, height: number): void => placeBox(layout, layout.canvas, 0, 0, width, height)

/** A relationship's route points. */
export const routeOf = (layout: ErLayout, index: number): Point[] => pathPoints(layout.slab, layout.routes[index]!.path)
export function setRouteOf(layout: ErLayout, index: number, points: readonly Point[]): void {
  layout.slab.replacePathPoints(layout.routes[index]!.path, layout.model.relationOwners[index]!, points)
}
/** A caption centre, undefined when absent. */
export function anchorOf(layout: ErLayout, index: number, key: 'preferred' | 'final'): Point | undefined {
  const at = layout.routes[index]![key]
  return at < 0 ? undefined : { x: layout.slab.points.x[at]!, y: layout.slab.points.y[at]! }
}
/** Write or remove a caption centre. A removed centre's row is left
 * unreferenced; a later centre takes a new row. */
export function setAnchor(layout: ErLayout, index: number, key: 'preferred' | 'final', point: Point | undefined): void {
  const rows = layout.routes[index]!, owner = layout.model.relationOwners[index]!
  if (!point) rows[key] = -1
  else if (rows[key] >= 0) layout.slab.setPoint(rows[key], { owner, role: 'text-anchor', x: point.x, y: point.y })
  else rows[key] = layout.slab.appendPoint({ owner, role: 'text-anchor', x: point.x, y: point.y })
}

/** Add an entity, or a frame, on a new box row owned by its identity. */
export function addEntity(layout: ErLayout, face: ErEntityFace, box: ErBox): number {
  const owner = layout.model.identities.find(face.id, 'node')
  if (owner === undefined) throw new BasaltInvariantError(`er layout has no admitted node ${face.id}`)
  layout.entityIndex.set(face.id, layout.entities.length)
  layout.entities.push(face)
  layout.entityBoxes.push(layout.slab.appendBox({ owner, role: 'node', ...rectangleFromSize(box.x, box.y, box.width, box.height) }))
  return layout.entities.length - 1
}
export function addGroup(layout: ErLayout, face: ErGroupFace, box: ErBox): number {
  const owner = layout.model.identities.find(face.id, 'group')
  if (owner === undefined) throw new BasaltInvariantError(`er layout has no admitted group ${face.id}`)
  layout.groupIndex.set(face.id, layout.groups.length)
  layout.groups.push(face)
  layout.groupBoxes.push(layout.slab.appendBox({ owner, role: 'group', ...rectangleFromSize(box.x, box.y, box.width, box.height) }))
  return layout.groups.length - 1
}
/** Add the model's relationship `index` on `path`, or on a new path row. */
export function addRelationship(layout: ErLayout, index: number, points: readonly Point[], path?: number, labelBlock?: PixelTextBlock): void {
  const owner = layout.model.relationOwners[index]!, rel = layout.model.diagram.relationships[index]!
  layout.relationships[index] = {
    entity1: rel.entity1, entity2: rel.entity2,
    cardinality1: rel.cardinality1, cardinality2: rel.cardinality2,
    label: rel.label, ...(rel.labelContent ? { labelContent: rel.labelContent } : {}), ...(labelBlock ? { labelBlock } : {}), identifying: rel.identifying,
  }
  if (path === undefined) path = layout.slab.appendPath({ owner, pointStart: layout.slab.points.length, pointCount: 0 })
  layout.routes[index] = { path, preferred: -1, final: -1 }
  setRouteOf(layout, index, points)
}

const pointAt = (slab: GeometrySlab<'raw-pixel'>, at: number) => ({ x: slab.points.x[at]!, y: slab.points.y[at]! })

/** The positioned er diagram whose geometry is the slab's. */
export function positionedErView(layout: ErLayout): PositionedErDiagram {
  const { slab } = layout, canvas = canvasOf(layout), diagram = layout.model.diagram
  const b = slab.boxes
  const place = <T extends object>(face: T, at: number): T & ErBox => ({ ...face, x: b.x[at]!, y: b.y[at]!, width: b.width[at]!, height: b.height[at]! })
  return {
    width: canvas.width, height: canvas.height,
    accessibilityTitle: diagram.accessibilityTitle,
    accessibilityDescription: diagram.accessibilityDescription,
    entities: layout.entities.map((entity, i): PositionedErEntity => place(entity, layout.entityBoxes[i]!)),
    relationships: layout.relationships.map((rel, i): PositionedErRelationship => {
      const row = layout.routes[i]!
      return {
        ...rel,
        points: pathPoints(slab, row.path),
        ...(row.preferred >= 0 ? { labelPosition: pointAt(slab, row.preferred) } : {}),
        ...(row.final >= 0 ? { finalLabelPosition: pointAt(slab, row.final) } : {}),
      }
    }),
    groups: layout.groups.map((group, i): PositionedErGroup => place(group, layout.groupBoxes[i]!)),
    ...(layout.title ? { title: { text: layout.title.text, ...pointAt(slab, layout.title.anchor), ...(layout.title.block ? { block: layout.title.block } : {}) } } : {}),
  }
}
