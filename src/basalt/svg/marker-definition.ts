import type { Geometry, MarkerDescriptor } from '../../scene/ir.ts'
import type { WrittenMarkerDefinition } from './graph-records.ts'

/** Existing marker math consumes the actual resource-local emitted operands. */
export function writtenMarkerDescriptor(definition: WrittenMarkerDefinition): MarkerDescriptor | undefined {
  const first = definition.elements[0]
  if (!first) return undefined
  let geometry: Geometry
  if (definition.elements.length === 1 && first.geometry.kind === 'polygon' && definition.declaredShape === 'arrow') {
    geometry = { kind: 'polygon', points: first.geometry.points.map(point => ({ x: point.x, y: point.y })) }
  } else if (definition.elements.length === 1 && first.geometry.kind === 'circle' && definition.declaredShape === 'circle') {
    geometry = { ...first.geometry }
  } else if (definition.elements.length === 2 && definition.declaredShape === 'cross') {
    const children: Geometry[] = []
    for (const element of definition.elements) {
      if (element.geometry.kind !== 'line') return undefined
      for (const key of ['fill', 'stroke', 'strokeWidth', 'strokeLinecap', 'strokeLinejoin'] as const) if (element.paint[key] !== first.paint[key]) return undefined
      children.push({ ...element.geometry })
    }
    geometry = { kind: 'compound', children }
  } else return undefined
  return { id: definition.id, shape: definition.declaredShape, size: { width: definition.width, height: definition.height },
    ref: { x: definition.refX, y: definition.refY }, units: definition.units.effective, orient: definition.orient, geometry, paint: first.paint }
}
