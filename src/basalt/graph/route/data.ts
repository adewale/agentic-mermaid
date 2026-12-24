import { fixedShape, type ShapeRoutingInput } from '../../../shape-outline.ts'
import type { RouteEdge, RouteLayoutNode } from './model.ts'

export type RouteEdgeData = Readonly<RouteEdge['presentation']> & { readonly labelBlock: RouteEdge['labelBlock'] }

/** Live routing metadata is renewed only by its real row writers. Source
 * spread-copy subjects still use their own declared copy programme. */
export function createRouteEdgeData(presentation: RouteEdge['presentation'], labelBlock: RouteEdge['labelBlock']): RouteEdgeData {
  return { ...presentation, labelBlock }
}

type Frame = Pick<ShapeRoutingInput, 'x' | 'y' | 'width' | 'height'>
type RouteNodeShape = Frame & Pick<ShapeRoutingInput, 'shape' | 'semanticShape' | 'borders' | 'inlineStyle'> & { id: RouteLayoutNode['source']['id'] }
/** A node's routing shape at a frame: its live box, or one a stage proposes. */
export function routeNodeShape(node: Pick<RouteLayoutNode, 'source' | 'inlineStyle'>, frame: Frame): RouteNodeShape {
  const { source } = node
  return { x: frame.x, y: frame.y, width: frame.width, height: frame.height,
    id: source.id, shape: source.shape, semanticShape: source.semanticShape, borders: source.borders, inlineStyle: node.inlineStyle }
}

type LiveBoxes = { readonly boxRevision: number; readonly boxes: { readonly [Key in keyof Frame]: ArrayLike<number> } }
/** Views of a roster's rows at their live boxes. Route stages read the same
 * frames thousands of times between box writes, so a view is checked only
 * after one, and rebuilt only when its own box changed. A roster only grows,
 * so a row never changes. Until then the view is the same object, and values
 * keyed by it (`shapeRoutingProfile`) hold. Readers never write to a view. */
export function liveBoxViews<Row extends { readonly box: number }, View extends Frame>(geometry: LiveBoxes, rows: readonly Row[], build: (row: Row, frame: Frame) => View): (at: number) => View {
  const views: View[] = [], checked: number[] = []
  return at => {
    const revision = geometry.boxRevision
    if (checked[at] === revision) return views[at]!
    checked[at] = revision
    const row = rows[at]!, { boxes } = geometry, x = boxes.x[row.box]!, y = boxes.y[row.box]!, width = boxes.width[row.box]!, height = boxes.height[row.box]!, last = views[at]
    if (last && Object.is(last.x, x) && Object.is(last.y, y) && Object.is(last.width, width) && Object.is(last.height, height)) return last
    return views[at] = fixedShape(build(row, { x, y, width, height }))
  }
}
