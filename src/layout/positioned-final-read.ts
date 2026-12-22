import { rectangleFromBox } from '../shared/frame-containment.ts'
import { labelRectangle } from '../shared/edge-label-geometry.ts'
import { graphGroupHeader, routeEntersOrLeavesGroup } from '../graph-group-header.ts'
import { positionedEdgeWarningIds } from '../shared/edge-selectors.ts'
import type { PositionedGraph, PositionedGroup } from '../types.ts'
import type { ResolvedRenderStyle } from '../styles.ts'
import type { FinalLayoutRead } from './certification.ts'

export function positionedFinalRead(positioned: PositionedGraph, style: ResolvedRenderStyle): FinalLayoutRead<PositionedGraph['nodes'][number], PositionedGraph['edges'][number], PositionedGroup, NonNullable<PositionedGraph['notes']>[number]> {
  return { get nodes() { return positioned.nodes }, get edges() { return positioned.edges }, get groups() { return positioned.groups }, get notes() { return positioned.notes ?? [] },
    nodeId: node => node.id, nodeLabel: node => node.label, nodeBlock: node => node.labelBlock, nodeFrame: rectangleFromBox, nodeBox: node => node,
    groupId: group => group.id, groupLabel: group => group.label, groupBlock: group => group.labelBlock, groupFrame: rectangleFromBox, groupBox: group => group, groupWidth: group => group.width, entersOrLeaves: routeEntersOrLeavesGroup,
    children: group => group.children, membership: group => group.nodeIds, retainMembership(group, members) { group.nodeIds = members },
    concurrency: group => group.concurrencyRegion, sideHeader: group => group.sideHeader, header: group => graphGroupHeader(group, style),
    edge: edge => edge, edgeBlock: edge => edge.labelBlock, points: edge => edge.points, label: edge => edge.labelPosition,
    labelFrame: edge => labelRectangle(edge, style), warnings() { const ids = positionedEdgeWarningIds(positioned.edges); return edge => ids.get(edge)! },
    noteId: note => note.id, noteBox: note => note, width: () => positioned.width, height: () => positioned.height, title: () => positioned.title,
  }
}

