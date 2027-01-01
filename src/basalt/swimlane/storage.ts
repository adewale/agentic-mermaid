import { createGeometrySlab } from '../core/slab.ts'
import { createIdentityTable } from '../core/ids.ts'
import type { GeometrySlab } from '../core/geometry.ts'
import { rectangleFromSize } from '../../shared/rectangle.ts'
import type { layoutSwimlaneGeometry } from './lanes.ts'
import { assembleSwimlaneFinal, produceSwimlane, swimlaneEdgeFields } from './controller.ts'
import type { SwimlaneAccess, SwimlaneFrame, SwimlaneNodeData, SwimlaneGroupData, SwimlaneEdgeData, SwimlaneOptions, SwimlaneFinalRead } from './access.ts'
import type { SwimlanePartition } from '../../swimlane/model.ts'
import { withMeasuredGraph, withUnroutedPlacement } from '../graph/place-families.ts'
import { graphNodeMetadata, graphGroupMetadata } from '../../layout/positioned-metadata.ts'
import { retainGraphTextRead } from '../../layout/graph-measurement.ts'
import { bundledLabelCandidatesGeometry } from '../../layout/passes/bundled-labels.ts'
import { segmentTouchesLabelBox } from '../../layout/passes/parallel-lanes.ts'
import { translateGraphOriginGeometry } from '../../layout/route-geometry.ts'
import { labelRectangle } from '../../shared/edge-label-geometry.ts'
import { graphGroupHeaderFromBlock, routeEntersOrLeavesGroup } from '../../graph-group-header.ts'
import { layoutHeaderRouteFindings } from '../../layout/final-geometry-read.ts'
import { positionedGraphEdgePublicIds } from '../../shared/edge-selectors.ts'
import type { UncertifiedLayoutReceipt } from '../../layout/uncertified-layout.ts'
import type { RouteDrawingInputs } from '../graph/route/model.ts'
import { resolveLayoutHints } from '../../layout/layout-hints.ts'
import { transferConstructedBundleRoute } from '../../layout/bundle-routes.ts'
import type { RouteTitle } from '../graph/route/title.ts'
import type { MermaidGraph, Point } from '../../types.ts'
import type { ResolvedRenderStyle } from '../../styles.ts'
import type { ShapeRoutingInput } from '../../shape-outline.ts'

type Node = SwimlaneNodeData
interface Group extends SwimlaneGroupData<Group> {}
type Edge = SwimlaneEdgeData & { edgeIndex: number }
type Body = Node | Group
type BodyRow = { readonly owner: number; readonly box: number }
type EdgeRow = { readonly index: number; owner?: number; from?: number; to?: number; path?: number; label?: number; labelPresent: boolean; pendingLabel?: Point; scratch?: Point[]; readonly construction: object }
const define = Object.defineProperty
const geometryFields = new Set<PropertyKey>(['x', 'y', 'width', 'height'])

/** A genuine whole source attempt. Metadata has no coordinate properties;
 * every published body, route and anchor lives in this attempt's own slab. */
