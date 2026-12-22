import { createGeometrySlab } from '../core/slab.ts'
import { createIdentityTable } from '../core/ids.ts'
import { rectangleFromSize } from '../../shared/rectangle.ts'
import { layoutSwimlaneGeometry } from '../../swimlane/layout.ts'
import { assembleSwimlaneFinal, produceSwimlane, swimlaneEdgeFields } from '../../swimlane/controller.ts'
import type { SwimlaneAccess, SwimlaneFrame, SwimlaneNodeData, SwimlaneGroupData, SwimlaneEdgeData, SwimlaneOptions, SwimlaneFinalRead } from '../../swimlane/access.ts'
import type { SwimlanePartition } from '../../swimlane/model.ts'
import { withSwimlanePlacement } from './place.ts'
import { graphNodeMetadata, graphGroupMetadata } from '../../layout/positioned-values.ts'
import { retainGraphTextRead } from '../../layout/graph-measurement.ts'
import { bundledLabelCandidatesGeometry } from '../../layout/passes/bundled-labels.ts'
import { labelTouchesGeometryRoutes } from '../../layout/passes/parallel-lanes.ts'
import { translateGraphOriginGeometry } from '../../layout/route-geometry.ts'
import { translateGraphGeometryY } from '../../layout-engine.ts'
import { labelRectangle } from '../../shared/edge-label-geometry.ts'
import { graphGroupHeaderFromBlock, routeEntersOrLeavesGroup } from '../../graph-group-header.ts'
import { layoutHeaderRouteFindings } from '../../layout/final-geometry-read.ts'
import { positionedEdgeWarningIds } from '../../shared/edge-selectors.ts'
import type { UncertifiedLayoutReceipt } from '../../layout/uncertified-layout.ts'
import { retainRouteDataFields, type RouteDrawingInputs } from '../graph/route/model.ts'
import { retainGraphProductionSource } from '../graph/source-inputs.ts'
import { transferConstructedBundleRoute } from '../../layout/bundle-routes.ts'
import { isImmutablePixelTextPart, isRetainedPixelText } from '../../shared/prepared-text.ts'
import type { RouteTitle } from '../graph/route/title.ts'
import type { MermaidGraph, Point } from '../../types.ts'
import type { ResolvedRenderStyle } from '../../styles.ts'
import type { ShapeRoutingInput } from '../../shape-outline.ts'
import type { PixelTextBlock } from '../../shared/prepared-text.ts'

type Node = SwimlaneNodeData
type Group = SwimlaneGroupData<Group>
type Edge = SwimlaneEdgeData & { edgeIndex: number }
type Body = Node | Group
type BodyRow = { readonly owner: number; readonly box: number }
type EdgeRow = { readonly index: number; owner?: number; from?: number; to?: number; path?: number; label?: number; labelPresent: boolean; pendingLabel?: Point; scratch?: Point[]; readonly construction: object }
const define = Object.defineProperty
const geometryFields = new Set<PropertyKey>(['x', 'y', 'width', 'height'])

/** A genuine whole source attempt. Metadata has no coordinate properties;
 * every published body, route and anchor lives in this attempt's own slab. */
