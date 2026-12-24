import { decodeXML } from 'entities'
import { visitMarkerResource, visitMarkerTagParts, visitMarkerCloseParts, visitMarkerResourceRosterParts } from '../../scene/marker-resources.ts'
import { scanSvgStartTags } from '../../svg-structure.ts'
import { escapeAttr } from '../../multiline-utils.ts'
import { visitGraphMarkerDefinitionsParts } from '../../scene/drawing.ts'
import type { DirectPaintDefinitionTag } from '../../scene/direct-paint-emission.ts'
import type { Geometry, MarkerDescriptor, MarkPaint } from '../../scene/ir.ts'
import { escapeWrittenAttr } from './written-attributes.ts'
import { safeCssPaint } from '../../shared/css-color.ts'
import { formatSvgNumber, formatSvgNumericAttribute } from '../../shared/svg-number.ts'
import { buildShadowDefs, createCommonPaletteCssResolver, type DiagramColors } from '../../theme.ts'
import { refuse } from './graph-presentation.ts'

export type Marker = MarkerDescriptor & Readonly<{ shape: 'arrow' | 'circle' | 'cross' }>
export type WrittenMarkerPaint = Readonly<Pick<MarkPaint, 'fill' | 'stroke' | 'strokeWidth' | 'strokeLinecap' | 'strokeLinejoin'>>
export interface WrittenMarkerElement {
  readonly geometry: Readonly<{ kind: 'polygon'; points: readonly Readonly<{ x: number; y: number }>[] }> | Readonly<{ kind: 'circle'; cx: number; cy: number; r: number }> | Readonly<{ kind: 'line'; x1: number; y1: number; x2: number; y2: number }>
  readonly paint: WrittenMarkerPaint
}
export interface WrittenMarkerDefinition {
  readonly id: string
  /** Source semantic selector only; actual geometry and paint are below. */
  readonly declaredShape: 'arrow' | 'circle' | 'cross'
  /** Actual serialized numeric operands in the resource's local frame. */
  readonly width: number
  readonly height: number
  readonly refX: number
  readonly refY: number
  readonly orient: 'auto'
  /** Omission is retained separately from the SVG markerUnits default. */
  readonly units: Readonly<{ attribute?: 'strokeWidth' | 'userSpaceOnUse'; effective: 'strokeWidth' | 'userSpaceOnUse' }>
  readonly elements: readonly WrittenMarkerElement[]
}
export interface WrittenMarkerBinding { readonly definition: number; readonly id: string }
export interface SourceMarkerLiteral { readonly id: string; readonly characters: number; readonly trimmedCharacters: number; readonly tags: readonly DirectPaintDefinitionTag<SourceMarkerLiteral>[] }
export interface SourceDefinitionsLiteral { readonly characters: number; tags(): Iterable<DirectPaintDefinitionTag<SourceMarkerLiteral>> }

/** One marker resource as the writer emits it: bytes, source accounting and
 * written facts. Requests with equal inputs share one build, so it holds plain
 * data only: a closure here would keep the building request's drawing alive. */
interface BuiltMarker {
  readonly svg: string
  readonly source: Pick<SourceMarkerLiteral, 'id' | 'characters' | 'trimmedCharacters'> & Readonly<{ tags: readonly Pick<SourceMarkerLiteral['tags'][number], 'name' | 'attributeCount'>[] }>
  readonly definition: WrittenMarkerDefinition
}
/** A marker's build follows from its descriptor, the writer options and, at
 * the final boundary, the palette function that spells its paints. Builds are
 * kept per palette function (a pure function, so one object gives one
 * spelling), then by the descriptor and options as JSON. A key holding `null`
 * may stand for a non-finite number, so such a marker is built every time. */
const builtMarkers = new WeakMap<object, Map<string, BuiltMarker>>(), UNPAINTED = {}, BUILT_MARKERS = 256

/** One request's reader of a built marker's source accounting. */
function markerLiteral(source: BuiltMarker['source']): SourceMarkerLiteral {
  const literal: SourceMarkerLiteral = { ...source, tags: source.tags.map(tag => ({ ...tag, marker() {
    if (tag.name !== 'marker') refuse()
    return { id: source.id, ended: true, bytes: () => literal }
  } })) }
  return literal
}

/** The definitions element as written: its bytes, each marker's written facts
 * (one build gives both, so a marker's descriptor is what its bytes say), the
 * id each source marker is written under, and the source accounting the paint
 * work reads. */
