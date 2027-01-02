import { retainedLabelGeometry } from '../../../agent/layout-to-rendered.ts'
import type { RenderedLayout } from '../../../agent/types.ts'
import type { PositionedNode } from '../../../types.ts'
import type { UsecaseBody } from '../../../usecase/types.ts'

/** Actors put their prepared labels below the silhouette. The inspection
 * projection uses the same placement as drawing, within its measured
 * envelope: this rewrites each actor's label geometry in a graph view. */
export function placeUsecaseActorLabels(view: Pick<RenderedLayout, 'nodes'>, body: UsecaseBody, nodes: readonly Pick<PositionedNode, 'id' | 'x' | 'y' | 'width' | 'height' | 'labelBlock'>[]): void {
  const actors = new Map(body.nodes.filter(node => node.kind === 'actor').map(node => [node.id, node]))
  const placed = new Map(nodes.map(node => [node.id, node]))
  for (const node of view.nodes) {
    const actor = actors.get(node.id),
      geometry = placed.get(node.id)
    if (!actor || !geometry?.labelBlock) continue
    Object.assign(node, retainedLabelGeometry(geometry.labelBlock, geometry.x + geometry.width / 2, geometry.y + geometry.height - geometry.labelBlock.height / 2 - (actor.icon ? 24 : 8), geometry))
  }
}
