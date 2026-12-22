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
  const source = node.source, last = shapes.get(node)
  if (last && Object.is(last.x, frame.x) && Object.is(last.y, frame.y) && Object.is(last.width, frame.width) && Object.is(last.height, frame.height)
    && last.id === source.id && last.shape === source.shape && last.semanticShape === source.semanticShape && last.borders === source.borders && last.inlineStyle === node.inlineStyle) return last
  const shape = { x: frame.x, y: frame.y, width: frame.width, height: frame.height,
    id: source.id, shape: source.shape, semanticShape: source.semanticShape, borders: source.borders, inlineStyle: node.inlineStyle }
  shapes.set(node, shape)
  return shape
}
