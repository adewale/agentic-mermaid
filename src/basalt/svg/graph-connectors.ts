import { escapeAttr, escapeDisplayAttr } from '../../multiline-utils.ts'
import { lowerGraphConnectorDrawing } from '../../renderer.ts'
import { relationAccessibility } from '../../scene/accessibility.ts'
import type { DrawingFactory, GraphConnectorRecipe, GraphEdgeLabelGroupRecipe, GraphMarkerDefinitionsRecipe } from '../../scene/drawing.ts'
import type { MarkerDescriptor, MarkPaint } from '../../scene/ir.ts'
import { indentLines } from '../../scene/serialization.ts'
import type { PixelTextBlock } from '../../shared/prepared-text.ts'
import { rectangleFromSize } from '../../shared/rectangle.ts'
import { createLeafPaintList, writeLeaves, type LeafOperation, type LeafPaintList, type WrittenLeaves } from './leaves.ts'
import { cssPixelLength } from '../../shared/css-pixel-length.ts'
import { safeCssPaint } from '../../shared/css-color.ts'
import { formatSvgNumber, formatSvgNumericAttribute } from '../../shared/svg-number.ts'
import { xmlCarriableText } from '../../shared/text-controls.ts'
import { buildShadowDefs, createCommonPaletteCssResolver, type DiagramColors } from '../../theme.ts'
import type { PositionedGraph, RenderContext } from '../../types.ts'
import type { GeometryView } from '../core/geometry.ts'
import { createIdentityTable } from '../core/ids.ts'
import { createGeometrySlab } from '../core/slab.ts'
import type { IdentityEntry } from '../core/tables.ts'
import { captureCommonHeader } from './common-header.ts'

