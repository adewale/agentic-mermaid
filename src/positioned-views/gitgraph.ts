// Pure positioned-artifact projection shared by graphical and agent adapters.
import { rectangleFromEdges } from '../shared/rectangle.ts'
import type { PositionedGitGraphDiagram } from '../gitgraph/types.ts'
import type { FamilyPositionedProjectionContext, FamilyPositionedView } from '../agent/families.ts'
import type { Finite, RenderedLayoutEdge, RenderedLayoutGroup, RenderedLayoutNode } from '../agent/types.ts'
import { f, fSpan, canvasOf, labelContainerBounds, retainedLabelBounds } from './geometry.ts'
import { gitBranchIds } from '../gitgraph/branch-ids.ts'
import { gitCommitLabelPlacement } from '../gitgraph/layout.ts'
import { rotateBoxBounds } from '../shared/transformed-bounds.ts'

export function projectGitGraphPositioned({ positioned }: FamilyPositionedProjectionContext<PositionedGitGraphDiagram>): FamilyPositionedView {
  const nodes: RenderedLayoutNode[] = positioned.commits.map(commit => {
    const type = commit.customType ?? commit.type
    const block = commit.labelBlock
    const place = block && gitCommitLabelPlacement(block, positioned.direction, positioned.rotateCommitLabel, commit.labelSide)
    let labelBounds = block && place && positioned.showCommitLabel
      ? retainedLabelBounds(block, commit.x + place.dx, commit.y + place.dy - block.fontSize * 0.35, place.anchor)
      : undefined
    if (labelBounds && place && place.angle) {
      const bounds = rotateBoxBounds(rectangleFromEdges(labelBounds.x, labelBounds.y, labelBounds.x + labelBounds.w, labelBounds.y + labelBounds.h), { x: commit.x + place.dx, y: commit.y + place.dy }, place.angle)
      labelBounds = labelContainerBounds({ x: bounds.x, y: bounds.y, width: bounds.right - bounds.x, height: bounds.bottom - bounds.y })
    }
    return {
      id: commit.id,
      x: f(commit.x - 10),
      y: f(commit.y - 10),
      w: f(20),
      h: f(20),
      shape: type === 'CHERRY_PICK' ? 'diamond' : type === 'HIGHLIGHT' ? 'rectangle' : 'ellipse',
      label: commit.message || commit.id,
      labelVisibility: positioned.showCommitLabel ? 'visible' : 'hidden',
      labelBounds,
      labelContainer: labelContainerBounds(canvasOf(positioned)),
    }
  })
  const edges: RenderedLayoutEdge[] = positioned.edges.map((edge, index) => ({
    id: `edge#${index}:${edge.from}->${edge.to}`,
    from: edge.from,
    to: edge.to,
    path: edge.points.map(point => [f(point.x), f(point.y)] as [Finite, Finite]),
  }))
  const branchIds = gitBranchIds(positioned)
  const groups: RenderedLayoutGroup[] = positioned.showBranches
    ? positioned.branches.map(branch => {
        const commits = positioned.commits.filter(commit => commit.branch === branch.name)
        const minX = Math.min(branch.x1, branch.x2, ...commits.map(commit => commit.x - 10))
        const minY = Math.min(branch.y1, branch.y2, ...commits.map(commit => commit.y - 10))
        const maxX = Math.max(branch.x1, branch.x2, ...commits.map(commit => commit.x + 10))
        const maxY = Math.max(branch.y1, branch.y2, ...commits.map(commit => commit.y + 10))
        return {
          id: branchIds.get(branch.name)!,
          x: f(minX),
          y: f(minY),
          w: fSpan(minX, Math.max(1, maxX - minX)),
          h: fSpan(minY, Math.max(1, maxY - minY)),
          members: commits.map(commit => commit.id),
          label: branch.name,
        }
      })
    : []
  return { version: 1, nodes, edges, groups, bounds: { w: f(positioned.width), h: f(positioned.height) } }
}
