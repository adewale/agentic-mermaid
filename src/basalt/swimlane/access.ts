import type { swimlanePartitions } from '../../swimlane/model.ts'
import type { Direction, MermaidGraph, Point, PositionedEdge, PositionedGraph, PositionedGroup, PositionedNode } from '../../types.ts'
import type { Rectangle } from '../../shared/rectangle.ts'
import type { ResolvedRenderStyle } from '../../styles.ts'
import type { ShapeRoutingInput } from '../../shape-outline.ts'
import type { layoutElkGraphPlacementSync } from '../../layout-engine.ts'
import type { BundledLabelCandidate } from '../../layout/passes/bundled-labels.ts'
import type { SwimlaneFieldWrite } from './controller.ts'

export type SwimlaneFrame = Pick<Rectangle, 'x' | 'y' | 'width' | 'height'>
export type SwimlaneNodeData = Omit<PositionedNode, keyof SwimlaneFrame>
export type SwimlaneEdgeData = Omit<PositionedEdge, 'points' | 'labelPosition'>
export type SwimlaneGroupData<Group> = Omit<PositionedGroup, keyof SwimlaneFrame | 'children'> & { children: Group[] }
export type SwimlaneOptions = NonNullable<Parameters<typeof layoutElkGraphPlacementSync>[1]>
export interface SwimlaneFinalRead<Node, Group, Edge> {
  width(): number
  height(): number
  nodes(): Node[]
  groups(): Group[]
  edges(): Edge[]
  title?: () => NonNullable<PositionedGraph['title']>
}
/** Required primitive boundary of the existing lane controller. Semantic
 * records have no coordinate or route getters in the direct producer. */
export interface SwimlaneAccess<Node extends SwimlaneNodeData, Group extends SwimlaneGroupData<Group>, Edge extends SwimlaneEdgeData, Result> {
  lanes?(lanes: ReturnType<typeof swimlanePartitions>): void
  /** A lane's tasks and nested groups, sized. The grid places them all unless
   * `arranged`: a group holding no task then has the box an ordinary layout
   * gives it. */
  measure(graph: MermaidGraph, options: SwimlaneOptions, style: ResolvedRenderStyle, arranged: boolean): { nodes: Node[]; groups: Group[] }
  edge(graph: MermaidGraph, source: MermaidGraph['edges'][number], index: number, style: ResolvedRenderStyle): Edge
  group(program: (write: SwimlaneFieldWrite) => void): Group
  frame(subject: Node | Group): SwimlaneFrame
  setFrame(subject: Node | Group, field: keyof SwimlaneFrame, value: number): void
  shape(subject: Node | Group): ShapeRoutingInput
  header(group: Group, style: ResolvedRenderStyle): { band: Rectangle; title: Rectangle }
  setGroupContents(group: Group, children: Group[], nodeIds: string[]): void
  setNodeIds(group: Group, nodeIds: string[]): void
  copy(edge: Edge, points: Point[]): Edge
  points(edge: Edge): Point[]
  route(edge: Edge, points: Point[], source: Node | Group, target: Node | Group): void
  label(edge: Edge): Point | undefined
  setLabel(edge: Edge, value: Point | undefined): void
  deleteLabel(edge: Edge): void
  candidates(edge: Edge, points: Point[], nodes: Node[], direction: Direction, style: ResolvedRenderStyle, admit: (edge: Edge, point: Point) => boolean): BundledLabelCandidate[]
  neighbor(edge: Edge, box: { x: number; y: number; w: number; h: number }, peers: Edge[]): boolean
  origin(nodes: Node[], edges: Edge[], groups: Group[], padding: number, style: ResolvedRenderStyle, halo: number): void
  translateY(nodes: Node[], edges: Edge[], groups: Group[], width: number, height: number, dy: number): void
  finish(read: SwimlaneFinalRead<Node, Group, Edge>, style: ResolvedRenderStyle, safety: SwimlaneOptions['layoutSafety']): Result
}