class SwimlaneGeometry {
  readonly identities = createIdentityTable('')
  #geometry = createGeometrySlab('raw-pixel', this.identities)
  get geometry() { return this.#geometry }
  readonly #graph: MermaidGraph
  readonly #style: ResolvedRenderStyle
  readonly #bodies = new WeakMap<Body, BodyRow>()
  readonly #edges = new WeakMap<Edge, EdgeRow>()
  readonly #fields = new WeakMap<object, PropertyKey[]>()
  readonly #parents = new Map<string, number>()
  readonly #groupOwners = new Map<string, number>()
  #drawing?: RouteDrawingInputs
  #rootFields?: readonly string[]
  #titleFields?: readonly PropertyKey[]
  #canvas?: number
  #title?: RouteTitle
  #report?: UncertifiedLayoutReceipt
  #final?: { nodes: Node[]; groups: Group[]; edges: Edge[] }
  constructor(graph: MermaidGraph, style: ResolvedRenderStyle) { this.#graph = graph; this.#style = style }
  #write(value: object, key: PropertyKey, field: unknown): void {
    const fields = this.#fields.get(value)
    if (!fields) throw new TypeError('Missing actual Swimlane field programme')
    if (!fields.includes(key)) fields.push(key)
    define(value, key, { value: field, enumerable: true, writable: true, configurable: true })
  }
  #body(value: Body): BodyRow { const row = this.#bodies.get(value); if (!row) throw new TypeError('Unknown Swimlane body'); return row }
  #edge(value: Edge): EdgeRow { const row = this.#edges.get(value); if (!row) throw new TypeError('Unknown Swimlane route'); return row }
  frame(value: Body): SwimlaneFrame {
    const at = this.#body(value).box, boxes = this.geometry.boxes
    return { x: boxes.x[at]!, y: boxes.y[at]!, width: boxes.width[at]!, height: boxes.height[at]! }
  }
  setFrame(value: Body, field: keyof SwimlaneFrame, coordinate: number): void {
    const row = this.#body(value), frame = this.frame(value)
    this.geometry.setBox(row.box, { owner: row.owner, role: this.geometry.boxes.role[row.box]!, ...rectangleFromSize(field === 'x' ? coordinate : frame.x, field === 'y' ? coordinate : frame.y, field === 'width' ? coordinate : frame.width, field === 'height' ? coordinate : frame.height) })
  }
  shape(value: Body): ShapeRoutingInput { return 'shape' in value ? { ...this.frame(value), shape: value.shape, semanticShape: value.semanticShape, borders: value.borders, inlineStyle: value.inlineStyle } : { ...this.frame(value), shape: 'rectangle', inlineStyle: value.inlineStyle } }
  #lanes(lanes: readonly SwimlanePartition[]): void {
    const visit = (values: MermaidGraph['subgraphs'], parent: number): void => { for (const group of values) {
      const owner = this.identities.intern({ id: group.id, role: 'group', parent }); this.#groupOwners.set(group.id, owner)
      for (const id of group.nodeIds) this.#parents.set(id, owner)
      visit(group.children, owner)
    } }
    for (const lane of lanes) {
      const owner = this.identities.intern({ id: lane.id, role: 'group' }); this.#groupOwners.set(lane.id, owner)
      for (const id of lane.nodes) this.#parents.set(id, owner)
      visit(lane.source?.children ?? [], owner)
    }
  }
  #measure(graph: MermaidGraph, options: SwimlaneOptions, style: ResolvedRenderStyle): { nodes: Node[]; groups: Group[] } {
    return withSwimlanePlacement(graph, options, placed => {
      const nodes = placed.input.nodes.map((row, at) => {
        const source = placed.produced.graph.nodes.get(row.source.id)
        if (!source) throw new TypeError('Selected lane lost its actual node declaration')
        const drawing = placed.drawing.nodes[at]!, text = placed.text.nodes[at]!, classes = drawing.classNames ? [...drawing.classNames] : undefined
        const metadata = graphNodeMetadata(source.id, source, drawing.inlineStyle, classes)
        const node: Node = { ...metadata.beforeGeometry, ...metadata.afterGeometry }
        const fields = [...Object.keys(metadata.beforeGeometry), 'x', 'y', 'width', 'height', ...Object.keys(metadata.afterGeometry)]
        this.#fields.set(node, fields)
        if (!source.labelBlock) this.#write(node, 'labelBlock', text.labelBlock)
        if (text.iconFallbackBlock) this.#write(node, 'iconFallbackBlock', text.iconFallbackBlock)
        const owner = this.identities.intern({ id: node.id, role: 'node', parent: this.#parents.get(node.id), ...(classes ? { classNames: classes } : {}) })
        const columns = placed.geometry.boxes, box = row.box
        this.#bodies.set(node, { owner, box: this.geometry.appendBox({ owner, role: 'node', ...rectangleFromSize(columns.x[box]!, columns.y[box]!, columns.width[box]!, columns.height[box]!) }) })
        return node
      })
      const group = (at: number): Group => {
        const row = placed.input.groups[at]!, drawing = placed.drawing.groups[at]!, text = placed.text.groups[at]!
        const metadata = graphGroupMetadata(row.id, drawing.source, text.labelBlock, drawing.inlineStyle)
        const children = row.children.map(group)
        const value: Group = { ...metadata.beforeGeometry, children, ...metadata.afterGeometry, headerHeight: text.headerHeight }
        this.#fields.set(value, [...Object.keys(metadata.beforeGeometry), 'x', 'y', 'width', 'height', 'children', ...Object.keys(metadata.afterGeometry), 'headerHeight'])
        const members = placed.retained.membership.get(at)
        if (members) this.#write(value, 'nodeIds', [...members])
        const owner = this.#groupOwners.get(row.id)
        if (owner === undefined) throw new TypeError('Selected lane lost its actual group declaration')
        const columns = placed.geometry.boxes, box = row.box
        this.#bodies.set(value, { owner, box: this.geometry.appendBox({ owner, role: 'group', ...rectangleFromSize(columns.x[box]!, columns.y[box]!, columns.width[box]!, columns.height[box]!) }) })
        return value
      }
      const groups = placed.input.groupRoots.map(group)
      // The family wrapper's second original retention uses its outer style.
      retainGraphTextRead<Node, Edge, Group>({ nodes: () => nodes, edges: () => [], groups: () => groups,
        node: value => value, edge: value => value, group: value => value, children: value => value.children,
        nodeBlock: (value, block) => this.#write(value, 'labelBlock', block), iconBlock: (value, block) => this.#write(value, 'iconFallbackBlock', block),
        edgeBlock: (value, block) => this.#write(value, 'labelBlock', block), groupBlock: (value, block) => this.#write(value, 'labelBlock', block), groupHeader: (value, height) => this.#write(value, 'headerHeight', height),
      }, style)
      return { nodes, groups }
    })
  }
  #group(program: (write: (key: PropertyKey, value: unknown) => void) => void): Group {
    // The required original group programme constructs every semantic field.
    // Numeric operands are withheld until their actual four writes complete.
    const value = {} as Group, coordinates = new Map<PropertyKey, number>()
    this.#fields.set(value, [])
    program((key, field) => {
      if (geometryFields.has(key)) { if (typeof field !== 'number') throw new TypeError('Invalid source Swimlane frame'); coordinates.set(key, field); this.#fields.get(value)!.push(key) }
      else this.#write(value, key, field)
    })
    const coordinate = (key: string): number => { const field = coordinates.get(key); if (field === undefined) throw new TypeError('Incomplete source Swimlane frame'); return field }
    const owner = this.#groupOwners.get(value.id)
    if (owner === undefined) throw new TypeError('Swimlane group has no actual partition declaration')
    this.#bodies.set(value, { owner, box: this.geometry.appendBox({ owner, role: 'group', ...rectangleFromSize(coordinate('x'), coordinate('y'), coordinate('width'), coordinate('height')) }) })
    return value
  }
  #newEdge(graph: MermaidGraph, source: MermaidGraph['edges'][number], index: number, style: ResolvedRenderStyle): Edge {
    const value = {} as Edge, row: EdgeRow = { index, labelPresent: false, construction: Object.freeze({}) }
    this.#fields.set(value, []); this.#edges.set(value, row)
    swimlaneEdgeFields(graph, source, index, style, (key, field) => {
      if (key === 'points') { row.scratch = []; if (!this.#fields.get(value)!.includes(key)) this.#fields.get(value)!.push(key) }
      else if (key === 'labelPosition') { row.labelPresent = true; row.pendingLabel = field as Point | undefined; this.#fields.get(value)!.push(key) }
      else this.#write(value, key, field)
    })
    return value
  }
  points(value: Edge): Point[] {
    const row = this.#edge(value)
    if (row.path === undefined) return row.scratch ?? []
    const start = this.geometry.paths.pointStart[row.path]!, count = this.geometry.paths.pointCount[row.path]!
    return Array.from({ length: count }, (_, at) => this.point(start + at))
  }
  point(at: number): Point { return { x: this.geometry.points.x[at]!, y: this.geometry.points.y[at]! } }
  label(value: Edge): Point | undefined { const row = this.#edge(value); return row.label === undefined ? row.pendingLabel : this.point(row.label) }
  route(value: Edge, points: Point[], source?: Body, target?: Body): void {
    const row = this.#edge(value)
    if (row.owner === undefined) {
      if (!source || !target) throw new TypeError('Physical Swimlane route needs its actual selected endpoints')
      row.from = this.#body(source).owner; row.to = this.#body(target).owner
      row.owner = this.identities.intern({ id: `swimlane-route:${row.index}`, role: 'edge', from: row.from, to: row.to })
    }
    const start = this.geometry.points.owner.length
    for (const point of points) this.geometry.appendPoint({ owner: row.owner, role: 'route', x: point.x, y: point.y })
    row.path = this.geometry.appendPath({ owner: row.owner, pointStart: start, pointCount: points.length }); row.scratch = undefined
    if (row.pendingLabel) { row.label = this.geometry.appendPoint({ owner: row.owner, role: 'text-anchor', x: row.pendingLabel.x, y: row.pendingLabel.y }); row.pendingLabel = undefined }
  }
  #setLabel(value: Edge, point: Point | undefined): void {
    const row = this.#edge(value), fields = this.#fields.get(value)!
    row.labelPresent = true; if (!fields.includes('labelPosition')) fields.push('labelPosition')
    if (row.owner !== undefined && point) { row.label = this.geometry.appendPoint({ owner: row.owner, role: 'text-anchor', x: point.x, y: point.y }); row.pendingLabel = undefined }
    else { row.label = undefined; row.pendingLabel = point }
  }
  #translate(edge: Edge, dx: number, dy: number): void {
    if (dx === 0 && dy === 0) return
    this.route(edge, this.points(edge).map(point => ({ ...point, x: point.x + dx, y: point.y + dy })))
    if (this.label(edge)) this.#setLabel(edge, { ...this.label(edge)!, x: this.label(edge)!.x + dx, y: this.label(edge)!.y + dy })
  }
  #header(value: Group) {
    const block = value.labelBlock
    if (!block) throw new TypeError('Actual Swimlane group lost its retained block')
    return graphGroupHeaderFromBlock({ ...this.frame(value), headerHeight: value.headerHeight, sideHeader: value.sideHeader }, block, this.#style)
  }
  access(): SwimlaneAccess<Node, Group, Edge, SwimlaneGeometry> {
    return {
      lanes: lanes => this.#lanes(lanes), measure: (graph, options, style) => this.#measure(graph, options, style),
      edge: (graph, edge, index, style) => this.#newEdge(graph, edge, index, style), group: program => this.#group(program),
      frame: value => this.frame(value), setFrame: (value, field, coordinate) => this.setFrame(value, field, coordinate), shape: value => this.shape(value), header: value => this.#header(value),
      setGroupContents: (value, children, members) => { this.#write(value, 'children', children); this.#write(value, 'nodeIds', members) }, setNodeIds: (value, members) => this.#write(value, 'nodeIds', members),
      copy: (edge, points) => { const value = { ...edge }, original = this.#edge(edge); this.#fields.set(value, [...this.#fields.get(edge)!]); this.#edges.set(value, { index: original.index, labelPresent: original.labelPresent, pendingLabel: this.label(edge), scratch: points, construction: Object.freeze({}) }); return value },
      points: edge => this.points(edge), route: (edge, points, source, target) => this.route(edge, points, source, target),
      vertex: (edge, index, field, coordinate) => { const row = this.#edge(edge); if (row.path === undefined || row.owner === undefined) throw new TypeError('Missing actual route'); const at = this.geometry.paths.pointStart[row.path]! + index, point = this.point(at); this.geometry.setPoint(at, { owner: row.owner, role: 'route', x: field === 'x' ? coordinate : point.x, y: field === 'y' ? coordinate : point.y }) },
      label: edge => this.label(edge), setLabel: (edge, point) => this.#setLabel(edge, point), deleteLabel: edge => { const row = this.#edge(edge); row.labelPresent = false; row.label = undefined; row.pendingLabel = undefined; this.#fields.set(edge, this.#fields.get(edge)!.filter(key => key !== 'labelPosition')) },
      candidates: (edge, points, nodes, direction, style, admit) => bundledLabelCandidatesGeometry(edge, points, nodes, node => this.frame(node), direction, style, admit),
      neighbor: (edge, box, peers) => labelTouchesGeometryRoutes(edge, box, peers, value => this.points(value)),
      origin: (nodes, edges, groups, padding, style, halo) => translateGraphOriginGeometry(nodes, edges, groups, padding, style, halo, {
        coordinate: (subject, field) => this.frame(subject)[field], children: group => group.children, points: edge => this.points(edge), block: edge => edge.labelBlock, label: edge => this.label(edge),
        pill: (edge, actualStyle) => labelRectangle({ ...edge, labelPosition: this.label(edge) }, actualStyle), move: (subject, field, delta) => this.setFrame(subject, field, this.frame(subject)[field] + delta), translate: (edge, dx, dy) => this.#translate(edge, dx, dy),
      }),
      translateY: (nodes, edges, groups, _width, _height, dy) => translateGraphGeometryY<Node, Edge, Group, never>({ nodes: () => nodes, groups: () => groups, edges: () => edges, notes: () => [], children: group => group.children,
        move: (subject, delta) => this.setFrame(subject, 'y', this.frame(subject).y + delta), translate: (edge, dx, dy) => this.#translate(edge, dx, dy),
      }, dy),
      finish: (read, style, safety) => this.#finish(read, style, safety),
    }
  }
  #finish(read: SwimlaneFinalRead<Node, Group, Edge>, style: ResolvedRenderStyle, safety: SwimlaneOptions['layoutSafety']): SwimlaneGeometry {
    const { width, height, nodes, groups, edges, title, fields, uncertified } = assembleSwimlaneFinal(read, safety, ({ groups, edges }) => {
      const warnings = positionedEdgeWarningIds(edges)
      return layoutHeaderRouteFindings<Node, Edge, Group, never>({ groups, edges, warnings: () => edge => warnings.get(edge)!, concurrency: group => group.concurrencyRegion,
        header: group => this.#header(group), groupWidth: group => this.frame(group).width, groupId: group => group.id, edge: edge => edge, points: edge => this.points(edge), sideHeader: group => group.sideHeader,
        entersOrLeaves: (group, start, end) => routeEntersOrLeavesGroup(this.frame(group), start, end), children: group => group.children,
      }, false)
    })
    this.#report = uncertified
    this.#rootFields = Object.freeze([...fields.map(([key]) => key), ...(uncertified ? ['uncertifiedLayout'] : [])])
    this.#titleFields = title ? Object.freeze(Reflect.ownKeys(title)) : undefined
    const owner = this.identities.intern({ id: 'swimlane-canvas', role: 'chrome' })
    this.#canvas = this.geometry.appendBox({ owner, role: 'region', ...rectangleFromSize(0, 0, width, height) })
    if (title) { const owner = this.identities.intern({ id: 'diagram-title', role: 'title' }), anchor = this.geometry.appendPoint({ owner, role: 'text-anchor', x: title.x, y: title.y }); this.#title = Object.freeze({ owner, anchor, canvas: this.#canvas, text: title.text, block: title.block }) }
    this.#final = { nodes, groups, edges }
    this.#compact()
    void style
    return this
  }
  /** Retain only actual current rows. Copy stored operands, including all
   * six rectangle values, without healing arithmetic or equality coalescing. */
  #compact(): void {
    const final = this.#final
    if (!final || this.#canvas === undefined) throw new TypeError('Missing whole Swimlane assembly')
    const previous = this.#geometry, next = createGeometrySlab('raw-pixel', this.identities), bodies: Body[] = [...final.nodes]
    const groups = (values: readonly Group[]): void => { for (const group of values) { bodies.push(group); groups(group.children) } }
    groups(final.groups)
    const boxes = new Set([this.#canvas, ...bodies.map(body => this.#body(body).box)]), points = new Set<number>(), paths = new Set<number>()
    for (const edge of final.edges) {
      const row = this.#edge(edge)
      if (row.path === undefined) throw new TypeError('Unpublished Swimlane route at final assembly')
      paths.add(row.path)
      const start = previous.paths.pointStart[row.path]!, count = previous.paths.pointCount[row.path]!
      for (let at = start; at < start + count; at++) points.add(at)
      if (row.label !== undefined) points.add(row.label)
    }
    if (this.#title) points.add(this.#title.anchor)
    const boxRefs = new Map<number, number>(), pointRefs = new Map<number, number>(), pathRefs = new Map<number, number>()
    for (const at of [...boxes].sort((a, b) => a - b)) boxRefs.set(at, next.appendBox({ owner: previous.boxes.owner[at]!, role: previous.boxes.role[at]!,
      x: previous.boxes.x[at]!, y: previous.boxes.y[at]!, width: previous.boxes.width[at]!, height: previous.boxes.height[at]!, right: previous.boxes.right[at]!, bottom: previous.boxes.bottom[at]!,
    }))
    for (const at of [...points].sort((a, b) => a - b)) pointRefs.set(at, next.appendPoint({ owner: previous.points.owner[at]!, role: previous.points.role[at]!, x: previous.points.x[at]!, y: previous.points.y[at]! }))
    for (const at of [...paths].sort((a, b) => a - b)) {
      const start = previous.paths.pointStart[at]!, count = previous.paths.pointCount[at]!, first = pointRefs.get(start)
      if (first === undefined) throw new TypeError('Missing current Swimlane path range')
      for (let index = 0; index < count; index++) if (pointRefs.get(start + index) !== first + index) throw new TypeError('Current Swimlane path lost its actual contiguous range')
      pathRefs.set(at, next.appendPath({ owner: previous.paths.owner[at]!, pointStart: first, pointCount: count }))
    }
    for (const body of bodies) { const row = this.#body(body); this.#bodies.set(body, { owner: row.owner, box: boxRefs.get(row.box)! }) }
    for (const edge of final.edges) { const row = this.#edge(edge); row.path = pathRefs.get(row.path!)!; if (row.label !== undefined) row.label = pointRefs.get(row.label)! }
    this.#canvas = boxRefs.get(this.#canvas)!
    if (this.#title) this.#title = Object.freeze({ ...this.#title, anchor: pointRefs.get(this.#title.anchor)!, canvas: this.#canvas })
    this.#geometry = next
  }
  /** Issued after the whole private constructor, with no route eligibility. */
  drawing(): RouteDrawingInputs {
    if (this.#drawing) { this.#drawing.verify(); return this.#drawing }
    const final = this.#final, canvas = this.#canvas
    if (!final || canvas === undefined) throw new TypeError('Swimlane construction has not finished')
    const geometry = this.geometry, guards: Array<() => void> = [retainGraphProductionSource(this.#graph)]
    const metadata = (value: Node | Group | Edge): void => {
      guards.push(retainRouteDataFields(value, Reflect.ownKeys(value), true))
      if (value.labelContent) guards.push(retainRouteDataFields(value.labelContent, ['value', 'authored', 'prepared']))
      if (value.inlineStyle) guards.push(retainRouteDataFields(value.inlineStyle, [...new Set([...Object.getOwnPropertyNames(value.inlineStyle), 'fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'color', 'rx', 'ry'])], true))

    }
    const block = (value: PixelTextBlock | undefined): PixelTextBlock => { if (!value || !isRetainedPixelText(value) || !isImmutablePixelTextPart(value)) throw new TypeError('Swimlane drawing requires its actual immutable preparation'); return value }
    const nodes: RouteDrawingInputs['nodes'][number][] = final.nodes.map(source => {
      metadata(source); const row = this.#body(source)
      if (source.classNames) guards.push(retainRouteDataFields(source.classNames, Reflect.ownKeys(source.classNames), true))
      if (source.imageFrame) guards.push(retainRouteDataFields(source.imageFrame, ['width', 'height', 'pos', 'constraint']))
      return Object.freeze({ ...row, source, labelBlock: block(source.labelBlock), inlineStyle: source.inlineStyle, classNames: source.classNames, iconFallbackBlock: source.iconFallbackBlock })
    })
    const groups: RouteDrawingInputs['groups'][number][] = [], roots: number[] = [], references = new Map<Group, number>()
    const group = (source: Group): number => {
      const previous = references.get(source); if (previous !== undefined) return previous
      metadata(source); const row = this.#body(source), at = groups.length, children: number[] = []
      guards.push(retainRouteDataFields(source.children, Reflect.ownKeys(source.children), true))
      if (source.nodeIds) guards.push(retainRouteDataFields(source.nodeIds, Reflect.ownKeys(source.nodeIds), true))
      if (source.sideHeader) guards.push(retainRouteDataFields(source.sideHeader, ['side', 'width']))
      if (source.poolLane) guards.push(retainRouteDataFields(source.poolLane, ['openSide']))
      if (source.headerHeight === undefined) throw new TypeError('Swimlane drawing lost its actual retained header')
      references.set(source, at); groups.push(Object.freeze({ ...row, source, labelBlock: block(source.labelBlock), headerHeight: source.headerHeight, inlineStyle: source.inlineStyle, children }))
      for (const child of source.children) children.push(group(child))
      Object.freeze(children); return at
    }
    for (const value of final.groups) roots.push(group(value))
    const edges: RouteDrawingInputs['edges'][number][] = final.edges.map(presentation => {
      metadata(presentation); const row = this.#edge(presentation)
      if (presentation.classNames) guards.push(retainRouteDataFields(presentation.classNames, Reflect.ownKeys(presentation.classNames), true))
      if (row.owner === undefined || row.from === undefined || row.to === undefined || row.path === undefined) throw new TypeError('Swimlane route was not physically published')
      if (presentation.labelBlock) block(presentation.labelBlock)
      return Object.freeze({ owner: row.owner, from: row.from, to: row.to, path: row.path, label: row.label, labelPositionPresent: row.labelPresent, presentation, labelBlock: presentation.labelBlock })
    })
    Object.freeze(nodes); Object.freeze(groups); Object.freeze(edges); Object.freeze(roots)
    const verify = (): void => {
      for (const guard of guards) guard()
      if (this.#geometry !== geometry || this.#canvas !== canvas) throw new TypeError('Swimlane drawing changed its actual assembly')
      for (const row of nodes) if (geometry.boxes.owner[row.box] !== row.owner || geometry.boxes.role[row.box] !== 'node' || this.identities.entries[row.owner]?.id !== row.source.id) throw new TypeError('Swimlane node changed association')
      for (const row of groups) if (geometry.boxes.owner[row.box] !== row.owner || geometry.boxes.role[row.box] !== 'group' || this.identities.entries[row.owner]?.id !== row.source.id) throw new TypeError('Swimlane group changed association')
      for (const row of edges) {
        if (geometry.paths.owner[row.path] !== row.owner || this.identities.entries[row.owner]?.from !== row.from || this.identities.entries[row.owner]?.to !== row.to) throw new TypeError('Swimlane edge changed association')
        const start = geometry.paths.pointStart[row.path]!, count = geometry.paths.pointCount[row.path]!
        for (let at = start; at < start + count; at++) if (geometry.points.owner[at] !== row.owner || geometry.points.role[at] !== 'route' || geometry.points.active[at] !== 1) throw new TypeError('Swimlane route points changed association')
        if (row.label !== undefined && (geometry.points.owner[row.label] !== row.owner || geometry.points.role[row.label] !== 'text-anchor' || geometry.points.active[row.label] !== 1)) throw new TypeError('Swimlane caption changed association')
      }
    }
    const drawing: RouteDrawingInputs = Object.freeze<RouteDrawingInputs>({ geometry, identities: this.identities, nodes, groups, edges, notes: Object.freeze([]), assembly: Object.freeze({ canvas, ...(this.#title ? { title: this.#title } : {}), groupRoots: roots }),
      point: at => this.point(at), verify,
      transferConstruction: (at, target) => { verify(); const edge = final.edges[at]; if (!edge) throw new TypeError('Missing actual Swimlane route occurrence'); transferConstructedBundleRoute(this.#edge(edge).construction, target) },
      withJournal<T>(run: () => T): T { verify(); const checkpoint = geometry.checkpoint(); try { const value = run(); geometry.commit(checkpoint); return value } catch (error) { geometry.rollback(checkpoint); throw error } },
    })
    verify(); this.#drawing = drawing
    return drawing
  }
  /** The whole source construction must finish before any drawing enrollment. */
  result() {
    if (!this.#final || this.#canvas === undefined) throw new TypeError('Swimlane construction has not finished')
    return { geometry: this.geometry, identities: this.identities, canvas: this.#canvas, title: this.#title, uncertifiedLayout: this.#report,
      nodes: this.#final.nodes, groups: this.#final.groups, edges: this.#final.edges,
      rootFields: this.#rootFields, titleFields: this.#titleFields,
      fields: (value: Body | Edge) => [...this.#fields.get(value)!],
      frame: (body: Body) => this.frame(body), points: (edge: Edge) => this.points(edge), label: (edge: Edge) => this.label(edge),
    }
  }
}

/** Closed whole producer: no supplied data, geometry, callback or completion
 * flag can enroll a drawing source. Every retry creates a fresh actual slab. */
export function produceSwimlaneGeometry(graph: MermaidGraph, options: SwimlaneOptions = {}, diagramTitle?: string) {
  return produceSwimlane(graph, (channelled, gaps) => layoutSwimlaneGeometry<Node, Group, Edge, SwimlaneGeometry>(graph, options, diagramTitle, channelled, gaps, style => new SwimlaneGeometry(graph, style).access()))
}