class SwimlaneGeometry {
  readonly identities: ReturnType<typeof createIdentityTable>
  #geometry: GeometrySlab<'raw-pixel'>
  get geometry() { return this.#geometry }
  readonly #style: ResolvedRenderStyle
  readonly #bodies = new WeakMap<Body, BodyRow>()
  readonly #edges = new WeakMap<Edge, EdgeRow>()
  readonly #fields = new WeakMap<object, PropertyKey[]>()
  readonly #parents = new Map<string, number>()
  readonly #groupOwners = new Map<string, number>()
  #drawing?: RouteDrawingInputs
  readonly #groupRoots: number[] = []
  #rootFields?: readonly string[]
  #titleFields?: readonly PropertyKey[]
  #canvas?: number
  #title?: RouteTitle
  #report?: UncertifiedLayoutReceipt
  #final?: { nodes: Node[]; groups: Group[]; edges: Edge[] }
  constructor(style: ResolvedRenderStyle, source: string) { this.identities = createIdentityTable(source); this.#geometry = createGeometrySlab('raw-pixel', this.identities); this.#style = style }
  #write(value: object, key: PropertyKey, field: unknown): void {
    const fields = this.#fields.get(value)!
    if (!fields.includes(key)) fields.push(key)
    define(value, key, { value: field, enumerable: true, writable: true, configurable: true })
  }
  #body(value: Body): BodyRow { return this.#bodies.get(value)! }
  #edge(value: Edge): EdgeRow { return this.#edges.get(value)! }
  frame(value: Body): SwimlaneFrame {
    const at = this.#body(value).box, boxes = this.geometry.boxes
    return { x: boxes.x[at]!, y: boxes.y[at]!, width: boxes.width[at]!, height: boxes.height[at]! }
  }
  setFrame(value: Body, field: keyof SwimlaneFrame, coordinate: number): void {
    const row = this.#body(value), frame = this.frame(value)
    this.geometry.setBox(row.box, { owner: row.owner!, role: this.geometry.boxes.role[row.box]!, ...rectangleFromSize(field === 'x' ? coordinate : frame.x, field === 'y' ? coordinate : frame.y, field === 'width' ? coordinate : frame.width, field === 'height' ? coordinate : frame.height) })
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
  #measure(graph: MermaidGraph, options: SwimlaneOptions, style: ResolvedRenderStyle, arranged: boolean): { nodes: Node[]; groups: Group[] } {
    return (arranged ? withUnroutedPlacement : withMeasuredGraph)(graph, options, ({ graph: placedGraph, state: { final: input, drawing: rows, geometry: { boxes: columns } }, text: placedText, membership }) => {
      const nodes = input.nodes.map((row, at) => {
        const source = placedGraph.nodes.get(row.source.id)!
        const drawing = rows.nodes[at]!, text = placedText.nodes[at]!, classes = drawing.classNames ? [...drawing.classNames] : undefined
        const metadata = graphNodeMetadata(source.id, source, drawing.inlineStyle, classes, drawing.link)
        const node: Node = { ...metadata.beforeGeometry, ...metadata.afterGeometry }
        const fields = [...Object.keys(metadata.beforeGeometry), 'x', 'y', 'width', 'height', ...Object.keys(metadata.afterGeometry)]
        this.#fields.set(node, fields)
        if (!source.labelBlock) this.#write(node, 'labelBlock', text.labelBlock)
        if (text.iconFallbackBlock) this.#write(node, 'iconFallbackBlock', text.iconFallbackBlock)
        const owner = this.identities.intern({ id: node.id, role: 'node', parent: this.#parents.get(node.id), ...(classes ? { classNames: classes } : {}) })
        const box = row.box
        this.#bodies.set(node, { owner, box: this.geometry.appendBox({ owner, role: 'node', ...rectangleFromSize(columns.x[box]!, columns.y[box]!, columns.width[box]!, columns.height[box]!) }) })
        return node
      })
      const group = (at: number): Group => {
        const row = input.groups[at]!, drawing = rows.groups[at]!, text = placedText.groups[at]!
        const metadata = graphGroupMetadata(row.id, drawing.source, text.labelBlock, drawing.inlineStyle)
        const children = row.children.map(group)
        const value: Group = { ...metadata.beforeGeometry, children, ...metadata.afterGeometry, headerHeight: text.headerHeight }
        this.#fields.set(value, [...Object.keys(metadata.beforeGeometry), 'x', 'y', 'width', 'height', 'children', ...Object.keys(metadata.afterGeometry), 'headerHeight'])
        const members = membership.get(at)
        if (members) this.#write(value, 'nodeIds', [...members])
        const owner = this.#groupOwners.get(row.id)!
        const box = row.box
        this.#bodies.set(value, { owner, box: this.geometry.appendBox({ owner, role: 'group', ...rectangleFromSize(columns.x[box]!, columns.y[box]!, columns.width[box]!, columns.height[box]!) }) })
        return value
      }
      const groups = input.groupRoots.map(group)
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
      if (geometryFields.has(key)) { coordinates.set(key, field as number); this.#fields.get(value)!.push(key) }
      else this.#write(value, key, field)
    })
    const coordinate = (key: string): number => coordinates.get(key)!
    const owner = this.#groupOwners.get(value.id)!
    this.#bodies.set(value, { owner, box: this.geometry.appendBox({ owner, role: 'group', ...rectangleFromSize(coordinate('x'), coordinate('y'), coordinate('width'), coordinate('height')) }) })
    return value
  }
  #newEdge(graph: MermaidGraph, source: MermaidGraph['edges'][number], index: number, style: ResolvedRenderStyle): Edge {
    const value = {} as Edge, row: EdgeRow = { index, labelPresent: false, construction: {} }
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
      row.from = this.#body(source!).owner; row.to = this.#body(target!).owner
      row.owner = this.identities.intern({ id: `swimlane-route:${row.index}`, role: 'edge', from: row.from, to: row.to })
    }
    const start = this.geometry.points.length
    for (const point of points) this.geometry.appendPoint({ owner: row.owner!, role: 'route', x: point.x, y: point.y })
    row.path = this.geometry.appendPath({ owner: row.owner, pointStart: start, pointCount: points.length }); row.scratch = undefined
    if (row.pendingLabel) { row.label = this.geometry.appendPoint({ owner: row.owner!, role: 'text-anchor', x: row.pendingLabel.x, y: row.pendingLabel.y }); row.pendingLabel = undefined }
  }
  #setLabel(value: Edge, point: Point | undefined): void {
    const row = this.#edge(value), fields = this.#fields.get(value)!
    row.labelPresent = true; if (!fields.includes('labelPosition')) fields.push('labelPosition')
    if (row.owner !== undefined && point) { row.label = this.geometry.appendPoint({ owner: row.owner!, role: 'text-anchor', x: point.x, y: point.y }); row.pendingLabel = undefined }
    else { row.label = undefined; row.pendingLabel = point }
  }
  #translate(edge: Edge, dx: number, dy: number): void {
    if (dx === 0 && dy === 0) return
    this.route(edge, this.points(edge).map(point => ({ ...point, x: point.x + dx, y: point.y + dy })))
    if (this.label(edge)) this.#setLabel(edge, { ...this.label(edge)!, x: this.label(edge)!.x + dx, y: this.label(edge)!.y + dy })
  }
  #header(value: Group) {
    const block = value.labelBlock!
    return graphGroupHeaderFromBlock({ ...this.frame(value), headerHeight: value.headerHeight, sideHeader: value.sideHeader }, block, this.#style)
  }
  access(): SwimlaneAccess<Node, Group, Edge, SwimlaneGeometry> {
    return {
      lanes: lanes => this.#lanes(lanes), measure: (graph, options, style, arranged) => this.#measure(graph, options, style, arranged),
      edge: (graph, edge, index, style) => this.#newEdge(graph, edge, index, style), group: program => this.#group(program),
      frame: value => this.frame(value), setFrame: (value, field, coordinate) => this.setFrame(value, field, coordinate), shape: value => this.shape(value), header: value => this.#header(value),
      setGroupContents: (value, children, members) => { this.#write(value, 'children', children); this.#write(value, 'nodeIds', members) }, setNodeIds: (value, members) => this.#write(value, 'nodeIds', members),
      copy: (edge, points) => { const value = { ...edge }, original = this.#edge(edge); this.#fields.set(value, [...this.#fields.get(edge)!]); this.#edges.set(value, { index: original.index, labelPresent: original.labelPresent, pendingLabel: this.label(edge), scratch: points, construction: {} }); return value },
      points: edge => this.points(edge), route: (edge, points, source, target) => this.route(edge, points, source, target),
      label: edge => this.label(edge), setLabel: (edge, point) => this.#setLabel(edge, point), deleteLabel: edge => { const row = this.#edge(edge); row.labelPresent = false; row.label = undefined; row.pendingLabel = undefined; this.#fields.set(edge, this.#fields.get(edge)!.filter(key => key !== 'labelPosition')) },
      candidates: (edge, points, nodes, direction, style, admit) => bundledLabelCandidatesGeometry(edge, points, nodes, node => this.frame(node), direction, style, admit),
      neighbor: (edge, box, peers) => {
        const { points: { x, y }, paths: { pointStart, pointCount } } = this.geometry
        for (const other of peers) {
          if (other === edge) continue
          const { path, scratch } = this.#edge(other)
          // A route still to be drawn keeps the points it is expected to take.
          if (path === undefined) {
            if (scratch?.some((point, at) => at > 0 && segmentTouchesLabelBox(scratch[at - 1]!.x, scratch[at - 1]!.y, point.x, point.y, box))) return true
            continue
          }
          for (let at = pointStart[path]! + 1, end = at + pointCount[path]! - 1; at < end; at++) if (segmentTouchesLabelBox(x[at - 1]!, y[at - 1]!, x[at]!, y[at]!, box)) return true
        }
        return false
      },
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
    const { width, height, nodes, groups, edges, title, fields, uncertified } = assembleSwimlaneFinal(read, safety, ({ nodes, groups, edges }) => {
      const warnings = positionedGraphEdgePublicIds({ nodes, groups, edges })
      return layoutHeaderRouteFindings<Node, Edge, Group, never>({ groups, edges, warnings: () => edge => warnings.get(edge)!, concurrency: group => group.concurrencyRegion,
        header: group => this.#header(group), groupWidth: group => this.frame(group).width, groupId: group => group.id, edge: edge => edge, points: edge => this.points(edge), sideHeader: group => group.sideHeader,
        entersOrLeaves: (group, start, end) => routeEntersOrLeavesGroup(this.frame(group), start, end), children: group => group.children,
      }, false)
    })
    this.#report = uncertified
    this.#rootFields = [...fields.map(([key]) => key), ...(uncertified ? ['uncertifiedLayout'] : [])]
    this.#titleFields = title ? Object.keys(title) : undefined
    const owner = this.identities.intern({ id: 'swimlane-canvas', role: 'chrome' })
    this.#canvas = this.geometry.appendBox({ owner, role: 'region', ...rectangleFromSize(0, 0, width, height) })
    // The lane controller supplies the prepared diagramTitleBand block.
    if (title) { const owner = this.identities.intern({ id: 'diagram-title', role: 'title' }), anchor = this.geometry.appendPoint({ owner, role: 'text-anchor', x: title.x, y: title.y }); this.#title = { owner, anchor, canvas: this.#canvas, text: title.text, block: title.block! } }
    this.#final = { nodes, groups, edges }
    this.#compact()
    void style
    return this
  }
  /** Retain only actual current rows. Copy stored operands, including all
   * six rectangle values, without healing arithmetic or equality coalescing. */
  #compact(): void {
    const final = this.#final!
    const previous = this.#geometry, next = createGeometrySlab('raw-pixel', this.identities), bodies: Body[] = [...final.nodes]
    const groups = (values: readonly Group[]): void => { for (const group of values) { bodies.push(group); groups(group.children) } }
    groups(final.groups)
    const boxes = new Set([this.#canvas!, ...bodies.map(body => this.#body(body).box)]), points = new Set<number>(), paths = new Set<number>()
    for (const edge of final.edges) {
      const row = this.#edge(edge)
      paths.add(row.path!)
      const start = previous.paths.pointStart[row.path!]!, count = previous.paths.pointCount[row.path!]!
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
      const start = previous.paths.pointStart[at]!, count = previous.paths.pointCount[at]!, first = pointRefs.get(start)!
      pathRefs.set(at, next.appendPath({ owner: previous.paths.owner[at]!, pointStart: first, pointCount: count }))
    }
    for (const body of bodies) { const row = this.#body(body); this.#bodies.set(body, { owner: row.owner, box: boxRefs.get(row.box)! }) }
    for (const edge of final.edges) { const row = this.#edge(edge); row.path = pathRefs.get(row.path!)!; if (row.label !== undefined) row.label = pointRefs.get(row.label)! }
    this.#canvas = boxRefs.get(this.#canvas!)!
    if (this.#title) this.#title = { ...this.#title, anchor: pointRefs.get(this.#title.anchor)!, canvas: this.#canvas }
    this.#geometry = next
  }
  drawing(): RouteDrawingInputs {
    if (this.#drawing) return this.#drawing
    const final = this.#final!, geometry = this.geometry
    const nodes = final.nodes.map(source => ({ ...this.#body(source), source, ...(source.href !== undefined ? { link: source.href } : {}), labelBlock: source.labelBlock!, inlineStyle: source.inlineStyle, classNames: source.classNames, iconFallbackBlock: source.iconFallbackBlock }))
    const groups: RouteDrawingInputs['groups'][number][] = [], references = new Map<Group, number>()
    const group = (source: Group): number => {
      const previous = references.get(source); if (previous !== undefined) return previous
      const row = this.#body(source), at = groups.length, children: number[] = []
      references.set(source, at); groups.push({ ...row, source, labelBlock: source.labelBlock!, headerHeight: source.headerHeight!, inlineStyle: source.inlineStyle, children })
      for (const child of source.children) children.push(group(child))
      return at
    }
    for (const value of final.groups) this.#groupRoots.push(group(value))
    const publicIds = positionedGraphEdgePublicIds(final)
    const edges = final.edges.map(edge => {
      const row = this.#edge(edge), presentation = { ...edge, publicId: publicIds.get(edge)! }
      return { owner: row.owner!, from: row.from!, to: row.to!, path: row.path!, label: row.label, labelPositionPresent: row.labelPresent, presentation, labelBlock: edge.labelBlock }
    })
    this.#drawing = { geometry, identities: this.identities, nodes, groups, edges, notes: [],
      point: at => this.point(at),
      transferConstruction: (at, target) => transferConstructedBundleRoute(this.#edge(final.edges[at]!).construction, target),
      withJournal<T>(run: () => T): T { const frame = geometry.checkpoint(); try { const value = run(); geometry.commit(frame); return value } catch (error) { geometry.rollback(frame); throw error } },
    }
    return this.#drawing
  }
  /** Completed source assembly over the same live drawing columns. */
  result() {
    return { geometry: this.geometry, identities: this.identities, canvas: this.#canvas!, title: this.#title, uncertifiedLayout: this.#report,
      nodes: this.#final!.nodes, groups: this.#final!.groups, edges: this.#final!.edges, drawing: this.drawing(), groupRoots: this.#groupRoots,
      rootFields: this.#rootFields, titleFields: this.#titleFields,
      fields: (value: Body | Edge) => this.#fields.get(value)!,
      frame: (body: Body) => this.frame(body), points: (edge: Edge) => this.points(edge), label: (edge: Edge) => this.label(edge),
    }
  }
}

/** Every source retry owns its actual geometry and plain semantic records.
 * The caller names the lane controller: a flowchart with `layout: swimlane`
 * reaches it on demand in the lazy browser build, a swimlane diagram directly.
 * Layout hints are resolved here, against the whole graph, before it splits
 * into lanes and before any retry. */
export function createSwimlaneStorage(lanes: typeof layoutSwimlaneGeometry, graph: MermaidGraph, options: SwimlaneOptions = {}, diagramTitle?: string, source = '') {
  const resolved = options.layoutHints ? { ...options, placementHints: resolveLayoutHints(graph, options.layoutHints) } : options
  return produceSwimlane(graph, (channelled, gaps) => lanes<Node, Group, Edge, SwimlaneGeometry>(graph, resolved, diagramTitle, channelled, gaps, style => new SwimlaneGeometry(style, source).access()).result())
}

/** Original uniform title translation, without a positioned graph facade. */
function translateGraphGeometryY<Node, Edge, Group, Note>(read: {
  nodes(): readonly Node[]; groups(): readonly Group[]; edges(): readonly Edge[]; notes(): readonly Note[]
  children(group: Group): readonly Group[]
  move(subject: Node | Group | Note, dy: number): void
  translate(edge: Edge, dx: number, dy: number): void
}, dy: number): void {
  const moveGroup = (group: Group): void => {
    read.move(group, dy)
    for (const child of read.children(group)) moveGroup(child)
  }
  for (const node of read.nodes()) read.move(node, dy)
  for (const group of read.groups()) moveGroup(group)
  for (const edge of read.edges()) read.translate(edge, 0, dy)
  for (const note of read.notes()) read.move(note, dy)
}