type Command = Readonly<{ kind: 'line'; end: number }> | Readonly<{ kind: 'quadratic'; control: number; end: number }> | Readonly<{ kind: 'cubic'; control1: number; control2: number; end: number }>
type Route = Readonly<{ kind: 'polyline'; points: readonly number[] }> | Readonly<{ kind: 'path'; syntax: 'rounded' | 'cubic'; start: number; commands: readonly Command[] }>
type Metadata = Omit<GraphConnectorRecipe, 'geometry' | 'stroke' | 'markers' | 'classNames'> & { readonly classNames: readonly string[] }
interface Operation { readonly identity: number; readonly metadata: Metadata; readonly route: Route; readonly stroke?: GraphConnectorRecipe['stroke']; readonly markerStart?: string; readonly markerEnd?: string }
type MarkerGeometry = Readonly<{ kind: 'polygon'; points: readonly Readonly<{ x: number; y: number }>[] }> | Readonly<{ kind: 'circle'; cx: number; cy: number; r: number }> | Readonly<{ kind: 'compound'; lines: readonly Readonly<{ x1: number; y1: number; x2: number; y2: number }>[] }>
interface Marker { readonly id: string; readonly width: number; readonly height: number; readonly refX: number; readonly refY: number; readonly units?: 'strokeWidth' | 'userSpaceOnUse'; readonly geometry: MarkerGeometry; readonly paint: Readonly<MarkPaint> }
type ConnectorToken = Readonly<{ kind: 'connector'; index: number }>
type LabelToken = { kind: 'shape'; fields: Parameters<DrawingFactory<never>['shape']>[0] } | { kind: 'text'; fields: Parameters<DrawingFactory<never>['text']>[0] }
interface LabelGroup {
  /** Source diagnostic ownership, not DOM identity: edge-label emits neither data-id nor data-role. */
  readonly owner: number
  readonly id: string
  readonly connectorSceneId: string
  /** Source join to the actual connector selection, not the label's DOM id. */
  readonly connectorPublicId: string
  readonly from: string
  readonly to: string
  readonly label: string
  readonly first: number
  readonly count: number
}
export interface RecordedGraphConnectors {
  readonly geometry: GeometryView<'raw-pixel'>
  readonly identities: readonly IdentityEntry[]
  readonly operations: readonly Operation[]
  readonly markers: readonly Marker[]
  readonly colors: Readonly<DiagramColors>
  readonly labelList?: LeafPaintList<'raw-pixel'>
  readonly labelGroups: readonly LabelGroup[]
}
export interface WrittenGraphConnectors {
  readonly definitions: string
  readonly connectors: readonly string[]
  /** Companion groups follow all connector leaves, matching current paint order. */
  readonly labels: readonly string[]
  readonly labelLeaves?: WrittenLeaves
  readonly labelGroups: readonly LabelGroup[]
  readonly source: Readonly<{ identity: symbol; revision: number }>
  readonly observation: Readonly<{
    geometry: GeometryView<'raw-pixel'>
    operations: readonly Readonly<{ diagnosticId: string; declaredOwner: number; written: boolean; publicIdentity?: Readonly<{ id: string; role: 'edge'; from: string; to: string }>; route?: Route; stroke?: Readonly<{ color: string; width: string; numericWidth: number; dash?: string }>; markerStart?: string; markerEnd?: string }>[]
    resourceIds: readonly string[]
  }>
  readonly limitations: readonly string[]
}
const owned = new WeakSet<object>()
function refuse(): never { throw new TypeError('Unsupported graph connector or marker presentation') }
function only(value: object, keys: readonly string[]): void { if (Object.keys(value).some(key => !keys.includes(key))) refuse() }
function text(value: string): string { if (typeof value !== 'string' || xmlCarriableText(value) !== value) refuse(); return value }
function finite(value: number, nonnegative = false): number { if (!Number.isFinite(value) || nonnegative && value < 0) refuse(); return value }
function paint(input: MarkPaint): Readonly<MarkPaint> {
  only(input, ['fill', 'stroke', 'strokeWidth', 'strokeLinecap', 'strokeLinejoin'])
  for (const color of [input.fill, input.stroke]) if (color !== undefined && safeCssPaint(color) === undefined) refuse()
  if (input.strokeWidth !== undefined && (cssPixelLength(input.strokeWidth) === undefined || cssPixelLength(input.strokeWidth)! < 0)) refuse()
  if (input.strokeLinecap !== undefined && input.strokeLinecap !== 'round') refuse()
  if (input.strokeLinejoin !== undefined && input.strokeLinejoin !== 'round') refuse()
  return Object.freeze({ ...input })
}
function captureMarker(marker: MarkerDescriptor): Marker {
  only(marker, ['id', 'shape', 'size', 'ref', 'geometry', 'paint', 'units', 'orient'])
  if (!marker.size || !marker.ref || !marker.geometry || marker.orient !== 'auto') refuse()
  only(marker.size, ['width', 'height']); only(marker.ref, ['x', 'y'])
  const width = finite(marker.size.width, true), height = finite(marker.size.height, true)
  if (!width || !height || marker.units !== undefined && marker.units !== 'strokeWidth' && marker.units !== 'userSpaceOnUse') refuse()
  const geometry = marker.geometry
  let captured: MarkerGeometry
  if (marker.shape === 'arrow' && geometry.kind === 'polygon') {
    only(geometry, ['kind', 'points'])
    if (geometry.points.length !== 3) refuse()
    captured = Object.freeze({ kind: 'polygon', points: Object.freeze(geometry.points.map(point => { only(point, ['x', 'y']); return Object.freeze({ x: finite(point.x), y: finite(point.y) }) })) })
  } else if (marker.shape === 'circle' && geometry.kind === 'circle') {
    only(geometry, ['kind', 'cx', 'cy', 'r'])
    captured = Object.freeze({ kind: 'circle', cx: finite(geometry.cx), cy: finite(geometry.cy), r: finite(geometry.r, true) })
  } else if (marker.shape === 'cross' && geometry.kind === 'compound') {
    only(geometry, ['kind', 'children'])
    if (geometry.children.length !== 2) refuse()
    captured = Object.freeze({ kind: 'compound', lines: Object.freeze(geometry.children.map(line => {
      if (line.kind !== 'line') refuse()
      only(line, ['kind', 'x1', 'y1', 'x2', 'y2'])
      return Object.freeze({ x1: finite(line.x1), y1: finite(line.y1), x2: finite(line.x2), y2: finite(line.y2) })
    })) })
  } else refuse()
  return Object.freeze({ id: text(marker.id), width, height, refX: finite(marker.ref.x), refY: finite(marker.ref.y), ...(marker.units ? { units: marker.units } : {}), geometry: captured, paint: paint(marker.paint ?? {}) })
}