export interface WrittenMarkerDefinitions {
  readonly svg: string
  readonly source: SourceDefinitionsLiteral
  readonly markerDefinitions: readonly WrittenMarkerDefinition[]
  readonly markerBindings: ReadonlyMap<string, WrittenMarkerBinding>
  readonly markerLiterals: ReadonlyMap<MarkerDescriptor, SourceMarkerLiteral>
  /** The written id of the theme's shadow filter, when it is defined. */
  readonly shadowId?: string
}
export function writeMarkerDefinitions(markers: readonly Marker[], originals: ReadonlyMap<string, MarkerDescriptor>, palette: DiagramColors, options: Readonly<{ prefix: string; compact: boolean; final: boolean }>, commonColors?: ReturnType<typeof createCommonPaletteCssResolver>): WrittenMarkerDefinitions {
  const { prefix, compact, final } = options
  const resourceId = (id: string): string => id.startsWith(prefix) ? id : prefix + id
  const colors = commonColors ?? createCommonPaletteCssResolver(palette)
  const markerValue = (name: string, value: string | number): string => {
    if (!final) return String(value)
    if (name === 'fill' || name === 'stroke') { value = colors.attribute(String(value)) ?? value; if (safeCssPaint(String(value)) === undefined) refuse() }
    return typeof value === 'number' ? formatSvgNumber(value) : formatSvgNumericAttribute(name, value)
  }
  const markerDefinitions: WrittenMarkerDefinition[] = [], markerBindings = new Map<string, WrittenMarkerBinding>()
  const markerLiterals = new Map<MarkerDescriptor, SourceMarkerLiteral>()
  // Outside the final boundary paint is written as given; inside it, only the
  // request's palette function spells marker paint (see `attribute` below).
  const spelling = !final ? UNPAINTED : commonColors?.css
  let builds = spelling && builtMarkers.get(spelling)
  if (spelling && !builds) builtMarkers.set(spelling, builds = new Map())
  const resources = markers.map(marker => {
    const original = originals.get(marker.id)
    if (!original) refuse()
    const key = JSON.stringify([original, marker === original ? 0 : marker, prefix, final, compact])
    let built = builds?.get(key)
    if (!built) {
      built = buildMarker(marker, original)
      if (builds && !key.includes('null')) { if (builds.size >= BUILT_MARKERS) builds.clear(); builds.set(key, built) }
    }
    const source = markerLiteral(built.source)
    markerLiterals.set(original, source)
    markerBindings.set(marker.id, ({ definition: markerDefinitions.length, id: built.definition.id }))
    markerDefinitions.push(built.definition)
    return { svg: built.svg, source }
  })
  function buildMarker(marker: Marker, original: MarkerDescriptor): BuiltMarker {
    const id = resourceId(marker.id), numbers: Record<string, number> = {}
    const sourceTags: Array<BuiltMarker['source']['tags'][number]> = []
    let sourceCharacters = 0, trimmedCharacters = 0
    type Attribute = Readonly<{ name: string; emitted: string; encoded?: string; source(write: (part: string) => void): void; points?: readonly Readonly<{ x: number; y: number }>[] }>
    const attribute = (name: string, value: string | number): Attribute => {
      const encoded = final && commonColors && (name === 'fill' || name === 'stroke') ? commonColors.css(escapeAttr(String(value))) : undefined
      const emitted = encoded === undefined ? markerValue(name, name === 'id' ? resourceId(String(value)) : value) : decodeXML(encoded)
      if (encoded !== undefined && safeCssPaint(emitted) === undefined) refuse()
      if (typeof value === 'number') numbers[name] = Number(emitted)
      const source = `${name}="${escapeAttr(String(value))}"`
      return { name, emitted, ...(encoded === undefined ? {} : { encoded }), source: write => write(source) }
    }
    const facts: WrittenMarkerElement[] = []
    const line = (tag: 'marker' | 'polygon' | 'circle' | 'line', attrs: readonly Attribute[], indent: string, closed: boolean): string => {
      let svg = ''
      visitMarkerTagParts(tag, attrs, indent, closed, (part, indentation) => {
        sourceCharacters += part.length; if (!indentation) trimmedCharacters += part.length
        svg += indentation && compact ? '' : part
      }, attr => {
        attr.source(part => { sourceCharacters += part.length; trimmedCharacters += part.length })
        const encoded = attr.encoded ?? escapeWrittenAttr(attr.emitted)
        svg += `${attr.name}="${encoded}"`
      })
      sourceTags.push({ name: tag, attributeCount: attrs.length })
      return svg
    }
    const lines = visitMarkerResource(original, {}, {
      attribute, number: attribute,
      points(program) {
        const points = program((x, y) => ({ x: markerValue('x', x), y: markerValue('y', y), sourceX: String(x), sourceY: String(y) }))
        return { name: 'points', emitted: points.map(point => `${point.x} ${point.y}`).join(', '), points: (points.map(point => ({ x: Number(point.x), y: Number(point.y) }))), source(write: (part: string) => void) {
          write('points="')
          for (const [at, point] of points.entries()) { if (at) write(', '); write(point.sourceX); write(' '); write(point.sourceY) }
          write('"')
        } }
      },
      open(attrs, indent) { return line('marker', attrs, indent, false) },
      element(tag, geometry, paint, indent) {
        if (tag !== 'polygon' && tag !== 'circle' && tag !== 'line') refuse()
        const writtenPaint: { fill?: string; stroke?: string; strokeWidth?: string; strokeLinecap?: 'round'; strokeLinejoin?: 'round' } = {}
        for (const attr of paint) {
          if (attr.name === 'fill') writtenPaint.fill = attr.emitted
          else if (attr.name === 'stroke') writtenPaint.stroke = attr.emitted
          else if (attr.name === 'stroke-width') writtenPaint.strokeWidth = attr.emitted
          else if (attr.name === 'stroke-linecap' || attr.name === 'stroke-linejoin') {
            if (attr.emitted !== 'round') refuse()
            if (attr.name === 'stroke-linecap') writtenPaint.strokeLinecap = attr.emitted; else writtenPaint.strokeLinejoin = attr.emitted
          } else refuse()
        }

        let observed: WrittenMarkerElement['geometry']
        if (tag === 'polygon') { const points = geometry[0]?.points; if (!points) refuse(); observed = ({ kind: 'polygon', points }) }
        else if (tag === 'circle') observed = ({ kind: 'circle', cx: numbers.cx!, cy: numbers.cy!, r: numbers.r! })
        else observed = ({ kind: 'line', x1: numbers.x1!, y1: numbers.y1!, x2: numbers.x2!, y2: numbers.y2! })
        const svg = line(tag, [...geometry, ...paint], indent, true)
        facts.push({ geometry: observed, paint: writtenPaint })
        return svg
      },
      close(indent) { let svg = ''; visitMarkerCloseParts(indent, (part, indentation) => { sourceCharacters += part.length; if (!indentation) trimmedCharacters += part.length; svg += indentation && compact ? '' : part }); return svg },
    })
    // Source and required output share these original join events. Source
    // counts retain original whitespace even when final compaction removes it.
    let svg = ''; visitMarkerResourceRosterParts(lines, part => { sourceCharacters += part.length; trimmedCharacters += part.length; svg += compact ? '' : part }, value => { svg += value })
    const definition: WrittenMarkerDefinition = ({ id, declaredShape: marker.shape, width: numbers.markerWidth!, height: numbers.markerHeight!, refX: numbers.refX!, refY: numbers.refY!, orient: 'auto', units: ({ ...(marker.units ? { attribute: marker.units } : {}), effective: marker.units ?? 'strokeWidth' }), elements: facts })
    return { svg, source: { id: marker.id, characters: sourceCharacters, trimmedCharacters, tags: sourceTags }, definition }
  }
  const sourceShadow = buildShadowDefs(palette), shadow = sourceShadow.replace('id="bm-shadow"', `id="${resourceId('bm-shadow')}"`)
  const actualShadow = compact ? shadow.trimStart().replace(/\n\s*/g, '') : shadow
  let definitions = '', definitionCharacters = 0
  const definitionTags: DirectPaintDefinitionTag<SourceMarkerLiteral>[] = []
  visitGraphMarkerDefinitionsParts(resources, sourceShadow ? { source: sourceShadow, actual: actualShadow } : undefined, (part, tag) => {
    definitionCharacters += part.length; definitions += compact && part === '\n' ? '' : part
    if (tag) definitionTags.push(({ name: tag.name, attributeCount: tag.attributes.length, marker: refuse }))
  }, group => visitMarkerResourceRosterParts(group, part => { definitionCharacters += part.length; definitions += compact ? '' : part }, resource => { definitionCharacters += resource.source.characters; definitionTags.push(...resource.source.tags); definitions += resource.svg }), value => { definitionCharacters += value.source.length; definitions += value.actual })
  const sourceDefinitions: SourceDefinitionsLiteral = ({ characters: definitionCharacters, *tags() {
    yield* definitionTags
    // Only the actual trusted filter fragment is read lexically; no geometry
    // or candidate path is parsed. The original character reservation precedes
    // this same existing start-tag scan.
    if (sourceShadow) for (const tag of scanSvgStartTags(sourceShadow)) yield ({ name: tag.name, attributeCount: tag.attributes.length, marker: refuse })
  } })
  return { svg: definitions, source: sourceDefinitions, markerDefinitions, markerBindings, markerLiterals, ...(shadow ? { shadowId: resourceId('bm-shadow') } : {}) }
}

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
