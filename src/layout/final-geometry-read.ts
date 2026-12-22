import { segmentEntersBox, rectangleFromBox } from '../shared/frame-containment.ts'
import { labelRectangle } from '../shared/edge-label-geometry.ts'
import { graphGroupHeader, routeEntersOrLeavesGroup } from '../graph-group-header.ts'
import { positionedEdgeWarningIds } from '../shared/edge-selectors.ts'
import type { Point, PositionedGraph, PositionedGroup } from '../types.ts'
import type { ResolvedRenderStyle } from '../styles.ts'
import type { Rectangle } from '../shared/rectangle.ts'
import type { CertificationFinding, FinalLayoutRead } from './certification.ts'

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

export function positionedHeaderRouteFindings(positioned: PositionedGraph, style: ResolvedRenderStyle, ownership = true): CertificationFinding[] {
  return layoutHeaderRouteFindings(positionedFinalRead(positioned, style), ownership)
}

export function layoutHeaderRouteFindings<Node, Edge, Group, Note>(read: Pick<FinalLayoutRead<Node, Edge, Group, Note>, 'groups' | 'edges' | 'warnings' | 'concurrency' | 'header' | 'groupWidth' | 'groupId' | 'edge' | 'points' | 'sideHeader' | 'entersOrLeaves' | 'children'>, ownership = true): CertificationFinding[] {
  const failures: CertificationFinding[] = []
  const enters = (a: Point, b: Point, box: Rectangle): boolean => segmentEntersBox(a.x, a.y, b.x, b.y, box)
  const inside = (p: Point, box: Rectangle): boolean => p.x > box.x && p.x < box.right && p.y > box.y && p.y < box.bottom
  const warningId = read.warnings()
  const visit = (group: Group): void => {
    if (!read.concurrency(group)) {
      const { band, title } = read.header(group)
      if (!Number.isFinite(band.height) || band.height < 0) failures.push({ text: `group-header ${read.groupId(group)}: invalid retained height` })
      else if (band.height > 0 && read.groupWidth(group) > 0) for (const edge of read.edges) {
        if (read.edge(edge).style === 'invisible') continue
        const points = read.points(edge)
        let breach: string | undefined, crossed: number | undefined
        for (let index = 1; index < points.length && !breach; index++) {
          const a = points[index - 1]!, b = points[index]!
          if (!enters(a, b, band)) continue
          // A band is crossed across its width: vertically for a top band,
          // level for a side band.
          if (read.sideHeader(group) ? a.y !== b.y : a.x !== b.x) breach = `segment ${index} runs inside the header band`
          else if (enters(a, b, title)) breach = `segment ${index} crosses the header title`
          else crossed ??= index
        }
        if (!breach && points.length && (inside(points[0]!, band) || inside(points.at(-1)!, band))) breach = 'ends inside the header band'
        if (!breach && crossed !== undefined && ownership && !read.entersOrLeaves(group, points[0]!, points.at(-1)!)) breach = `segment ${crossed} crosses the header of a group it neither enters nor leaves`
        if (breach) {
          const text = `group-header ${read.groupId(group)}: edge ${read.edge(edge).source}->${read.edge(edge).target} ${breach}`
          failures.push({ text, drawable: { kind: 'groupHeaderBand', targets: [read.groupId(group), warningId(edge)], detail: text } })
        }
      }
    }
    read.children(group).forEach(visit)
  }
  read.groups.forEach(visit)
  return failures
}

