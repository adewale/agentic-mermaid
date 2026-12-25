import { decodeXML } from 'entities'
import { escapeAttr } from '../../multiline-utils.ts'
import { visitGraphMarkerDefinitionsParts } from '../../scene/drawing.ts'
import type { Geometry, MarkerDescriptor, MarkPaint } from '../../scene/ir.ts'
import { serializeMarkerResource, visitMarkerResource } from '../../scene/marker-resources.ts'
import { safeCssPaint } from '../../shared/css-color.ts'
import { formatSvgNumber, formatSvgNumericAttribute } from '../../shared/svg-number.ts'
import { buildShadowDefs, type createCommonPaletteCssResolver, type DiagramColors } from '../../theme.ts'
import { refuse } from '../paint/marks.ts'
import { svgShadowId } from './document.ts'
import { escapeWrittenAttr } from './written-attributes.ts'

type PaletteCss = ReturnType<typeof createCommonPaletteCssResolver>
type Writable<T> = { -readonly [K in keyof T]: T[K] }
interface Attribute { readonly name: string; readonly value: string; readonly svg: string; readonly points?: readonly Readonly<{ x: number; y: number }>[] }

/** One marker resource as written: its bytes, and the descriptor that says
 * what they draw. Requests with equal inputs share one build, so it holds
 * plain data only: a closure would keep the building request's drawing alive. */
interface BuiltMarker {
  readonly svg: string
  readonly written: MarkerDescriptor
  /** The length of the source's own spelling, which the Scene limits charge. */
  readonly characters: number
}
/** The definitions element as written, and each source marker by its id. */
export interface WrittenMarkerDefinitions {
  readonly svg: string
  readonly characters: number
  readonly markers: ReadonlyMap<string, Readonly<{ source: MarkerDescriptor; written: MarkerDescriptor }>>
}

/** A marker's build follows from its descriptor, the id prefix and the palette
 * function that spells its paints. Builds are kept per palette function (a
 * pure function, so one object gives one spelling), then by the descriptor and
 * prefix as JSON. A key holding `null` may stand for a non-finite number, so
 * such a marker is built every time. */
const builtMarkers = new WeakMap<PaletteCss['css'], Map<string, BuiltMarker>>(), BUILT_MARKERS = 256

export function writeMarkerDefinitions(markers: readonly MarkerDescriptor[], palette: DiagramColors, prefix: string, colors: PaletteCss): WrittenMarkerDefinitions {
  let builds = builtMarkers.get(colors.css)
  if (!builds) builtMarkers.set(colors.css, builds = new Map())
  const written = new Map<string, { source: MarkerDescriptor; written: MarkerDescriptor }>(), resources: string[] = []
  let sourceExcess = 0
  for (const marker of markers) {
    if (written.has(marker.id)) refuse()
    const key = JSON.stringify([marker, prefix])
    let built = builds.get(key)
    if (!built) {
      built = buildMarker(marker, prefix, colors)
      if (!key.includes('null')) { if (builds.size >= BUILT_MARKERS) builds.clear(); builds.set(key, built) }
    }
    written.set(marker.id, { source: marker, written: built.written })
    resources.push(built.svg)
    sourceExcess += built.characters - built.svg.length
  }
  const sourceShadow = buildShadowDefs(palette), shadow = sourceShadow.replace('id="bm-shadow"', `id="${svgShadowId(prefix)}"`)
  let svg = ''
  const write = (part: string): void => { svg += part }
  visitGraphMarkerDefinitionsParts(resources.join('\n'), shadow || undefined, write, write, write)
  return { svg, characters: svg.length + sourceExcess + sourceShadow.length - shadow.length, markers: written }
}

function buildMarker(marker: MarkerDescriptor, prefix: string, colors: PaletteCss): BuiltMarker {
  const attribute = (name: string, source: string): Attribute => {
    if (name === 'fill' || name === 'stroke') {
      const encoded = colors.css(escapeAttr(source)), value = decodeXML(encoded)
      if (safeCssPaint(value) === undefined) refuse()
      return { name, value, svg: ` ${name}="${encoded}"` }
    }
    const value = formatSvgNumericAttribute(name, name === 'id' && !source.startsWith(prefix) ? prefix + source : source)
    return { name, value, svg: ` ${name}="${escapeWrittenAttr(value)}"` }
  }
  const tag = (name: string, attributes: readonly Attribute[], indent: string, end: string): string => `${indent}<${name}${attributes.map(each => each.svg).join('')}${end}`
  const text = (attributes: readonly Attribute[], name: string): string => (attributes.find(each => each.name === name) ?? refuse()).value
  const number = (attributes: readonly Attribute[], name: string): number => Number(text(attributes, name))
  let resource: readonly Attribute[] = [], written: MarkPaint = {}
  const geometries: Geometry[] = []
  const svg = visitMarkerResource<Attribute, string>(marker, {}, {
    attribute, number: (name, value) => attribute(name, formatSvgNumber(value)),
    points(program) {
      const points = program((x, y) => ({ x: formatSvgNumber(x), y: formatSvgNumber(y) }))
      return { ...attribute('points', points.map(point => `${point.x} ${point.y}`).join(', ')), points: points.map(point => ({ x: Number(point.x), y: Number(point.y) })) }
    },
    open(attributes, indent) { resource = attributes; return tag('marker', attributes, indent, '>') },
    element(name, geometry, paint, indent) {
      if (name === 'polygon') geometries.push({ kind: 'polygon', points: [...geometry[0]!.points!] })
      else if (name === 'circle') geometries.push({ kind: 'circle', cx: number(geometry, 'cx'), cy: number(geometry, 'cy'), r: number(geometry, 'r') })
      else if (name === 'line') geometries.push({ kind: 'line', x1: number(geometry, 'x1'), y1: number(geometry, 'y1'), x2: number(geometry, 'x2'), y2: number(geometry, 'y2') })
      else refuse()
      written = writtenPaint(paint)
      return tag(name, [...geometry, ...paint], indent, ' />')
    },
    close: indent => `${indent}</marker>`,
  }).join('\n')
  // Every element of one marker takes the marker's own paint.
  return { svg, characters: serializeMarkerResource(marker).length, written: {
    id: text(resource, 'id'), shape: marker.shape, size: { width: number(resource, 'markerWidth'), height: number(resource, 'markerHeight') }, ref: { x: number(resource, 'refX'), y: number(resource, 'refY') },
    units: marker.units ?? 'strokeWidth', orient: 'auto', geometry: geometries.length === 1 ? geometries[0]! : { kind: 'compound', children: geometries }, paint: written } }
}

const PAINT_FIELDS: Readonly<Record<string, 'fill' | 'stroke' | 'strokeWidth' | 'strokeLinecap' | 'strokeLinejoin'>> = { fill: 'fill', stroke: 'stroke', 'stroke-width': 'strokeWidth', 'stroke-linecap': 'strokeLinecap', 'stroke-linejoin': 'strokeLinejoin' }
function writtenPaint(attributes: readonly Attribute[]): MarkPaint {
  const paint: Record<string, string> = {}
  for (const { name, value } of attributes) paint[PAINT_FIELDS[name] ?? refuse()] = value
  return paint as Writable<MarkPaint>
}
