// What the paint checker reads of a written mark: the numbers the writer put
// in the SVG, kept as plain data. A record holds only its own numbers and
// strings, so keeping one (a certificate asked for later, a cached receipt)
// keeps neither the request nor the layout it was written from.
import type { ConnectorPaintRead, PaintGeometryRead, PaintPathRead } from '../../scene/inspection.ts'
import type { ConnectorMarkerPaintRegion, PaintBoundsScalar } from '../../scene/bounds.ts'
import { lineStrokeReadBounds, paintedBox, pointEnvelopeBounds, primitivePaintBounds, shapePaintReadBounds, transformedBounds, unionSceneBounds } from '../../scene/bounds.ts'
import type { MarkPaint, SceneTransform } from '../../scene/ir.ts'
import type { NodePathLiteralWrite } from '../../scene/node-path-literals.ts'
import type { Rectangle } from '../../shared/rectangle.ts'
import type { CuratedIconPath } from '../../shared/curated-icon-programs.ts'
import { curatedIconPathRead, ownedLiteralPathRead } from './paint-path.ts'

type ScalarKind = 'rect' | 'circle' | 'ellipse' | 'line'
type Scalars = Readonly<Partial<Record<PaintBoundsScalar, number>>>
const boxStroke = (local: Rectangle, extent: number, _cap: MarkPaint['strokeLinecap'], nonScaling: boolean, matrix?: SceneTransform): Rectangle | undefined => paintedBox(local, extent, nonScaling, matrix)

/** A rectangle, circle, ellipse or line by its written attributes. */
class ScalarRead {
  constructor(readonly kind: ScalarKind, readonly values: Scalars) {}
  x(): number { return this.values.x! }
  y(): number { return this.values.y! }
  width(): number { return this.values.width! }
  height(): number { return this.values.height! }
  rx(): number | undefined { return this.values.rx }
  ry(): number | undefined { return this.values.ry }
  cx(): number { return this.values.cx! }
  cy(): number { return this.values.cy! }
  r(): number { return this.values.r! }
  x1(): number { return this.values.x1! }
  y1(): number { return this.values.y1! }
  x2(): number { return this.values.x2! }
  y2(): number { return this.values.y2! }
  bounds(): Rectangle { return primitivePaintBounds(this.kind, field => this.values[field]!) }
  outline(): readonly (number | string | undefined)[] {
    const v = this.values
    return this.kind === 'rect' ? ['rect', v.x, v.y, v.width, v.height, v.rx, v.ry] : this.kind === 'circle' ? ['circle', v.cx, v.cy, v.r]
      : this.kind === 'ellipse' ? ['ellipse', v.cx, v.cy, v.rx, v.ry] : ['line', v.x1, v.y1, v.x2, v.y2]
  }
  paintedBounds(paint: MarkPaint, transform?: SceneTransform): Rectangle | undefined {
    return shapePaintReadBounds({ kind: () => this.kind, bounds: () => this.bounds(),
      stroke: (local, extent, cap, nonScaling, matrix) => this.kind === 'line' && !nonScaling ? transformedBounds(lineStrokeReadBounds(local, field => this.values[field]!, extent, cap), matrix) : paintedBox(local, extent, nonScaling, matrix),
    }, paint, undefined, undefined, transform)
  }
}
export function scalarRead(kind: ScalarKind, values: Scalars): PaintGeometryRead { return new ScalarRead(kind, values) as unknown as PaintGeometryRead }

/** A polygon or polyline by its written vertices. */
class PointsRead {
  constructor(readonly kind: 'polygon' | 'polyline', readonly values: readonly Readonly<{ x: number; y: number }>[]) {}
  points(): readonly Readonly<{ x: number; y: number }>[] { return this.values }
  bounds(): Rectangle | undefined { return pointEnvelopeBounds(this.values) }
  outline(): readonly string[] { return [this.kind, `{"kind":"${this.kind}","points":${JSON.stringify(this.values)}}`] }
  paintedBounds(paint: MarkPaint, transform?: SceneTransform): Rectangle | undefined {
    return shapePaintReadBounds({ kind: () => this.kind, bounds: () => this.bounds(), stroke: boxStroke }, paint, undefined, undefined, transform)
  }
}
export function pointsRead<K extends 'polygon' | 'polyline'>(kind: K, values: readonly Readonly<{ x: number; y: number }>[]): Extract<PaintGeometryRead, { kind: K }> { return new PointsRead(kind, values) as unknown as Extract<PaintGeometryRead, { kind: K }> }

