import { escapeAttr } from '../multiline-utils.ts'
import type { Geometry, MarkerDescriptor, MarkPaint } from './ir.ts'

/** A marker resource is renderable only when its geometry, viewport, and
 * reference point are explicit. Connector references reuse this descriptor. */
export type RenderableMarkerDescriptor = MarkerDescriptor & Required<Pick<MarkerDescriptor, 'geometry' | 'size' | 'ref'>>

export interface MarkerSerializationOptions {
  readonly indent?: number
}

/** For families whose triangular arrow tip must coincide with the route end.
 * The endpoint determines geometry, reference and orientation together; callers
 * cannot reverse the polygon and SVG orientation independently. Other marker
 * meanings (cross centres, diamonds, free-axis offsets) retain their own rules. */
export function tipAnchoredArrow(
  id: string,
  size: { width: number; height: number },
  endpoint: 'start' | 'end',
  paint: MarkPaint,
  units?: MarkerDescriptor['units'],
): RenderableMarkerDescriptor {
  if (endpoint !== 'start' && endpoint !== 'end') throw new TypeError('Arrow endpoint must be start or end')
  const { width, height } = size
  const tipX = endpoint === 'start' ? 0 : width
  const backX = endpoint === 'start' ? width : 0
  const marker: RenderableMarkerDescriptor = {
    id, shape: 'arrow', size: { width, height }, ref: { x: tipX, y: height / 2 },
    ...(units ? { units } : {}), orient: 'auto',
    geometry: { kind: 'polygon', points: [{ x: backX, y: 0 }, { x: tipX, y: height / 2 }, { x: backX, y: height }] },
    paint,
  }
  assertRenderableMarker(marker)
  return marker
}

function finite(value: number, field: string): number {
  if (!Number.isFinite(value)) throw new Error(`Marker ${field} must be finite`)
  return value
}

/** Actual marker serialization events. The producer owns every tag,
 * attribute and point operand; consumers provide only scalar spelling and
 * required output collection, never arbitrary SVG or geometry. */
export type MarkerElementTag = 'rect' | 'circle' | 'ellipse' | 'line' | 'polygon' | 'polyline' | 'path'
/** Exact tag and roster literals used by original required serialization and
 * the typed emitter. Attribute values remain owned scalar operations. */
export function visitMarkerTagParts<A>(tag: 'marker' | MarkerElementTag, attrs: readonly A[], indent: string, closed: boolean, literal: (part: string, indentation?: true) => void, attribute: (value: A) => void): void {
  literal(indent, true); literal('<'); literal(tag)
  for (const value of attrs) { literal(' '); attribute(value) }
  literal(closed ? ' />' : '>')
}
export function visitMarkerCloseParts(indent: string, literal: (part: string, indentation?: true) => void): void {
  literal(indent, true); literal('</marker>')
}
export function visitMarkerResourceRosterParts<R>(resources: readonly R[], literal: (part: string) => void, resource: (value: R) => void): void {
  for (let at = 0; at < resources.length; at++) { if (at) literal('\n'); resource(resources[at]!) }
}
export type MarkerPointProgram = <P>(point: (x: number, y: number) => P) => readonly P[]
export interface MarkerSerializationDriver<A, O> {
  attribute(name: string, value: string): A
  number(name: string, value: number): A
  points(program: MarkerPointProgram): A
  open(attributes: readonly A[], indent: string): O
  element(tag: MarkerElementTag, geometry: readonly A[], paint: readonly A[], indent: string): O
  close(indent: string): O
}
function paintAttributeProgram<A, O>(paint: MarkPaint | undefined, driver: MarkerSerializationDriver<A, O>): A[] {
  if (!paint) return []
  const attrs: A[] = []
  if (paint.fill !== undefined) attrs.push(driver.attribute('fill', paint.fill))
  if (paint.stroke !== undefined) attrs.push(driver.attribute('stroke', paint.stroke))
  if (paint.strokeWidth !== undefined) attrs.push(driver.attribute('stroke-width', paint.strokeWidth))
  if (paint.strokeDasharray !== undefined) attrs.push(driver.attribute('stroke-dasharray', paint.strokeDasharray))
  if (paint.strokeDashoffset !== undefined) attrs.push(driver.attribute('stroke-dashoffset', paint.strokeDashoffset))
  if (paint.strokeLinecap !== undefined) attrs.push(driver.attribute('stroke-linecap', paint.strokeLinecap))
  if (paint.strokeLinejoin !== undefined) attrs.push(driver.attribute('stroke-linejoin', paint.strokeLinejoin))
  if (paint.strokeMiterlimit !== undefined) attrs.push(driver.attribute('stroke-miterlimit', paint.strokeMiterlimit))
  if (paint.vectorEffect !== undefined) attrs.push(driver.attribute('vector-effect', paint.vectorEffect))
  if (paint.paintOrder !== undefined) attrs.push(driver.attribute('paint-order', paint.paintOrder))
  if (paint.opacity !== undefined) attrs.push(driver.attribute('opacity', paint.opacity))
  return attrs
}
function pointListProgram(points: readonly { x: number; y: number }[]): MarkerPointProgram {
  // Keep the original map controller, finite checks, callback order and
  // required output roster; each consumer supplies only scalar spelling.
  return point => points.map(value => point(finite(value.x, 'point.x'), finite(value.y, 'point.y')))
}

