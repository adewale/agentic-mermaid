/** The finished er layout on the slab, and the positioned er diagram read
 * back from it: the public layout shape that the layout JSON projection, the
 * agent surfaces, paint certification and the drawing read. Finishing writes
 * every placed geometry (canvas, entity and frame boxes, routes, caption
 * centres, title anchor) to slab rows owned by its identity; the view takes
 * geometry only from those rows and the authored fields and text blocks from
 * the finished shape. */
import type { PositionedErDiagram, PositionedErEntity, PositionedErGroup, PositionedErRelationship } from '../../../er/types.ts'
import { rectangleFromSize } from '../../../shared/rectangle.ts'
import type { GeometrySlab } from '../../core/geometry.ts'
import type { ErModel } from './model.ts'
import { boxOf, type ErKernelPlacement, pathPoints } from './place.ts'

export interface ErLayout {
  model: ErModel
  slab: GeometrySlab<'raw-pixel'>
  /** Authored fields and text blocks; its geometry is not read. */
  shape: PositionedErDiagram
  /** Canvas box row (origin 0, 0). */
  canvas: number
  /** Box rows by shape.entities index. */
  entities: number[]
  /** Box rows by shape.groups index. */
  groups: number[]
  /** Per shape.relationships index: route path row, and the preferred and
   * final caption centre point rows (-1 when absent). */
  relationships: Array<{ path: number; preferred: number; final: number }>
  /** Title anchor point row, -1 without a title. */
  title: number
}

/** Write the finished shape's geometry to the slab, owned by its identities:
 * the ELK solve's entity boxes and routes are rewritten in place, and every
 * other geometry gets its own row. */
export function commitErLayout(model: ErModel, slab: GeometrySlab<'raw-pixel'>, shape: PositionedErDiagram, solve?: ErKernelPlacement): ErLayout {
  const solved = new Map(solve?.entities.map(({ id, box }) => [id, box]))
  const { identities } = model
  const owner = (id: string, role: 'node' | 'group') => {
    const at = identities.find(id, role)
    if (at === undefined) throw new Error(`er layout has no admitted ${role} ${id}`)
    return at
  }
  const chrome = identities.intern({ id: 'er-canvas', role: 'chrome' })
  const box = (at: number, role: 'node' | 'group' | 'region', b: { x: number; y: number; width: number; height: number }) => slab.appendBox({ owner: at, role, ...rectangleFromSize(b.x, b.y, b.width, b.height) })
  const point = (at: number, p: { x: number; y: number } | undefined) => p ? slab.appendPoint({ owner: at, role: 'text-anchor', x: p.x, y: p.y }) : -1
  const layout: ErLayout = {
    model, slab, shape,
    canvas: box(chrome, 'region', { x: 0, y: 0, width: shape.width, height: shape.height }),
    entities: shape.entities.map(entity => {
      const at = owner(entity.id, 'node'), row = solved.get(entity.id)
      if (row === undefined) return box(at, 'node', entity)
      slab.setBox(row, { owner: at, role: 'node', ...rectangleFromSize(entity.x, entity.y, entity.width, entity.height) })
      return row
    }),
    groups: shape.groups.map(group => box(owner(group.id, 'group'), 'group', group)),
    relationships: shape.relationships.map((rel, index) => {
      const at = model.relationOwners[index]!, related = model.diagram.relationships[index]
      if (!related || related.entity1 !== rel.entity1 || related.entity2 !== rel.entity2) throw new Error(`er relationship ${index} does not match its admitted relationship`)
      let path = solve?.routes.get(index)
      if (path !== undefined) slab.replacePathPoints(path, at, rel.points)
      else {
        const pointStart = slab.points.length
        for (const p of rel.points) slab.appendPoint({ owner: at, role: 'route', x: p.x, y: p.y })
        path = slab.appendPath({ owner: at, pointStart, pointCount: rel.points.length })
      }
      return { path, preferred: point(at, rel.labelPosition), final: point(at, rel.finalLabelPosition) }
    }),
    title: point(chrome, shape.title),
  }
  return layout
}

const pointAt = (slab: GeometrySlab<'raw-pixel'>, at: number) => ({ x: slab.points.x[at]!, y: slab.points.y[at]! })

/** The positioned er diagram whose geometry is the slab's. */
export function positionedErView(layout: ErLayout): PositionedErDiagram {
  const { slab, shape } = layout, canvas = boxOf(slab, layout.canvas)
  const place = <T extends { x: number; y: number; width: number; height: number }>(item: T, at: number): T => {
    const b = boxOf(slab, at)
    return { ...item, x: b.x, y: b.y, width: b.width, height: b.height }
  }
  return {
    ...shape,
    width: canvas.width, height: canvas.height,
    ...(shape.title ? { title: { ...shape.title, ...pointAt(slab, layout.title) } } : {}),
    entities: shape.entities.map((entity, i): PositionedErEntity => place(entity, layout.entities[i]!)),
    relationships: shape.relationships.map((rel, i): PositionedErRelationship => {
      const row = layout.relationships[i]!
      return {
        ...rel,
        ...(row.preferred >= 0 ? { labelPosition: pointAt(slab, row.preferred) } : {}),
        ...(row.final >= 0 ? { finalLabelPosition: pointAt(slab, row.final) } : {}),
        points: pathPoints(slab, row.path),
      }
    }),
    groups: shape.groups.map((group, i): PositionedErGroup => place(group, layout.groups[i]!)),
  }
}
