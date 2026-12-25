import type { LabelMetricsStyle } from '../route-geometry.ts'
import { ownsLayoutRouteInputs } from '../route-marker-clearance.ts'
import type { Point, PositionedEdge, PositionedGroup, PositionedNode } from '../../types.ts'
import type { ShapeRoutingInput } from '../../shape-outline.ts'
import type { TerminalPresentation } from '../terminal-assignment.ts'

export type PortLanePresentation = TerminalPresentation & Pick<PositionedEdge, 'labelBlock' | 'labelContent' | 'routeCertificate'>
export type PortLaneGroup = Pick<PositionedGroup, 'id' | 'x' | 'y' | 'width' | 'height' | 'headerHeight' | 'labelBlock' | 'concurrencyRegion'>
export interface PortLaneMetrics { portRate: number; crossings: number }
export interface PortLaneRead<Node, Edge, Group> {
  readonly nodes: readonly Node[]
  readonly edges: readonly Edge[]
  readonly groups: readonly Group[]
  id(node: Node): string
  shape(node: Node): ShapeRoutingInput
  edge(edge: Edge): PortLanePresentation
  points(edge: Edge): readonly Point[]
  label(edge: Edge): Point | undefined
  group(group: Group): PortLaneGroup
  children(group: Group): readonly Group[]
  ownsInputs(): boolean
  metrics?(): PortLaneMetrics
  crossings?(involved?: ReadonlySet<number>): number
  outgoing?(id: string): readonly Edge[]
  incoming?(id: string): readonly Edge[]
  nearNodes?(x: number, y: number, right: number, bottom: number): readonly Node[]
  nearEdges?(x: number, y: number, right: number, bottom: number): readonly Edge[]
}
export interface PortLaneStorage<Node, Edge, Group> extends PortLaneRead<Node, Edge, Group> {
  setAxis(node: Node, axis: 'x' | 'y', value: number): void
  setPoints(edge: Edge, points: readonly Point[]): void
  setLabel(edge: Edge, label: Point | undefined): void
  /** Storage owning a journal restores its own actual writes and counters. */
  checkpoint?(): { commit(): void; rollback(): void }
}
export interface PortLaneCheckpoint<Node, Edge, Group> {
  readonly before: PortLaneRead<Node, Edge, Group>
  commit(): void
  rollback(): void
}
export interface PortLaneAccess<Node, Edge, Group> extends PortLaneRead<Node, Edge, Group> {
  setAxis(node: Node, axis: 'x' | 'y', value: number): void
  setPoints(edge: Edge, points: readonly Point[]): void
  setLabel(edge: Edge, label: Point | undefined): void
  /** An unchanged route can also acquire a seated label in endpoint repair. */
  touchEdge(edge: Edge): void
  begin(): PortLaneCheckpoint<Node, Edge, Group>
}

/** Sparse before-values for the actual port-lane proposals, not a graph
 * clone. Direct storage rolls back its own point activity, rows and metrics. */
export function portLaneJournal<Node, Edge, Group>(storage: PortLaneStorage<Node, Edge, Group>): PortLaneAccess<Node, Edge, Group> {
  type Box = Pick<ShapeRoutingInput, 'x' | 'y' | 'width' | 'height'>
  type Frame = { boxes: Map<Node, Box>; routes: Map<Edge, readonly Point[]>; labels: Map<Edge, Point | undefined> }
  const frames: Frame[] = []
  const touchNode = (node: Node) => { for (const frame of frames) if (!frame.boxes.has(node)) { const { x, y, width, height } = storage.shape(node); frame.boxes.set(node, { x, y, width, height }) } }
  const touchEdge = (edge: Edge) => { for (const frame of frames) { if (!frame.routes.has(edge)) frame.routes.set(edge, storage.points(edge)); if (!frame.labels.has(edge)) frame.labels.set(edge, storage.label(edge)) } }
  return {
    ...storage,
    setAxis(node, axis, value) { touchNode(node); storage.setAxis(node, axis, value) },
    setPoints(edge, points) { touchEdge(edge); storage.setPoints(edge, points) },
    setLabel(edge, label) { touchEdge(edge); storage.setLabel(edge, label) },
    touchEdge,
    begin() {
      const owned = storage.checkpoint?.(), metrics = storage.metrics?.(), frame: Frame = { boxes: new Map(), routes: new Map(), labels: new Map() }
      frames.push(frame)
      const close = () => { if (frames.at(-1) !== frame) throw new Error('Port-lane checkpoint must close in LIFO order'); frames.pop() }
      return {
        before: { ...storage,
          shape: node => ({ ...storage.shape(node), ...frame.boxes.get(node) }),
          points: edge => frame.routes.get(edge) ?? storage.points(edge),
          label: edge => frame.labels.has(edge) ? frame.labels.get(edge) : storage.label(edge),
          crossings: undefined,
          ...(metrics ? { metrics: () => metrics } : {}),
        },
        commit() { close(); owned?.commit() },
        rollback() {
          close()
          if (owned) { owned.rollback(); return }
          for (const [node, box] of frame.boxes) { storage.setAxis(node, 'x', box.x); storage.setAxis(node, 'y', box.y) }
          for (const [edge, points] of frame.routes) storage.setPoints(edge, points)
          for (const [edge, label] of frame.labels) storage.setLabel(edge, label)
        },
      }
    },
  }
}

export function positionedRouteAccess(nodes: readonly PositionedNode[], edges: readonly PositionedEdge[], groups: readonly PositionedGroup[], style: LabelMetricsStyle) {
  return portLaneJournal<PositionedNode, PositionedEdge, PositionedGroup>({
    nodes, edges, groups, id: node => node.id, shape: node => node, edge: edge => edge, points: edge => edge.points, label: edge => edge.labelPosition,
    group: group => group, children: group => group.children, ownsInputs: () => ownsLayoutRouteInputs(edges, style),
    setAxis(node, axis, value) { node[axis] = value }, setPoints(edge, points: Point[]) { edge.points = points }, setLabel(edge, label) { edge.labelPosition = label },
  })
}