function geometryElementProgram<A, O>(geometry: Geometry, paint: MarkPaint | undefined, indent: string, driver: MarkerSerializationDriver<A, O>): O[] {
  const attrs = paintAttributeProgram(paint, driver)
  const attribute = driver.number
  switch (geometry.kind) {
    case 'rect':
      return [driver.element('rect', [attribute('x', finite(geometry.x, 'rect.x')), attribute('y', finite(geometry.y, 'rect.y')), attribute('width', finite(geometry.width, 'rect.width')), attribute('height', finite(geometry.height, 'rect.height')), ...(geometry.rx !== undefined ? [attribute('rx', finite(geometry.rx, 'rect.rx'))] : []), ...(geometry.ry !== undefined ? [attribute('ry', finite(geometry.ry, 'rect.ry'))] : [])], attrs, indent)]
    case 'circle':
      return [driver.element('circle', [attribute('cx', finite(geometry.cx, 'circle.cx')), attribute('cy', finite(geometry.cy, 'circle.cy')), attribute('r', finite(geometry.r, 'circle.r'))], attrs, indent)]
    case 'ellipse':
      return [driver.element('ellipse', [attribute('cx', finite(geometry.cx, 'ellipse.cx')), attribute('cy', finite(geometry.cy, 'ellipse.cy')), attribute('rx', finite(geometry.rx, 'ellipse.rx')), attribute('ry', finite(geometry.ry, 'ellipse.ry'))], attrs, indent)]
    case 'line':
      return [driver.element('line', [attribute('x1', finite(geometry.x1, 'line.x1')), attribute('y1', finite(geometry.y1, 'line.y1')), attribute('x2', finite(geometry.x2, 'line.x2')), attribute('y2', finite(geometry.y2, 'line.y2'))], attrs, indent)]
    case 'polygon':
      return [driver.element('polygon', [driver.points(pointListProgram(geometry.points))], attrs, indent)]
    case 'polyline':
      return [driver.element('polyline', [driver.points(pointListProgram(geometry.points))], attrs, indent)]
    case 'path':
      return [driver.element('path', [driver.attribute('d', geometry.d)], attrs, indent)]
    case 'compound':
      return geometry.children.flatMap(child => geometryElementProgram(child, paint, indent, driver))
  }
}

