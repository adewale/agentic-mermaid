import { decodeXML } from 'entities'
import { MARKER_ELEMENT_ABSENCE, MARKER_CONTAINER_ABSENCE, CONNECTOR_OWN_ABSENCE } from './graph-records.ts'
import type { Command, Route, RecordedGraphConnectors, WrittenMarkerElement, WrittenMarkerDefinition, WrittenMarkerBinding, WrittenGraphConnectors, SourceMarkerLiteral, SourceDefinitionsLiteral, SourceOriginalLimit } from './graph-records.ts'
import { visitGraphConnectorPathLiteral } from './connector-literal.ts'
import { visitMarkerResource, visitMarkerTagParts, visitMarkerCloseParts, visitMarkerResourceRosterParts } from '../../scene/marker-resources.ts'
import { scanSvgStartTags } from '../../svg-structure.ts'
import { escapeAttr } from '../../multiline-utils.ts'
import { relationAccessibility } from '../../scene/accessibility.ts'
import { visitGraphMarkerDefinitionsParts } from '../../scene/drawing.ts'
import type { DirectPaintDefinitionTag } from '../../scene/direct-paint-emission.ts'
import { SCENE_VALIDATION_LIMITS } from '../../scene/scene-validation-core.ts'
import type { MarkerDescriptor } from '../../scene/ir.ts'
import { indentLines } from '../../scene/serialization.ts'
import { escapeWrittenAttr, writeLeaves } from './leaves.ts'
import { sanitizeDisplayLines } from '../../shared/text-controls.ts'
import { cssPixelLength } from '../../shared/css-pixel-length.ts'
import { safeCssPaint } from '../../shared/css-color.ts'
import { formatSvgNumber, formatSvgNumericAttribute } from '../../shared/svg-number.ts'
import { buildShadowDefs, createCommonPaletteCssResolver } from '../../theme.ts'
import { createGeometrySlab } from '../core/slab.ts'
import { refuse } from './graph-presentation.ts'

/** One marker resource as the writer emits it: bytes, source accounting and
 * written facts. Requests with equal inputs share one build, so it holds plain
 * data only: a closure here would keep the building request's drawing alive. */