/** Record the actual shared final-order graph edge loop. This consumer requests
 * exact commands at their producer, never interprets d or flattened samples.
 * Optional companion labels invoke the same later halo/pill/text producer.
 */
export function recordGraphConnectors(context: RenderContext<PositionedGraph>, source: string, options: Readonly<{ visualLabels: boolean }>): RecordedGraphConnectors {
  only(options, ['visualLabels'])
  if (typeof options.visualLabels !== 'boolean') throw new TypeError('Graph connector visual-label selection must be explicit')
  const identities = createIdentityTable(source), slab = createGeometrySlab('raw-pixel', identities)
  const endpointRoles = new Map<string, 'node' | 'group'>(context.positioned.nodes.map(node => [node.id, 'node']))
  const visitGroups = (groups: PositionedGraph['groups']): void => { for (const group of groups) { endpointRoles.set(group.id, 'group'); visitGroups(group.children) } }
  visitGroups(context.positioned.groups)
  const labelGroups: LabelGroup[] = [], labelOperations: LeafOperation[] = [], texts: PixelTextBlock[] = []
  const connectorTokens = new WeakMap<ConnectorToken, Operation>()
  const operations: Operation[] = [], markers: Marker[] = [], originalMarkers = new Map<string, MarkerDescriptor>()
  let colors: Readonly<DiagramColors> | undefined
  const point = (value: { x: number; y: number }, owner: number, control = false): number => slab.appendPoint({ owner, role: control ? 'curve-control' : 'route', x: value.x, y: value.y })
  const definitions = (recipe: GraphMarkerDefinitionsRecipe): null => {
    if (colors) refuse()
    only(recipe, ['id', 'markerResources', 'colors'])
    if (recipe.id !== 'defs') refuse()
    colors = captureCommonHeader({ id: 'prelude', width: context.positioned.width, height: context.positioned.height, colors: recipe.colors, font: recipe.colors.font ?? 'Inter', transparent: context.resolved.renderOptions.transparent ?? false, hasMonoFont: false }).colors
    for (const resource of recipe.markerResources) {
      if (originalMarkers.has(resource.id)) refuse()
      markers.push(captureMarker(resource)); originalMarkers.set(resource.id, resource)
    }
    return null
  }
  const connector = (recipe: GraphConnectorRecipe): ConnectorToken => {
    only(recipe, ['id', 'publicId', 'from', 'to', 'direction', 'style', 'classNames', 'hasArrowStart', 'hasArrowEnd', 'startMarker', 'endMarker', 'label', 'accessibleLabel', 'curve', 'animation', 'geometry', 'stroke', 'markers'])
    for (const value of [recipe.id, recipe.publicId, recipe.from, recipe.to, recipe.label, recipe.accessibleLabel, recipe.curve, recipe.animation]) if (value !== undefined) text(value)
    if (!['solid', 'dotted', 'thick', 'invisible'].includes(recipe.style) || !['forward', 'reverse', 'bidirectional', 'undirected', 'self'].includes(recipe.direction)) refuse()
    for (const className of recipe.classNames) if (!/^[A-Za-z0-9_-]+$/.test(className)) refuse()
    const from = identities.intern({ id: recipe.from, role: endpointRoles.get(recipe.from) ?? 'node' }), to = identities.intern({ id: recipe.to, role: endpointRoles.get(recipe.to) ?? 'node' })
    const identity = identities.intern({ id: recipe.publicId, role: 'edge', from, to, ...(recipe.classNames.length ? { classNames: recipe.classNames } : {}) })
    const { geometry, stroke, markers: resources, ...metadata } = recipe
    let route: Route
    if (geometry.kind === 'polyline') {
      only(geometry, ['kind', 'points'])
      route = Object.freeze({ kind: 'polyline', points: Object.freeze(geometry.points.map(p => point(p, identity))) })
    } else if (geometry.kind === 'path') {
      only(geometry, ['kind', 'commands']); only(geometry.commands, ['syntax', 'start', 'segments'])
      const commands = geometry.commands
      if (commands.syntax !== 'rounded' && commands.syntax !== 'cubic') refuse()
      const start = point(commands.start, identity)
      const recorded = commands.segments.map((segment): Command => {
        if (segment.kind === 'line' && commands.syntax === 'rounded') { only(segment, ['kind', 'end']); return Object.freeze({ kind: 'line', end: point(segment.end, identity) }) }
        if (segment.kind === 'quadratic' && commands.syntax === 'rounded') { only(segment, ['kind', 'control', 'end']); return Object.freeze({ kind: 'quadratic', control: point(segment.control, identity, true), end: point(segment.end, identity) }) }
        if (segment.kind === 'cubic' && commands.syntax === 'cubic') { only(segment, ['kind', 'control1', 'control2', 'end']); return Object.freeze({ kind: 'cubic', control1: point(segment.control1, identity, true), control2: point(segment.control2, identity, true), end: point(segment.end, identity) }) }
        return refuse()
      })
      route = Object.freeze({ kind: 'path', syntax: commands.syntax, start, commands: Object.freeze(recorded) })
    } else return refuse()
    if (stroke) {
      only(stroke, ['color', 'width', 'dash'])
      if (safeCssPaint(stroke.color) === undefined || cssPixelLength(stroke.width) === undefined || cssPixelLength(stroke.width)! < 0) refuse()
      if (stroke.dash !== undefined && !/^(?:4 4|8 4)$/.test(stroke.dash)) refuse()
    }
    if (recipe.style === 'invisible' ? stroke !== undefined || resources !== undefined : !stroke) refuse()
    if (resources) only(resources, ['start', 'end'])
    for (const marker of [resources?.start, resources?.end]) if (marker && originalMarkers.get(marker.id) !== marker) throw new TypeError('Connector marker does not belong to its definitions')
    operations.push(Object.freeze({ identity, metadata: Object.freeze({ ...metadata, classNames: Object.freeze([...metadata.classNames]) }), route, ...(stroke ? { stroke: Object.freeze({ ...stroke }) } : {}), ...(resources?.start ? { markerStart: resources.start.id } : {}), ...(resources?.end ? { markerEnd: resources.end.id } : {}) }))
    const token = Object.freeze({ kind: 'connector' as const, index: operations.length - 1 })
    connectorTokens.set(token, operations.at(-1)!)
    return token
  }
  const labelGroup = (recipe: GraphEdgeLabelGroupRecipe<LabelToken | ConnectorToken | null>): null => {
    only(recipe, ['id', 'connectorSceneId', 'connector', 'from', 'to', 'label', 'children'])
    for (const value of [recipe.id, recipe.connectorSceneId, recipe.from, recipe.to, recipe.label]) text(value)
    const connectorOp = recipe.connector?.kind === 'connector' ? connectorTokens.get(recipe.connector) : undefined
    if (!connectorOp || connectorOp.metadata.id !== recipe.connectorSceneId || connectorOp.metadata.from !== recipe.from || connectorOp.metadata.to !== recipe.to) throw new TypeError('Companion label does not belong to this connector drawing')
    const from = identities.find(recipe.from, endpointRoles.get(recipe.from) ?? 'node')!, to = identities.find(recipe.to, endpointRoles.get(recipe.to) ?? 'node')!
    const owner = identities.intern({ id: recipe.id, role: 'edge-label', from, to, classNames: ['edge-label'] })
    const first = labelOperations.length
    for (const child of recipe.children) {
      if (child.indent !== 2 || !child.node || child.node.kind === 'connector') refuse()
      const token = child.node, fields = token.fields
      for (const field of ['owner', 'visibility', 'conditionalPaint', 'surfaceFragment', 'solidFill', 'overlapGroup', 'channels', 'transform', 'childPaints']) if ((fields as unknown as Record<string, unknown>)[field] !== undefined) refuse()
      const attributes = fields.attributes
      if (attributes) only(attributes, ['className'])
      if (fields.identity !== undefined) refuse()
      const identity = identities.intern({ id: fields.id, role: fields.role, parent: owner })
      const base = { owner, identity, diagnosticIdentity: { id: fields.id, role: fields.role }, ...(attributes?.className ? { className: attributes.className } : {}), paint: fields.paint }
      if (token.kind === 'shape') {
        const geometry = token.fields.geometry
        if (geometry.kind !== 'rect') refuse()
        only(geometry, ['kind', 'x', 'y', 'width', 'height', 'rx', 'ry'])
        const index = slab.appendBox({ owner, role: 'label', ...rectangleFromSize(geometry.x, geometry.y, geometry.width, geometry.height) })
        labelOperations.push({ ...base, kind: 'rect', primitive: { kind: 'box', index }, ...(geometry.rx !== undefined ? { rx: geometry.rx } : {}), ...(geometry.ry !== undefined ? { ry: geometry.ry } : {}) })
      } else {
        const fields = token.fields, block = fields.block
        for (const field of ['pageFill', 'baselineShift', 'dominantBaseline', 'fontStyle', 'textDecoration', 'spans']) if ((fields as unknown as Record<string, unknown>)[field] !== undefined) refuse()
        if (!block) refuse()
        for (const key of ['fontSize', 'fontWeight', 'letterSpacing'] as const) if (fields[key] !== undefined && fields[key] !== block[key]) refuse()
        const index = slab.appendPoint({ owner, role: 'text-anchor', x: fields.x, y: fields.y })
        labelOperations.push({ ...base, kind: 'prepared-text', primitive: { kind: 'point', index }, text: texts.length, anchor: fields.anchor })
        texts.push(block)
      }
    }
    labelGroups.push(Object.freeze({ owner, id: recipe.id, connectorSceneId: recipe.connectorSceneId, connectorPublicId: connectorOp.metadata.publicId, from: recipe.from, to: recipe.to, label: recipe.label, first, count: labelOperations.length - first }))
    return null
  }
  const factory: DrawingFactory<LabelToken | ConnectorToken | null> = { graphMarkerDefinitions: definitions, graphConnector: connector, graphEdgeLabelGroup: labelGroup,
    shape: fields => ({ kind: 'shape', fields }), text: fields => ({ kind: 'text', fields }),
    connector: refuse, group: refuse, pathArtwork: refuse, documentOpen: refuse, documentContent: refuse, documentText: refuse, definitions: refuse, documentClose: refuse }
  lowerGraphConnectorDrawing(factory, context, { visualLabels: options.visualLabels })
  if (!colors) refuse()
  const labelList = options.visualLabels ? createLeafPaintList(slab, identities, texts, labelOperations) : undefined
  const result = Object.freeze({ geometry: labelList?.geometry ?? slab.snapshot(), identities: labelList?.identities ?? Object.freeze([...identities.entries]), operations: Object.freeze(operations), markers: Object.freeze(markers), colors, ...(labelList ? { labelList } : {}), labelGroups: Object.freeze(labelGroups) })
  owned.add(result)
  return result
}

