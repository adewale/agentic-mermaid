import { decodeXML } from 'entities'
import type { Command, Route, RecordedGraphConnectors, WrittenMarkerBinding, WrittenGraphConnectors, SourceOriginalLimit } from './graph-records.ts'
import { visitGraphConnectorPathLiteral } from './connector-literal.ts'
import { escapeAttr } from '../../multiline-utils.ts'
import { relationAccessibility } from '../../scene/accessibility.ts'
import { SCENE_VALIDATION_LIMITS } from '../../scene/scene-validation-core.ts'
import { indentLines } from '../../scene/serialization.ts'
import { escapeWrittenAttr, writeLeaves } from './leaves.ts'
import { sanitizeDisplayLines } from '../../shared/text-controls.ts'
import { safeCssPaint } from '../../shared/css-color.ts'
import { formatSvgNumber, formatSvgNumericAttribute } from '../../shared/svg-number.ts'
import { createCommonPaletteCssResolver } from '../../theme.ts'
import { createGeometrySlab } from '../core/slab.ts'
import { refuse } from './graph-presentation.ts'
import { writeMarkerDefinitions } from './marker-definitions.ts'


export function writeGraphConnectors(recorded: RecordedGraphConnectors, options: Readonly<{ idPrefix?: string; compact?: boolean; boundary?: 'backend' | 'final' }> = {}, commonColors?: ReturnType<typeof createCommonPaletteCssResolver>): WrittenGraphConnectors {
  if (Object.keys(options).some(key => !['idPrefix', 'compact', 'boundary'].includes(key))) refuse()
  const prefix = options.idPrefix ?? '', compact = options.compact ?? false, final = options.boundary !== 'backend'
  if (options.boundary !== undefined && options.boundary !== 'backend' && options.boundary !== 'final') refuse()
  if (typeof prefix !== 'string' || prefix && !/^[A-Za-z0-9_.:-]+$/.test(prefix) || typeof compact !== 'boolean') refuse()
  const resourceId = (id: string): string => id.startsWith(prefix) ? id : prefix + id
  const colors = commonColors ?? createCommonPaletteCssResolver(recorded.colors), output: string[] = []
  let strokeColor = ''
  const written = createGeometrySlab('raw-pixel', recorded.geometry.identities)
  const observations: Array<WrittenGraphConnectors['observation']['operations'][number]> = []
  const attributeValue = (name: string, value: string | number): string => {
    if (final && (name === 'fill' || name === 'stroke')) { value = colors.attribute(String(value)) ?? value; if (safeCssPaint(String(value)) === undefined) refuse() }
    return typeof value === 'number' ? formatSvgNumber(value) : formatSvgNumericAttribute(name, value)
  }
  const attribute = (name: string, value: string | number): string => {
    const color = final && commonColors && (name === 'fill' || name === 'stroke') ? commonColors.css(escapeAttr(String(value))) : undefined
    const text = color === undefined ? attributeValue(name, value) : decodeXML(color)
    if (color !== undefined && safeCssPaint(text) === undefined) refuse()
    const encoded = color ?? escapeWrittenAttr(text)
    if (name === 'stroke') strokeColor = text
    return ` ${name}="${encoded}"`
  }
  const outsideOriginalLimits: SourceOriginalLimit[] = []
  const marked = writeMarkerDefinitions(recorded.markers, recorded.data.resources, recorded.colors, { prefix, compact, final }, commonColors)
  const { markerDefinitions, markerBindings, markerLiterals, source: sourceDefinitions, svg: definitions } = marked
  for (const op of recorded.operations) {
    const meta = op.metadata
    if (meta.style === 'invisible') { output.push(''); observations.push({ written: false }); continue }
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
    if (markerStartBinding) svg += attribute('marker-start', `url(#${markerStartBinding.id})`)
    if (markerEndBinding) svg += attribute('marker-end', `url(#${markerEndBinding.id})`)
    svg += attribute('data-relationship', 'flowchart-edge') + attribute('data-direction', meta.direction) + attribute('data-id', meta.publicId) + attribute('data-role', 'edge') + attribute('data-from', meta.from) + attribute('data-to', meta.to)
    const accessibility = relationAccessibility({ id: meta.publicId, role: 'edge', from: meta.from, to: meta.to }, meta.accessibleLabel, meta.direction)!
    svg += attribute('role', accessibility.role) + attribute('aria-roledescription', accessibility.roleDescription) + attribute('aria-label', accessibility.label) + ' />'
    output.push(svg)
    const width = formatSvgNumericAttribute('stroke-width', op.stroke!.width), color = strokeColor
    observations.push(({ written: true, ...(op.route.kind === 'path' ? { pathData: formatSvgNumericAttribute('d', value) } : {}), route, stroke: ({ color, width, ...(op.stroke!.dash ? { dash: formatSvgNumericAttribute('stroke-dasharray', op.stroke!.dash) } : {}) }), ...(markerStartBinding ? { markerStart: markerStartBinding.id, markerStartBinding } : {}), ...(markerEndBinding ? { markerEnd: markerEndBinding.id, markerEndBinding } : {}) }))
  }
  for (const op of recorded.noteLeaders) {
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
    const width = formatSvgNumericAttribute('stroke-width', op.paint.strokeWidth), color = strokeColor
    observations.push(({ written: true, route: ({ kind: 'polyline', points: (refs) }), stroke: ({ color, width, dash: '4 3' }) }))
  }
  const labelLeaves = recorded.labelList ? writeLeaves(recorded.labelList, final ? recorded.colors : undefined, commonColors) : undefined
  const labels = recorded.labelGroups.map(group => {
    let pending = `<g class="edge-label" data-from="${escapeWrittenAttr(group.from)}" data-to="${escapeWrittenAttr(group.to)}" data-label="${escapeWrittenAttr(sanitizeDisplayLines(group.label))}">`
    const chunks: string[] = [], structural = (value: string): string => compact ? value.replace(/>\s*\r?\n\s*</g, '><') : value
    for (let index = group.first; index < group.first + group.count; index++) {
      const value = indentLines(labelLeaves!.leaves[index]!, 2).slice(2)
      pending += '\n  '
      if (recorded.labelList!.operations[index]!.kind === 'prepared-text') { chunks.push(structural(pending), value); pending = '' }
      else pending += value
    }
    pending += '\n</g>'
    chunks.push(structural(pending))
    return chunks.join('')
  })
  const result: WrittenGraphConnectors = ({ emission: { kind: 'components' as const, recorded, definitions: sourceDefinitions, markerLiterals, emission: {}, outsideOriginalLimits }, definitions, connectors: (output), labels: (labels), ...(labelLeaves ? { labelLeaves } : {}), labelGroups: recorded.labelGroups, observation: ({ markerDefinitions: (markerDefinitions), geometry: written, operations: (observations), resourceIds: ([...recorded.markers.map(marker => resourceId(marker.id)), ...(marked.shadowId ? [marked.shadowId] : [])]) }) })
  return result
}