interface BuiltMarker {
  readonly svg: string
  readonly backendSvg?: string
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

export function writeGraphConnectors(recorded: RecordedGraphConnectors, options: Readonly<{ idPrefix?: string; compact?: boolean; boundary?: 'backend' | 'final' }> = {}, captureBackend = false, commonColors?: ReturnType<typeof createCommonPaletteCssResolver>): WrittenGraphConnectors {
  if (Object.keys(options).some(key => !['idPrefix', 'compact', 'boundary'].includes(key))) refuse()
  const prefix = options.idPrefix ?? '', compact = options.compact ?? false, final = options.boundary !== 'backend'
  if (options.boundary !== undefined && options.boundary !== 'backend' && options.boundary !== 'final') refuse()
  if (typeof prefix !== 'string' || prefix && !/^[A-Za-z0-9_.:-]+$/.test(prefix) || typeof compact !== 'boolean') refuse()
  const resourceId = (id: string): string => id.startsWith(prefix) ? id : prefix + id
  const colors = commonColors ?? createCommonPaletteCssResolver(recorded.colors), output: string[] = [], backendOutput: string[] | undefined = captureBackend ? [] : undefined
  let backendAttributes = '', strokeColor = ''
  const written = createGeometrySlab('raw-pixel', recorded.geometry.identities)
  const observations: Array<WrittenGraphConnectors['observation']['operations'][number]> = []
  const attributeValue = (name: string, value: string | number): string => {
    if (final && (name === 'fill' || name === 'stroke')) { value = colors.attribute(String(value)) ?? value; if (safeCssPaint(String(value)) === undefined) refuse() }
    return typeof value === 'number' ? formatSvgNumber(value) : formatSvgNumericAttribute(name, value)
  }
  const attribute = (name: string, value: string | number, backendValue = value): string => {
    const color = final && commonColors && (name === 'fill' || name === 'stroke') ? commonColors.css(escapeAttr(String(value))) : undefined
    const text = color === undefined ? attributeValue(name, value) : decodeXML(color)
    if (color !== undefined && safeCssPaint(text) === undefined) refuse()
    const encoded = color ?? escapeWrittenAttr(text)
    // Unless a final paint or a distinct backend operand, the source is the output.
    if (captureBackend) {
      const own = value === backendValue && !(final && (name === 'fill' || name === 'stroke'))
      backendAttributes += ` ${name}="${own ? encoded : escapeAttr(typeof backendValue === 'number' ? formatSvgNumber(backendValue) : formatSvgNumericAttribute(name, backendValue))}"`
    }
    if (name === 'stroke') strokeColor = text
    return ` ${name}="${encoded}"`
  }
  const markerValue = (name: string, value: string | number): string => final ? attributeValue(name, value) : String(value)
  const outsideOriginalLimits: SourceOriginalLimit[] = []
  const markerDefinitions: WrittenMarkerDefinition[] = [], markerBindings = new Map<string, WrittenMarkerBinding>()
  const newline = compact ? '' : '\n', outer = compact ? '' : '  ', inner = compact ? '' : '    '
  const sourceRecord = recorded.data
  const markerLiterals = new Map<MarkerDescriptor, SourceMarkerLiteral>()
  // Outside the final boundary paint is written as given; inside it, only the
  // request's palette function spells marker paint (see `attribute` below).
  const palette = !final ? UNPAINTED : commonColors?.css
  let builds = palette && builtMarkers.get(palette)
  if (palette && !builds) builtMarkers.set(palette, builds = new Map())
  const resources = recorded.markers.map(marker => {
    const original = sourceRecord.resources.get(marker.id)
    if (!original) refuse()
    const key = JSON.stringify([original, marker === original ? 0 : marker, prefix, final, compact, captureBackend])
    let built = builds?.get(key)
    if (!built) {
      built = buildMarker(marker, original)
      if (builds && !key.includes('null')) { if (builds.size >= BUILT_MARKERS) builds.clear(); builds.set(key, built) }
    }
    const source = markerLiteral(built.source)
    markerLiterals.set(original, source)
    markerBindings.set(marker.id, ({ definition: markerDefinitions.length, id: built.definition.id }))
    markerDefinitions.push(built.definition)
    return { svg: built.svg, backendSvg: built.backendSvg, source }
  })
  function buildMarker(marker: RecordedGraphConnectors['markers'][number], original: MarkerDescriptor): BuiltMarker {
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
    const facts: WrittenMarkerElement[] = [], backendLines: string[] | undefined = captureBackend ? [] : undefined
    const line = (tag: 'marker' | 'polygon' | 'circle' | 'line', attrs: readonly Attribute[], indent: string, closed: boolean): string => {
      let svg = '', backendLine = ''
      visitMarkerTagParts(tag, attrs, indent, closed, (part, indentation) => {
        sourceCharacters += part.length; if (!indentation) trimmedCharacters += part.length
        svg += indentation && compact ? '' : part
        if (backendLines) backendLine += part
      }, attr => {
        attr.source(part => { sourceCharacters += part.length; trimmedCharacters += part.length; if (backendLines) backendLine += part })
        const encoded = attr.encoded ?? escapeWrittenAttr(attr.emitted)
        svg += `${attr.name}="${encoded}"`
      })
      backendLines?.push(backendLine)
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

        const ownAttributes = ({ ...MARKER_ELEMENT_ABSENCE, ...(writtenPaint.fill === undefined ? { fill: 'absent' as const } : {}), ...(writtenPaint.stroke === undefined ? { stroke: 'absent' as const } : {}), ...(writtenPaint.strokeWidth === undefined ? { strokeWidth: 'absent' as const } : {}), ...(writtenPaint.strokeLinecap === undefined ? { strokeLinecap: 'absent' as const } : {}), ...(writtenPaint.strokeLinejoin === undefined ? { strokeLinejoin: 'absent' as const } : {}) })
        let observed: WrittenMarkerElement['geometry']
        if (tag === 'polygon') { const points = geometry[0]?.points; if (!points) refuse(); observed = ({ kind: 'polygon', points }) }
        else if (tag === 'circle') observed = ({ kind: 'circle', cx: numbers.cx!, cy: numbers.cy!, r: numbers.r! })
        else observed = ({ kind: 'line', x1: numbers.x1!, y1: numbers.y1!, x2: numbers.x2!, y2: numbers.y2! })
        const svg = line(tag, [...geometry, ...paint], indent, true)
        facts.push(({ geometry: observed, paint: writtenPaint, ownAttributes }))
        return svg
      },
      close(indent) { let svg = '', backendLine = ''; visitMarkerCloseParts(indent, (part, indentation) => { sourceCharacters += part.length; if (!indentation) trimmedCharacters += part.length; svg += indentation && compact ? '' : part; if (backendLines) backendLine += part }); backendLines?.push(backendLine); return svg },
    })
    // Source and required output share these original join events. Source
    // counts retain original whitespace even when final compaction removes it.
    let svg = '', backendSvg = '', backendAt = 0; visitMarkerResourceRosterParts(lines, part => { sourceCharacters += part.length; trimmedCharacters += part.length; svg += compact ? '' : part; if (backendLines) backendSvg += part }, value => { svg += value; if (backendLines) backendSvg += backendLines[backendAt++]! })
    const definition: WrittenMarkerDefinition = ({ id, declaredShape: marker.shape, width: numbers.markerWidth!, height: numbers.markerHeight!, refX: numbers.refX!, refY: numbers.refY!, orient: 'auto', coordinateSpace: 'marker-local', units: ({ ...(marker.units ? { attribute: marker.units } : {}), effective: marker.units ?? 'strokeWidth' }), ownAttributes: MARKER_CONTAINER_ABSENCE, elements: (facts) })
    return { svg, source: { id: marker.id, characters: sourceCharacters, trimmedCharacters, tags: sourceTags }, definition, ...(captureBackend ? { backendSvg } : {}) }
  }
  const sourceShadow = buildShadowDefs(recorded.colors), shadow = sourceShadow.replace('id="bm-shadow"', `id="${resourceId('bm-shadow')}"`)
  const actualShadow = compact ? shadow.trimStart().replace(/\n\s*/g, '') : shadow
  let definitions = '', backendDefinitions = '', definitionCharacters = 0
  const definitionTags: DirectPaintDefinitionTag<SourceMarkerLiteral>[] = []
  visitGraphMarkerDefinitionsParts(resources, sourceShadow ? { source: sourceShadow, actual: actualShadow } : undefined, (part, tag) => {
    definitionCharacters += part.length; definitions += compact && part === '\n' ? '' : part; if (captureBackend) backendDefinitions += part
    if (tag) definitionTags.push(({ name: tag.name, attributeCount: tag.attributes.length, marker: refuse }))
  }, group => visitMarkerResourceRosterParts(group, part => { definitionCharacters += part.length; definitions += compact ? '' : part; if (captureBackend) backendDefinitions += part }, resource => { definitionCharacters += resource.source.characters; definitionTags.push(...resource.source.tags); definitions += resource.svg; if (captureBackend) backendDefinitions += resource.backendSvg! }), value => { definitionCharacters += value.source.length; definitions += value.actual; if (captureBackend) backendDefinitions += value.source })
  const sourceDefinitions: SourceDefinitionsLiteral = ({ characters: definitionCharacters, *tags() {
    yield* definitionTags
    // Only the actual trusted filter fragment is read lexically; no geometry
    // or candidate path is parsed. The original character reservation precedes
    // this same existing start-tag scan.
    if (sourceShadow) for (const tag of scanSvgStartTags(sourceShadow)) yield ({ name: tag.name, attributeCount: tag.attributes.length, marker: refuse })
  } })
  for (const op of recorded.operations) {
    const meta = op.metadata
    backendAttributes = ''
    if (meta.style === 'invisible') { output.push(''); backendOutput?.push(''); observations.push(({ diagnosticId: meta.id, declaredOwner: op.identity, ...(op.sourcePath !== undefined ? { sourcePath: op.sourcePath } : {}), written: false })); continue }
    const pointRefs = new Map<number, number>()
    const point = (index: number, delimiter: ',' | ' '): string => {
      const x = formatSvgNumber(recorded.geometry.points.x[index]!), y = formatSvgNumber(recorded.geometry.points.y[index]!)
      if (!pointRefs.has(index)) pointRefs.set(index, written.appendPoint({ owner: op.identity, role: recorded.geometry.points.role[index]!, x: Number(x), y: Number(y) }))
      return x + delimiter + y
    }
    let value: string, route: Route
    if (op.route.kind === 'polyline') {
      value = op.route.points.map(index => point(index, ',')).join(' ')
      route = ({ kind: 'polyline', points: (op.route.points.map(index => pointRefs.get(index)!)) })
    } else {
      const path = op.route
      value = ''
      visitGraphConnectorPathLiteral(path, (index, delimiter) => { value += point(index, delimiter) }, part => { value += part })
      route = ({ kind: 'path', syntax: path.syntax, start: pointRefs.get(path.start)!, commands: (path.commands.map((command): Command => command.kind === 'line' ? ({ kind: 'line', end: pointRefs.get(command.end)! }) : command.kind === 'quadratic' ? ({ kind: 'quadratic', control: pointRefs.get(command.control)!, end: pointRefs.get(command.end)! }) : ({ kind: 'cubic', control1: pointRefs.get(command.control1)!, control2: pointRefs.get(command.control2)!, end: pointRefs.get(command.end)! }))) })
    }
    if (op.route.kind === 'path' && value.length > SCENE_VALIDATION_LIMITS.maxTextLength) outsideOriginalLimits.push(({ kind: 'path-data-length', operation: observations.length, characters: value.length, maximum: SCENE_VALIDATION_LIMITS.maxTextLength }))
    const className = ['edge', ...meta.classNames].join(' ')
    let svg = `<${op.route.kind}` + attribute('class', className) + attribute('data-style', meta.style) + attribute('data-arrow-start', String(meta.hasArrowStart)) + attribute('data-arrow-end', String(meta.hasArrowEnd))
    if (meta.hasArrowStart) svg += attribute('data-marker-start', meta.startMarker!)
    if (meta.hasArrowEnd) svg += attribute('data-marker-end', meta.endMarker!)
    if (meta.label) svg += attribute('data-label', meta.label)
    if (meta.curve) svg += attribute('data-curve', meta.curve)
    if (meta.animation) svg += attribute('data-animate', 'true') + attribute('data-animation', meta.animation)
    svg += attribute(op.route.kind === 'path' ? 'd' : 'points', value) + attribute('fill', 'none') + attribute('stroke', op.stroke!.color) + attribute('stroke-width', op.stroke!.width)
    if (op.stroke!.dash) svg += attribute('stroke-dasharray', op.stroke!.dash)
    const binding = (sourceId: string): WrittenMarkerBinding => {
      const value = markerBindings.get(sourceId)
      if (!value) throw new TypeError('Connector marker has no emitted definition')
      return value
    }
    const markerStartBinding = op.markerStart ? binding(op.markerStart) : undefined, markerEndBinding = op.markerEnd ? binding(op.markerEnd) : undefined
    if (markerStartBinding) svg += attribute('marker-start', `url(#${markerStartBinding.id})`, `url(#${op.markerStart})`)
    if (markerEndBinding) svg += attribute('marker-end', `url(#${markerEndBinding.id})`, `url(#${op.markerEnd})`)
    svg += attribute('data-relationship', 'flowchart-edge') + attribute('data-direction', meta.direction) + attribute('data-id', meta.publicId) + attribute('data-role', 'edge') + attribute('data-from', meta.from) + attribute('data-to', meta.to)
    const accessibility = relationAccessibility({ id: meta.publicId, role: 'edge', from: meta.from, to: meta.to }, meta.accessibleLabel, meta.direction)!
    svg += attribute('role', accessibility.role) + attribute('aria-roledescription', accessibility.roleDescription) + attribute('aria-label', accessibility.label) + ' />'
    output.push(svg)
    backendOutput?.push(`<${op.route.kind}${backendAttributes} />`)
    const width = formatSvgNumericAttribute('stroke-width', op.stroke!.width), color = strokeColor
    observations.push(({ diagnosticId: meta.id, declaredOwner: op.identity, ...(op.sourcePath !== undefined ? { sourcePath: op.sourcePath } : {}), written: true, ...(op.route.kind === 'path' ? { pathData: formatSvgNumericAttribute('d', value) } : {}), className, fill: 'none', ownAttributes: CONNECTOR_OWN_ABSENCE, publicIdentity: ({ id: meta.publicId, role: 'edge', from: meta.from, to: meta.to }), route, stroke: ({ color, width, numericWidth: cssPixelLength(width)!, ...(op.stroke!.dash ? { dash: formatSvgNumericAttribute('stroke-dasharray', op.stroke!.dash) } : {}) }), ...(markerStartBinding ? { markerStart: markerStartBinding.id, markerStartBinding } : {}), ...(markerEndBinding ? { markerEnd: markerEndBinding.id, markerEndBinding } : {}) }))
  }
  for (const op of recorded.noteLeaders) {
    backendAttributes = ''
    const view = recorded.geometry, start = view.paths.pointStart[op.path], count = view.paths.pointCount[op.path]
    if (start === undefined || count === undefined || count < 2 || view.paths.owner[op.path] !== op.owner || recorded.identities[op.owner]?.role !== 'note' || recorded.identities[op.identity]?.id !== op.id) throw new TypeError('Invalid actual note-owned leader')
    const points: string[] = [], refs: number[] = []
    for (let at = start; at < start + count; at++) {
      const x = formatSvgNumber(view.points.x[at]!), y = formatSvgNumber(view.points.y[at]!)
      points.push(x + ',' + y); refs.push(written.appendPoint({ owner: op.owner, role: 'route', x: Number(x), y: Number(y) }))
    }
    let svg = '<polyline' + attribute('class', 'state-note-connector') + attribute('points', points.join(' ')) + attribute('fill', 'none') + attribute('stroke', op.paint.stroke) + attribute('stroke-width', op.paint.strokeWidth) + attribute('stroke-dasharray', op.paint.strokeDasharray)
    svg += attribute('data-relationship', 'edge') + attribute('data-direction', op.from === op.to ? 'self' : 'undirected') + attribute('data-id', op.id) + attribute('data-role', 'edge') + attribute('data-from', op.from) + attribute('data-to', op.to)
    const accessibility = relationAccessibility({ id: op.id, role: 'edge', from: op.from, to: op.to })!
    svg += attribute('role', accessibility.role) + attribute('aria-roledescription', accessibility.roleDescription) + attribute('aria-label', accessibility.label) + ' />'
    output.push(svg)
    backendOutput?.push(`<polyline${backendAttributes} />`)
    const width = formatSvgNumericAttribute('stroke-width', op.paint.strokeWidth), color = strokeColor
    observations.push(({ diagnosticId: op.id, sourceKind: 'state-note-leader', declaredOwner: op.owner, targetOwner: op.targetOwner, targetKind: op.targetKind, sourcePath: op.path, written: true, className: 'state-note-connector', fill: 'none', ownAttributes: CONNECTOR_OWN_ABSENCE, publicIdentity: ({ id: op.id, role: 'edge', from: op.from, to: op.to }), route: ({ kind: 'polyline', points: (refs) }), stroke: ({ color, width, numericWidth: cssPixelLength(width)!, dash: '4 3' }) }))
  }
  const labelLeaves = recorded.labelList ? writeLeaves(recorded.labelList, final ? recorded.colors : undefined, captureBackend, commonColors) : undefined
  const backendLabels: string[] | undefined = captureBackend ? [] : undefined
  const labels = recorded.labelGroups.map(group => {
    let pending = `<g class="edge-label" data-from="${escapeWrittenAttr(group.from)}" data-to="${escapeWrittenAttr(group.to)}" data-label="${escapeWrittenAttr(sanitizeDisplayLines(group.label))}">`
    let backendLabel = captureBackend ? pending : ''
    const chunks: string[] = [], structural = (value: string): string => compact ? value.replace(/>\s*\r?\n\s*</g, '><') : value
    for (let index = group.first; index < group.first + group.count; index++) {
      const value = indentLines(labelLeaves!.leaves[index]!, 2).slice(2)
      pending += '\n  '
      if (captureBackend) backendLabel += '\n  ' + indentLines(labelLeaves!.backendLeaves![index]!, 2).slice(2)
      if (recorded.labelList!.operations[index]!.kind === 'prepared-text') { chunks.push(structural(pending), value); pending = '' }
      else pending += value
    }
    pending += '\n</g>'
    chunks.push(structural(pending))
    backendLabels?.push(backendLabel + '\n</g>')
    return chunks.join('')
  })
  const result: WrittenGraphConnectors = ({ ...(backendOutput ? { backend: { definitions: backendDefinitions, connectors: backendOutput, labels: backendLabels! } } : {}), emission: { kind: 'components' as const, recorded, definitions: sourceDefinitions, markerLiterals, emission: {}, outsideOriginalLimits }, definitions, connectors: (output), labels: (labels), ...(labelLeaves ? { labelLeaves } : {}), labelGroups: recorded.labelGroups, source: ({ identity: recorded.geometry.identity, revision: recorded.geometry.revision }), observation: ({ boundary: final ? 'final' : 'backend', markerDefinitions: (markerDefinitions), geometry: written, operations: (observations), resourceIds: ([...recorded.markers.map(marker => resourceId(marker.id)), ...(shadow ? [resourceId('bm-shadow')] : [])]) }), limitations: (['Connector leaves, typed marker definitions and optionally selected visual companion-label groups; no graph document shell, node/group surfaces or public output selection.', 'Written route commands retain actual formatted endpoints and separate off-curve controls. No curve/marker ink, CSS visibility, glyph, viewport or whole-output security certification is claimed.']) })
  return result
}