/** Independent typed connector + marker emission. No Scene construction, raw d
 * admission, SVG reparsing or old whole-document finishing is used. */
export function writeGraphConnectors(recorded: RecordedGraphConnectors, options: Readonly<{ idPrefix?: string; compact?: boolean }> = {}): WrittenGraphConnectors {
  if (!owned.has(recorded)) throw new TypeError('Graph connector writer requires its recorded drawing')
  only(options, ['idPrefix', 'compact'])
  const prefix = options.idPrefix ?? '', compact = options.compact ?? false
  if (typeof prefix !== 'string' || prefix && !/^[A-Za-z0-9_.:-]+$/.test(prefix) || typeof compact !== 'boolean') refuse()
  const resourceId = (id: string): string => id.startsWith(prefix) ? id : prefix + id
  const colors = createCommonPaletteCssResolver(recorded.colors), output: string[] = []
  const identities = { source: '', entries: recorded.identities, find: () => undefined, intern: (): never => { throw new Error('Written connector identities are fixed') } }
  const written = createGeometrySlab('raw-pixel', identities)
  const observations: Array<WrittenGraphConnectors['observation']['operations'][number]> = []
  const attribute = (name: string, value: string | number): string => {
    if (name === 'fill' || name === 'stroke') { value = colors.attribute(String(value)) ?? value; if (safeCssPaint(String(value)) === undefined) refuse() }
    return ` ${name}="${escapeAttr(typeof value === 'number' ? formatSvgNumber(value) : formatSvgNumericAttribute(name, value))}"`
  }
  const markerPaint = (value: Readonly<MarkPaint>): string => (value.fill !== undefined ? attribute('fill', value.fill) : '') + (value.stroke !== undefined ? attribute('stroke', value.stroke) : '') + (value.strokeWidth !== undefined ? attribute('stroke-width', value.strokeWidth) : '') + (value.strokeLinecap !== undefined ? attribute('stroke-linecap', value.strokeLinecap) : '') + (value.strokeLinejoin !== undefined ? attribute('stroke-linejoin', value.strokeLinejoin) : '')
  const newline = compact ? '' : '\n', outer = compact ? '' : '  ', inner = compact ? '' : '    '
  const resources = recorded.markers.map(marker => {
    let open = `${outer}<marker` + attribute('id', resourceId(marker.id)) + attribute('markerWidth', marker.width) + attribute('markerHeight', marker.height) + attribute('refX', marker.refX) + attribute('refY', marker.refY) + attribute('orient', 'auto')
    if (marker.units) open += attribute('markerUnits', marker.units)
    const geometry = marker.geometry, paint = markerPaint(marker.paint)
    const elements: string[] = []
    if (geometry.kind === 'polygon') elements.push(`${inner}<polygon` + attribute('points', geometry.points.map(p => `${formatSvgNumber(p.x)} ${formatSvgNumber(p.y)}`).join(', ')) + paint + ' />')
    else if (geometry.kind === 'circle') elements.push(`${inner}<circle` + attribute('cx', geometry.cx) + attribute('cy', geometry.cy) + attribute('r', geometry.r) + paint + ' />')
    else for (const line of geometry.lines) elements.push(`${inner}<line` + attribute('x1', line.x1) + attribute('y1', line.y1) + attribute('x2', line.x2) + attribute('y2', line.y2) + paint + ' />')
    return [open + '>', ...elements, `${outer}</marker>`].join(newline)
  })
  const shadow = buildShadowDefs(recorded.colors).replace('id="bm-shadow"', `id="${resourceId('bm-shadow')}"`)
  const definitions = ['<defs>', ...resources, ...(shadow ? [compact ? shadow.trimStart().replace(/\n\s*/g, '') : shadow] : []), '</defs>'].join(newline)
  for (const op of recorded.operations) {
    const meta = op.metadata
    if (meta.style === 'invisible') { output.push(''); observations.push(Object.freeze({ diagnosticId: meta.id, declaredOwner: op.identity, written: false })); continue }
    const pointRefs = new Map<number, number>()
    const point = (index: number, delimiter: ',' | ' '): string => {
      const x = formatSvgNumber(recorded.geometry.points.x[index]!), y = formatSvgNumber(recorded.geometry.points.y[index]!)
      if (!pointRefs.has(index)) pointRefs.set(index, written.appendPoint({ owner: op.identity, role: recorded.geometry.points.role[index]!, x: Number(x), y: Number(y) }))
      return x + delimiter + y
    }
    let value: string, route: Route
    if (op.route.kind === 'polyline') {
      value = op.route.points.map(index => point(index, ',')).join(' ')
      route = Object.freeze({ kind: 'polyline', points: Object.freeze(op.route.points.map(index => pointRefs.get(index)!)) })
    } else {
      const path = op.route
      value = (path.syntax === 'cubic' ? 'M ' + point(path.start, ' ') : 'M' + point(path.start, ','))
      for (const command of path.commands) {
        if (command.kind === 'line') value += ' L' + point(command.end, ',')
        else if (command.kind === 'quadratic') value += ' Q' + point(command.control, ',') + ' ' + point(command.end, ',')
        else value += ' C ' + point(command.control1, ' ') + ', ' + point(command.control2, ' ') + ', ' + point(command.end, ' ')
      }
      route = Object.freeze({ kind: 'path', syntax: path.syntax, start: pointRefs.get(path.start)!, commands: Object.freeze(path.commands.map((command): Command => command.kind === 'line' ? Object.freeze({ kind: 'line', end: pointRefs.get(command.end)! }) : command.kind === 'quadratic' ? Object.freeze({ kind: 'quadratic', control: pointRefs.get(command.control)!, end: pointRefs.get(command.end)! }) : Object.freeze({ kind: 'cubic', control1: pointRefs.get(command.control1)!, control2: pointRefs.get(command.control2)!, end: pointRefs.get(command.end)! }))) })
    }
    let svg = `<${op.route.kind}` + attribute('class', ['edge', ...meta.classNames].join(' ')) + attribute('data-style', meta.style) + attribute('data-arrow-start', String(meta.hasArrowStart)) + attribute('data-arrow-end', String(meta.hasArrowEnd))
    if (meta.hasArrowStart) svg += attribute('data-marker-start', meta.startMarker!)
    if (meta.hasArrowEnd) svg += attribute('data-marker-end', meta.endMarker!)
    if (meta.label) svg += attribute('data-label', meta.label)
    if (meta.curve) svg += attribute('data-curve', meta.curve)
    if (meta.animation) svg += attribute('data-animate', 'true') + attribute('data-animation', meta.animation)
    svg += attribute(op.route.kind === 'path' ? 'd' : 'points', value) + attribute('fill', 'none') + attribute('stroke', op.stroke!.color) + attribute('stroke-width', op.stroke!.width)
    if (op.stroke!.dash) svg += attribute('stroke-dasharray', op.stroke!.dash)
    if (op.markerStart) svg += attribute('marker-start', `url(#${resourceId(op.markerStart)})`)
    if (op.markerEnd) svg += attribute('marker-end', `url(#${resourceId(op.markerEnd)})`)
    svg += attribute('data-relationship', 'flowchart-edge') + attribute('data-direction', meta.direction) + attribute('data-id', meta.publicId) + attribute('data-role', 'edge') + attribute('data-from', meta.from) + attribute('data-to', meta.to)
    const accessibility = relationAccessibility({ id: meta.publicId, role: 'edge', from: meta.from, to: meta.to }, meta.accessibleLabel, meta.direction)!
    svg += attribute('role', accessibility.role) + attribute('aria-roledescription', accessibility.roleDescription) + attribute('aria-label', accessibility.label) + ' />'
    output.push(svg)
    const width = formatSvgNumericAttribute('stroke-width', op.stroke!.width), color = colors.attribute(op.stroke!.color) ?? op.stroke!.color
    observations.push(Object.freeze({ diagnosticId: meta.id, declaredOwner: op.identity, written: true, publicIdentity: Object.freeze({ id: meta.publicId, role: 'edge', from: meta.from, to: meta.to }), route, stroke: Object.freeze({ color, width, numericWidth: cssPixelLength(width)!, ...(op.stroke!.dash ? { dash: formatSvgNumericAttribute('stroke-dasharray', op.stroke!.dash) } : {}) }), ...(op.markerStart ? { markerStart: resourceId(op.markerStart) } : {}), ...(op.markerEnd ? { markerEnd: resourceId(op.markerEnd) } : {}) }))
  }
  const labelLeaves = recorded.labelList ? writeLeaves(recorded.labelList, recorded.colors) : undefined
  const labels = recorded.labelGroups.map(group => {
    let pending = `<g class="edge-label" data-from="${escapeAttr(group.from)}" data-to="${escapeAttr(group.to)}" data-label="${escapeDisplayAttr(group.label)}">`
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
  return Object.freeze({ definitions, connectors: Object.freeze(output), labels: Object.freeze(labels), ...(labelLeaves ? { labelLeaves } : {}), labelGroups: recorded.labelGroups, source: Object.freeze({ identity: recorded.geometry.identity, revision: recorded.geometry.revision }), observation: Object.freeze({ geometry: written.snapshot(), operations: Object.freeze(observations), resourceIds: Object.freeze([...recorded.markers.map(marker => resourceId(marker.id)), ...(shadow ? [resourceId('bm-shadow')] : [])]) }), limitations: Object.freeze(['Connector leaves, typed marker definitions and optionally selected visual companion-label groups; no graph document shell, node/group surfaces or public output selection.', 'Written route commands retain actual formatted endpoints and separate off-curve controls. No curve/marker ink, CSS visibility, glyph, viewport or whole-output security certification is claimed.']) })
}