/** The written tokens of a path's `d`, replayed to the checker's path reader. */
function replay(tokens: readonly string[], kinds: readonly ('command' | 'number' | 'separator')[]): (write: NodePathLiteralWrite) => void {
  return write => { for (let at = 0; at < tokens.length; at++) write(tokens[at]!, kinds[at]!) }
}
/** A written path, by the reader of the operands it was written from. */
class PathRead {
  readonly kind = 'path'
  constructor(private readonly value: Extract<PaintPathRead, { kind: 'owned' }>) {}
  path(): PaintPathRead { return this.value }
  bounds(): Rectangle | undefined { return this.value.bounds() }
  outline(): readonly string[] { return ['path', this.value.signature] }
  paintedBounds(paint: MarkPaint, transform?: SceneTransform): Rectangle | undefined {
    return shapePaintReadBounds({ kind: () => 'path', bounds: () => this.bounds(), stroke: boxStroke }, paint, undefined, undefined, transform)
  }
}
type PathGeometryRead = Extract<PaintGeometryRead, { kind: 'path' }>
export function connectorPathRead(path: Extract<PaintPathRead, { kind: 'owned' }>): PathGeometryRead { return new PathRead(path) }
export function pathRead(d: string, tokens: readonly string[], kinds: readonly ('command' | 'number' | 'separator')[]): PathGeometryRead { return new PathRead(ownedLiteralPathRead(d, replay(tokens, kinds))) as unknown as PathGeometryRead }
export function iconPathRead(d: string, program: CuratedIconPath): PathGeometryRead { return new PathRead(curatedIconPathRead(d, program)) as unknown as PathGeometryRead }

/** A source compound: its written pieces, the field names each piece's source
 * geometry declared (its signature spells those, in that order) and each
 * piece's written paint. */
class CompoundRead {
  readonly kind = 'compound'
  constructor(readonly children: readonly PaintGeometryRead[], private readonly fields: readonly (readonly string[])[], private readonly paints: readonly MarkPaint[]) {}
  bounds(): Rectangle | undefined {
    let result: Rectangle | undefined
    for (const child of this.children) { const next = child.bounds(); if (!next) return undefined; result = unionSceneBounds(result, next) }
    return result
  }
  outline(): readonly string[] {
    return ['compound', '{"kind":"compound","children":[' + this.children.map((child, at) => {
      const values: string[] = []
      for (const field of this.fields[at]!) {
        const value = field === 'kind' ? child.kind : field === 'points' ? (child as PointsRead).points() : field === 'd' ? (child as unknown as PathRead).outline()[1] : (child as unknown as ScalarRead).values[field as PaintBoundsScalar]
        if (value !== undefined) values.push(JSON.stringify(field) + ':' + JSON.stringify(value))
      }
      return '{' + values.join(',') + '}'
    }).join(',') + ']}']
  }
  paintedBounds(paint: MarkPaint, transform?: SceneTransform): Rectangle | undefined {
    return shapePaintReadBounds({ kind: () => 'compound', bounds: () => this.bounds(), stroke: boxStroke }, paint, this.paints, undefined, transform)
  }
}
export function compoundRead(children: readonly PaintGeometryRead[], fields: readonly (readonly string[])[], paints: readonly MarkPaint[]): PaintGeometryRead { return new CompoundRead(children, fields, paints) as unknown as PaintGeometryRead }

/** A connector's paint read: its stroke, markers and endpoints as its Scene
 * mark holds them (the written numbers, in the document's spelling of colours
 * and marker ids), its route as written, and the join and marker-region facts
 * the checker asks for. */
class ConnectorRead {
  readonly kind = 'connector'
  constructor(readonly lineStyle: ConnectorPaintRead['lineStyle'], readonly endpoints: ConnectorPaintRead['endpoints'], readonly stroke: ConnectorPaintRead['stroke'], readonly markers: ConnectorPaintRead['markers'],
    readonly route: ConnectorPaintRead['route'], private readonly joins: boolean, private readonly regions: readonly ConnectorMarkerPaintRegion[]) {}
  hasJoins(): boolean { return this.joins }
  markerRegions(): readonly ConnectorMarkerPaintRegion[] { return this.regions }
}
export function connectorRead(lineStyle: ConnectorPaintRead['lineStyle'], endpoints: ConnectorPaintRead['endpoints'], stroke: ConnectorPaintRead['stroke'], markers: ConnectorPaintRead['markers'], route: ConnectorPaintRead['route'], joins: boolean, regions: readonly ConnectorMarkerPaintRegion[]): ConnectorPaintRead {
  return new ConnectorRead(lineStyle, endpoints, stroke, markers, route, joins, regions)
}
