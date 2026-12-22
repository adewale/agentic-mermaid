import type { ShapeRoutingInput } from '../../../shape-outline.ts'
import type { RouteEdge, RouteLayoutNode } from './model.ts'

export type RouteEdgeData = Readonly<RouteEdge['presentation']> & { readonly labelBlock: RouteEdge['labelBlock'] }

/** Live routing metadata is renewed only by its real row writers. Source
 * spread-copy subjects still use their own declared copy programme. */
export function createRouteEdgeData(presentation: RouteEdge['presentation'], labelBlock: RouteEdge['labelBlock']): RouteEdgeData {
  return { ...presentation, labelBlock }
}

/** Shape semantics are shared; each caller supplies its current live frame. */
export function routeNodeShape(node: Pick<RouteLayoutNode, 'source' | 'inlineStyle'>, frame: Pick<ShapeRoutingInput, 'x' | 'y' | 'width' | 'height'>) {
  const source = node.source
  return { x: frame.x, y: frame.y, width: frame.width, height: frame.height,
    id: source.id, shape: source.shape, semanticShape: source.semanticShape, borders: source.borders, inlineStyle: node.inlineStyle }
}
