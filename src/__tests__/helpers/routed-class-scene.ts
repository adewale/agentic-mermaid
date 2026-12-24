import { layoutClassModel } from '../../basalt/families/class/index.ts'
import { drawBasaltClass } from '../../basalt/families/class/paint.ts'
import { classModel } from '../../basalt/families/class/model.ts'
import type { ClassRelationship } from '../../class/types.ts'
import { sceneLowering } from '../../scene/drawing.ts'
import type { InternalStyleFace } from '../../scene/style-registry.ts'
import type { Point } from '../../types.ts'

/** The class Scene of cards A and B whose relationships follow the given
 * routes instead of the laid-out ones. */
export function routedClassScene(relationships: ReadonlyArray<ClassRelationship & { points: Point[] }>, styleFace?: InternalStyleFace) {
  const diagram = {
    classes: ['A', 'B'].map(id => ({ id, label: id, attributes: [], methods: [] })),
    classDefs: new Map(), notes: [], namespaces: [],
    relationships: relationships.map(({ points: _points, ...relationship }) => relationship),
  }
  const placement = layoutClassModel(classModel(diagram, {}, '', styleFace))
  relationships.forEach(({ points }, index) => placement.slab.replacePathPoints(placement.routes[index]!.path, placement.model.relationOwners[index]!, points))
  return sceneLowering((marks, ctx) => drawBasaltClass(marks, placement, ctx as never))({ positioned: undefined, colors: { bg: '#ffffff', fg: '#111111' }, resolved: { renderOptions: {}, ...(styleFace ? { styleFace } : {}) } } as never)
}