export function assertRenderableMarker(marker: MarkerDescriptor): asserts marker is RenderableMarkerDescriptor {
  if (typeof marker.id !== 'string' || marker.id.trim() === '') throw new Error('Marker id must not be empty')
  if (!['arrow', 'open-arrow', 'circle', 'cross', 'triangle', 'diamond', 'diamond-open'].includes(String(marker.shape))) {
    throw new Error(`Marker "${marker.id}" has an unknown shape`)
  }
  if (!marker.geometry) throw new Error(`Marker "${marker.id}" must declare geometry`)
  if (!marker.size) throw new Error(`Marker "${marker.id}" must declare marker size`)
  if (!marker.ref) throw new Error(`Marker "${marker.id}" must declare a reference point`)
  if (!(marker.size.width > 0) || !(marker.size.height > 0)) throw new Error(`Marker "${marker.id}" size must be positive`)
  finite(marker.size.width, 'size.width')
  finite(marker.size.height, 'size.height')
  finite(marker.ref.x, 'ref.x')
  finite(marker.ref.y, 'ref.y')
  if (marker.units !== undefined && marker.units !== 'strokeWidth' && marker.units !== 'userSpaceOnUse') {
    throw new Error(`Marker "${marker.id}" units must be strokeWidth or userSpaceOnUse`)
  }
  if (typeof marker.orient === 'number') finite(marker.orient, 'orient')
  else if (marker.orient !== undefined && marker.orient !== 'auto' && marker.orient !== 'auto-start-reverse') {
    throw new Error(`Marker "${marker.id}" orient must be auto, auto-start-reverse, or a finite angle`)
  }
  if (marker.overflow !== undefined && marker.overflow !== 'hidden' && marker.overflow !== 'visible') {
    throw new Error(`Marker "${marker.id}" overflow must be hidden or visible`)
  }
  if (marker.viewBox) {
    finite(marker.viewBox.x, 'viewBox.x')
    finite(marker.viewBox.y, 'viewBox.y')
    finite(marker.viewBox.width, 'viewBox.width')
    finite(marker.viewBox.height, 'viewBox.height')
    if (!(marker.viewBox.width > 0) || !(marker.viewBox.height > 0)) throw new Error(`Marker "${marker.id}" viewBox must be positive`)
  }
}

/** One original marker source program, consumed by required default bytes
 * and by the closed typed marker writer/accounting boundary. */
export function visitMarkerResource<A, O>(
  marker: MarkerDescriptor,
  options: MarkerSerializationOptions,
  driver: MarkerSerializationDriver<A, O>,
): O[] {
  assertRenderableMarker(marker)
  const outerIndent = ' '.repeat(options.indent ?? 2)
  const innerIndent = `${outerIndent}  `
  const units = marker.units
  const orient = marker.orient ?? 'auto'
  const attribute = driver.attribute, number = driver.number
  const attrs = [
    attribute('id', marker.id),
    number('markerWidth', finite(marker.size.width, 'size.width')),
    number('markerHeight', finite(marker.size.height, 'size.height')),
    number('refX', finite(marker.ref.x, 'ref.x')),
    number('refY', finite(marker.ref.y, 'ref.y')),
    attribute('orient', String(orient)),
    ...(units ? [attribute('markerUnits', units)] : []),
    ...(marker.viewBox ? [attribute('viewBox', `${finite(marker.viewBox.x, 'viewBox.x')} ${finite(marker.viewBox.y, 'viewBox.y')} ${finite(marker.viewBox.width, 'viewBox.width')} ${finite(marker.viewBox.height, 'viewBox.height')}`)] : []),
    ...(marker.overflow ? [attribute('overflow', marker.overflow)] : []),
  ]
  return [driver.open(attrs, outerIndent), ...geometryElementProgram(marker.geometry, marker.paint, innerIndent, driver), driver.close(outerIndent)]
}
export function serializeMarkerResource(
  marker: MarkerDescriptor,
  options: MarkerSerializationOptions = {},
): string {
  const attribute = (name: string, value: string): string => `${name}="${escapeAttr(value)}"`
  const lines = visitMarkerResource(marker, options, {
    attribute, number: (name, value) => `${name}="${value}"`,
    points(program) { return attribute('points', program((x, y) => `${x} ${y}`).join(', ')) },
    open(attrs, indent) { let line = ''; visitMarkerTagParts('marker', attrs, indent, false, part => { line += part }, value => { line += value }); return line },
    element(tag, geometry, paint, indent) { let line = ''; visitMarkerTagParts(tag, [...geometry, ...paint], indent, true, part => { line += part }, value => { line += value }); return line },
    close(indent) { let line = ''; visitMarkerCloseParts(indent, part => { line += part }); return line },
  })
  let result = ''; visitMarkerResourceRosterParts(lines, part => { result += part }, value => { result += value }); return result
}

export function serializeMarkerResources(
  markers: readonly MarkerDescriptor[],
  options: MarkerSerializationOptions = {},
): string {
  const ids = new Set<string>()
  for (const marker of markers) {
    if (ids.has(marker.id)) throw new Error(`Duplicate marker resource "${marker.id}"`)
    ids.add(marker.id)
  }
  const resources = markers.map(marker => serializeMarkerResource(marker, options))
  let result = ''; visitMarkerResourceRosterParts(resources, part => { result += part }, value => { result += value }); return result
}
