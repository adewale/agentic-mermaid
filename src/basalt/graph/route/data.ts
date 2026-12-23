import type { ShapeRoutingInput } from '../../../shape-outline.ts'
import type { RouteEdge, RouteLayoutNode } from './model.ts'

export type RouteEdgeData = Readonly<RouteEdge['presentation']> & { readonly labelBlock: RouteEdge['labelBlock'] }

/** Live routing metadata is renewed only by its real row writers. Source
 * spread-copy subjects still use their own declared copy programme. */
export function createRouteEdgeData(presentation: RouteEdge['presentation'], labelBlock: RouteEdge['labelBlock']): RouteEdgeData {
  return { ...presentation, labelBlock }
}

type RouteNodeShape = Pick<ShapeRoutingInput, 'x' | 'y' | 'width' | 'height' | 'shape' | 'semanticShape' | 'borders' | 'inlineStyle'> & { id: RouteLayoutNode['source']['id'] }
const shapes = new WeakMap<object, RouteNodeShape>()
/** Shape semantics are shared; each caller supplies its current live frame.
 * The shape is a pure function of the nine values it holds, so a row keeps
 * returning the same object until one of them changes. Routing caches keyed
 * by object identity (`shapeRoutingProfile`) then hit instead of rebuilding
 * their key and revision on every read. Callers never write to it. */
export function routeNodeShape(node: Pick<RouteLayoutNode, 'source' | 'inlineStyle'>, frame: Pick<ShapeRoutingInput, 'x' | 'y' | 'width' | 'height'>): RouteNodeShape {
  return shapeAt(node, frame.x, frame.y, frame.width, frame.height)
}

type BoxColumns = { readonly [Key in 'x' | 'y' | 'width' | 'height']: ArrayLike<number> }
/** routeNodeShape for a slab box row, read in place without a frame object. */
export function routeNodeShapeAt(node: Pick<RouteLayoutNode, 'source' | 'inlineStyle'>, boxes: BoxColumns, row: number): RouteNodeShape {
  return shapeAt(node, boxes.x[row]!, boxes.y[row]!, boxes.width[row]!, boxes.height[row]!)
}

function shapeAt(node: Pick<RouteLayoutNode, 'source' | 'inlineStyle'>, x: number, y: number, width: number, height: number): RouteNodeShape {
  const source = node.source, last = shapes.get(node)
  if (last && Object.is(last.x, x) && Object.is(last.y, y) && Object.is(last.width, width) && Object.is(last.height, height)
    && last.id === source.id && last.shape === source.shape && last.semanticShape === source.semanticShape && last.borders === source.borders && last.inlineStyle === node.inlineStyle) return last
  const shape = { x, y, width, height,
    id: source.id, shape: source.shape, semanticShape: source.semanticShape, borders: source.borders, inlineStyle: node.inlineStyle }
  shapes.set(node, shape)
  return shape
}

/** One reader's group frames: a group's box with fields read from its row.
 * Lane passes read every group's frame for each candidate they test. A row
 * keeps its identity while its fields hold, so a frame is rebuilt only when
 * its row or its box changes. Frames are frozen; readers only read them. */
export function routeGroupFrames<Row extends { readonly box: number }, Fields extends object>(geometry: { readonly boxes: BoxColumns }, rows: () => readonly Row[], fields: (row: Row) => Fields): (at: number) => Readonly<{ x: number; y: number; width: number; height: number } & Fields> {
  const frames: Array<{ row: Row; x: number; y: number; width: number; height: number; value: Readonly<{ x: number; y: number; width: number; height: number } & Fields> } | undefined> = []
  return at => {
    const row = rows()[at]!, boxes = geometry.boxes, x = boxes.x[row.box]!, y = boxes.y[row.box]!, width = boxes.width[row.box]!, height = boxes.height[row.box]!, last = frames[at]
    if (last && last.row === row && Object.is(last.x, x) && Object.is(last.y, y) && Object.is(last.width, width) && Object.is(last.height, height)) return last.value
    const value = Object.freeze({ x, y, width, height, ...fields(row) })
    frames[at] = { row, x, y, width, height, value }
    return value
  }
}
