import type { Geometry } from './ir.ts'

// Path and document-stack geometry field programs. Every family's marks read
// them, so they stay apart from the fixed node path templates, which only the
// families that draw those shapes load.

/** Original path geometry fields, shared by required source materialization
 * and owned scalar-string slots. This visitor grants no path admission. */
export function visitPathGeometryFields<D>(d: D, write: (key: 'kind' | 'd', value: 'path' | D) => void): void {
  write('kind', 'path'); write('d', d)
}
type PathGeometry = Extract<Geometry, { kind: 'path' }>
export function pathGeometry(d: string): PathGeometry {
  const geometry = {} as PathGeometry
  visitPathGeometryFields(d, (key, value) => Object.defineProperty(geometry, key, { value, enumerable: true, configurable: true, writable: true }))
  return geometry
}
/** The actual three-sheet source roster, never an inferred child partition. */
export function visitDocumentStackGeometryFields<C>(children: readonly [C, C, C], write: (key: 'kind' | 'children', value: 'compound' | readonly [C, C, C]) => void): void {
  write('kind', 'compound'); write('children', children)
}
export function documentStackGeometry(children: [PathGeometry, PathGeometry, PathGeometry]): Extract<Geometry, { kind: 'compound' }> {
  const geometry = {} as Extract<Geometry, { kind: 'compound' }>
  visitDocumentStackGeometryFields(children, (key, value) => Object.defineProperty(geometry, key, { value, enumerable: true, configurable: true, writable: true }))
  return geometry
}
