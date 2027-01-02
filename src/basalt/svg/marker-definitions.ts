import { visitGraphMarkerDefinitionsParts } from '../../scene/drawing.ts'
import type { MarkerDescriptor, MarkPaint } from '../../scene/ir.ts'
import { writtenColours, type WrittenColour } from '../../scene/marks.ts'
import { serializeMarkerResource, visitMarkerResource } from '../../scene/marker-resources.ts'
import { formatSvgNumber, formatSvgNumericAttribute } from '../../shared/svg-number.ts'
import { buildShadowDefs, type DiagramColors } from '../../theme.ts'
import { refuse } from '../paint/marks.ts'
import { writtenMarker } from '../paint/markers.ts'
import { svgShadowId } from './document.ts'
import { attribute as spell } from './written-attributes.ts'

/** createCommonPaletteCssResolver over the document's stylesheets: every
 * value has an attribute spelling. */
type PaletteCss = Readonly<{ css: (value: string) => string; attribute: (value: string) => string }>
type Writable<T> = { -readonly [K in keyof T]: T[K] }
interface Attribute { readonly name: string; readonly value: string; readonly svg: string }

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
 * pure function, so one object gives one spelling, and the colours are written
 * from the resolver it belongs to), then by the descriptor and prefix as JSON. A key holding `null` may stand for a non-finite number, so
 * such a marker is built every time. */
const builtMarkers = new WeakMap<PaletteCss['css'], Map<string, BuiltMarker>>(), BUILT_MARKERS = 256

export function writeMarkerDefinitions(markers: readonly MarkerDescriptor[], palette: DiagramColors, prefix: string, colors: PaletteCss): WrittenMarkerDefinitions {
  let builds = builtMarkers.get(colors.css)
  if (!builds) builtMarkers.set(colors.css, builds = new Map())
  // The colours as every mark of the document writes them (writtenColours).
  const colour = writtenColours(colors.attribute)
  const written = new Map<string, { source: MarkerDescriptor; written: MarkerDescriptor }>(), resources: string[] = []
  let sourceExcess = 0
  for (const marker of markers) {
    if (written.has(marker.id)) refuse()
    const key = JSON.stringify([marker, prefix])
    let built = builds.get(key)
    if (!built) {
      built = buildMarker(marker, prefix, colour)
      if (!key.includes('null')) { if (builds.size >= BUILT_MARKERS) builds.clear(); builds.set(key, built) }
    }
    written.set(marker.id, { source: marker, written: built.written })
    resources.push(built.svg)
    sourceExcess += built.characters - built.svg.length
  }
  const sourceShadow = buildShadowDefs(palette), shadow = sourceShadow.replace(' id="bm-shadow"', spell('id', svgShadowId(prefix)))
  let svg = ''
  const write = (part: string): void => { svg += part }
  visitGraphMarkerDefinitionsParts(resources.join('\n'), shadow || undefined, write, write, write)
  return { svg, characters: svg.length + sourceExcess + sourceShadow.length - shadow.length, markers: written }
}

function buildMarker(marker: MarkerDescriptor, prefix: string, colour: WrittenColour): BuiltMarker {
  const attribute = (name: string, source: string): Attribute => {
    const value = name === 'fill' || name === 'stroke' ? colour(source)
      : formatSvgNumericAttribute(name, name === 'id' && !source.startsWith(prefix) ? prefix + source : source)
    return { name, value, svg: spell(name, value) }
  }
  const tag = (name: string, attributes: readonly Attribute[], indent: string, end: string): string => `${indent}<${name}${attributes.map(each => each.svg).join('')}${end}`
  const text = (attributes: readonly Attribute[], name: string): string => (attributes.find(each => each.name === name) ?? refuse()).value
  let resource: readonly Attribute[] = [], written: MarkPaint = {}
  const svg = visitMarkerResource<Attribute, string>(marker, {}, {
    attribute, number: (name, value) => attribute(name, formatSvgNumber(value)),
    points(program) {
      const points = program((x, y) => ({ x: formatSvgNumber(x), y: formatSvgNumber(y) }))
      return attribute('points', points.map(point => `${point.x} ${point.y}`).join(', '))
    },
    open(attributes, indent) { resource = attributes; return tag('marker', attributes, indent, '>') },
    element(name, geometry, paint, indent) {
      if (name !== 'polygon' && name !== 'circle' && name !== 'line') refuse()
      written = writtenPaint(paint)
      return tag(name, [...geometry, ...paint], indent, ' />')
    },
    close: indent => `${indent}</marker>`,
  }).join('\n')
  // The numbers are the written marker's the Scene's connector holds, so
  // that connector and this definition hold one descriptor; only the id and
  // the paint's colours take this document's spelling. Every element of one
  // marker takes the marker's own paint.
  return { svg, characters: serializeMarkerResource(marker).length, written: { ...writtenMarker(marker), id: text(resource, 'id'), paint: written } }
}

const PAINT_FIELDS: Readonly<Record<string, 'fill' | 'stroke' | 'strokeWidth' | 'strokeLinecap' | 'strokeLinejoin'>> = { fill: 'fill', stroke: 'stroke', 'stroke-width': 'strokeWidth', 'stroke-linecap': 'strokeLinecap', 'stroke-linejoin': 'strokeLinejoin' }
function writtenPaint(attributes: readonly Attribute[]): MarkPaint {
  const paint: Record<string, string> = {}
  for (const { name, value } of attributes) paint[PAINT_FIELDS[name] ?? refuse()] = value
  return paint as Writable<MarkPaint>
}
