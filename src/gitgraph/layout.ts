import { LayoutCertificationError } from '../layout/certification-error.ts'
import { orthogonalFallback, routeOrthogonal, type RouterDirection } from '../layout/orthogonal-router.ts'
import type { LayoutCertificationViolation } from '../layout/uncertified-layout.ts'
import type { InternalStyleFace } from '../scene/style-registry.ts'
import { compareCodePointStrings } from '../shared/deterministic-order.ts'
import { type PixelTextBlock, type PixelTextOptions, preparePixelText } from '../shared/prepared-text.ts'
import { rotateBoxBounds } from '../shared/transformed-bounds.ts'
import { FLOWCHART_STYLE_DEFAULTS, resolveRenderStyle } from '../styles.ts'
import { LINE_HEIGHT_RATIO } from '../text-metrics.ts'
import type { Point, RenderOptions } from '../types.ts'
import type { GitGraphDiagram, PositionedGitGraphBranch, PositionedGitGraphCommit, PositionedGitGraphDiagram, PositionedGitGraphEdge } from './types.ts'
import { gitGraphCommitLabel } from './types.ts'

/** Horizontal inset on each side of a commit-message pill. Shared with the
 * renderer so measured glyphs cannot touch or escape the rotated outline. */
export const GITGRAPH_COMMIT_LABEL_PADDING_X = 12

export function gitGraphText(text: string, fontSize: number, fontWeight: number, options: Partial<PixelTextOptions> = {}): PixelTextBlock {
  return preparePixelText(text, { display: 'literal', fontSize, fontWeight, ...options })
}

export function gitTagOffset(tags: readonly PixelTextBlock[], index: number): number {
  return -6 - tags[index]!.fontSize - tags.slice(0, index).reduce((sum, block) => sum + block.height + 5, 0) - (tags[index]!.height - tags[index]!.lineHeight) / 2
}

export function gitCommitLabelY(block: PixelTextBlock, direction: GitGraphDiagram['direction']): number {
  const extra = block.height - block.lineHeight
  // Preserve the established single-line baseline when theme font sizes
  // change; the occupied bounds, rather than an extra baseline shift, grow
  // the canvas. Additional authored lines stack clear of the commit mark.
  return direction === 'LR' ? 24 + extra : 4 + extra / 2
}

/** How far a commit mark reaches toward its turned label, plus a 2px gap:
 * a HIGHLIGHT square's corner (9 * sqrt 2) and its outline. */
const COMMIT_LABEL_COMMIT_CLEARANCE = 16
/** Half the branch rail's 3px stroke, plus a 2px gap. */
const COMMIT_LABEL_RAIL_CLEARANCE = 3.5
/** A label turned back runs toward its rail's branch label, whose 12px text
 * and background reach about 5.2px below the rail (paintedLabelBox): its
 * pill's box, outline included, starts clear of that. */
const COMMIT_LABEL_BRANCH_LABEL_CLEARANCE = 7

/** Where a commit's label is drawn, from the commit: its baseline anchor
 * point, text anchor and turn about that point. LR labels sit under the
 * commit, TB/BT labels to its right. Turned 45deg (rotateCommitLabel), a
 * label starts beside its commit and runs down and away: its pill's near
 * end (the label's own x = -padding) is clear of the rail and the commit
 * mark, and the rest of it runs on from there. On the `before` side it is
 * the mirror image, running down and back: text anchored at its end, turned
 * -45deg, and starting a little lower, clear of the branch label's text. */
export function gitCommitLabelPlacement(block: PixelTextBlock, direction: GitGraphDiagram['direction'], rotate: boolean, side: 'after' | 'before' = 'after'): { dx: number; dy: number; anchor: 'start' | 'middle' | 'end'; angle: number } {
  if (direction !== 'LR') return { dx: 14, dy: gitCommitLabelY(block, direction), anchor: 'start', angle: 0 }
  if (!rotate) return { dx: 0, dy: gitCommitLabelY(block, direction), anchor: 'middle', angle: 0 }
  const extra = block.height - block.lineHeight
  // Turned 45deg, the pill's top corner sits (padding + font size + half the
  // extra lines) * sqrt(1/2) above the anchor, and its near end lies on the
  // line x + y = -2 * padding * sqrt(1/2) through the anchor.
  const dy = (side === 'before' ? COMMIT_LABEL_BRANCH_LABEL_CLEARANCE : COMMIT_LABEL_RAIL_CLEARANCE) + (GITGRAPH_COMMIT_LABEL_PADDING_X + block.fontSize + extra / 2) * Math.SQRT1_2
  const dx = 2 * GITGRAPH_COMMIT_LABEL_PADDING_X * Math.SQRT1_2 + COMMIT_LABEL_COMMIT_CLEARANCE * Math.SQRT2 - dy
  return side === 'before' ? { dx: -dx, dy, anchor: 'end', angle: -45 } : { dx, dy, anchor: 'start', angle: 45 }
}

/** The pill behind a commit label, as its four corners. */
function commitLabelPill(commit: PositionedGitGraphCommit, direction: GitGraphDiagram['direction'], rotate: boolean, side: 'after' | 'before'): Point[] {
  const block = commit.labelBlock!, place = gitCommitLabelPlacement(block, direction, rotate, side)
  const extra = block.height - block.lineHeight, width = Math.max(18, block.width + GITGRAPH_COMMIT_LABEL_PADDING_X * 2)
  const left = place.anchor === 'middle' ? -width / 2 : place.anchor === 'end' ? GITGRAPH_COMMIT_LABEL_PADDING_X - width : -GITGRAPH_COMMIT_LABEL_PADDING_X
  const top = -block.fontSize - extra / 2, bottom = 6 + extra / 2, t = (place.angle * Math.PI) / 180, ax = commit.x + place.dx, ay = commit.y + place.dy
  return [[left, top], [left + width, top], [left + width, bottom], [left, bottom]].map(([u, v]) => ({ x: ax + u! * Math.cos(t) - v! * Math.sin(t), y: ay + u! * Math.sin(t) + v! * Math.cos(t) }))
}

/** Two convex polygons overlap: no edge normal of either separates them. */
function polygonsOverlap(a: readonly Point[], b: readonly Point[]): boolean {
  for (const shape of [a, b]) for (let i = 0; i < shape.length; i++) {
    const p = shape[i]!, q = shape[(i + 1) % shape.length]!, nx = p.y - q.y, ny = q.x - p.x
    if (nx === 0 && ny === 0) continue
    const pa = a.map(point => point.x * nx + point.y * ny), pb = b.map(point => point.x * nx + point.y * ny)
    if (Math.max(...pa) <= Math.min(...pb) || Math.max(...pb) <= Math.min(...pa)) return false
  }
  return true
}

/** A stroked segment as a convex outline `reach` wide on each side and past
 * each end. */
function strokeOutline(a: Point, b: Point, reach: number): Point[] {
  const length = Math.hypot(b.x - a.x, b.y - a.y) || 1, ux = (b.x - a.x) / length * reach, uy = (b.y - a.y) / length * reach
  return [{ x: a.x - ux - uy, y: a.y - uy + ux }, { x: b.x + ux - uy, y: b.y + uy + ux }, { x: b.x + ux + uy, y: b.y + uy - ux }, { x: a.x - ux + uy, y: a.y - uy - ux }]
}

/** Turned LR labels start beside their commit and run down and away, where a
 * connector often leaves the commit (it bends 14-36px beside it). A label
 * whose pill would cross a connector runs down and back instead, when that
 * side is clear of every connector, rail, commit mark, branch label and
 * other label; otherwise it keeps its usual side.
 *
 * Paint certification proves text clear of later filled artwork by
 * axis-aligned boxes, and a turned pill's box reaches well past its outline.
 * Turned back, it reaches toward the branch labels and earlier commits, so
 * that side is clear only when the pill's box misses the box of every branch
 * label, tag, commit mark and other pill (a pill's box holds its text). */
function chooseCommitLabelSides(commits: PositionedGitGraphCommit[], edges: readonly PositionedGitGraphEdge[], branches: readonly PositionedGitGraphBranch[], branchLabels: readonly TextBounds[], direction: GitGraphDiagram['direction'], rotate: boolean): void {
  if (direction !== 'LR' || !rotate) return
  const connectors = edges.flatMap(edge => edge.points.slice(1).map((point, i) => strokeOutline(edge.points[i]!, point, 1.5)))
  const rails = branches.map(branch => strokeOutline({ x: branch.x1, y: branch.y1 }, { x: branch.x2, y: branch.y2 }, COMMIT_LABEL_RAIL_CLEARANCE))
  const marks = commits.map(commit => boxOutline({ minX: commit.x, minY: commit.y, maxX: commit.x, maxY: commit.y }, COMMIT_LABEL_COMMIT_CLEARANCE))
  // Branch labels and tags as painted: background and text with its ink.
  const labels = [
    ...(branchLabels.length === 0 ? [] : branches).map((branch, index) => {
      const block = branch.labelBlock!, extra = block.height - block.lineHeight, x = branch.x1 - 10
      return paintedLabelBox(branchLabels[index]!, block, { minX: x - block.width - 10, minY: branch.y1 - block.fontSize - 1 - extra / 2, maxX: x, maxY: branch.y1 + 5 + extra / 2 })
    }),
    ...commits.flatMap(commit => commit.tags.map((_, index) => {
      const block = commit.tagBlocks![index]!, extra = block.height - block.lineHeight, x = commit.x + 14, y = commit.y + gitTagOffset(commit.tagBlocks!, index)
      return paintedLabelBox(measuredTextBounds(block, x, y, 10, 600, 'start', 0), block, { minX: x - 4, minY: y - block.fontSize - 1 - extra / 2, maxX: x + block.width + 6, maxY: y + 4 + extra / 2 })
    })),
  ]
  const pills = commits.map(commit => commit.labelBlock ? commitLabelPill(commit, direction, rotate, 'after') : undefined)
  const boxes = pills.map(pill => pill && boxOutline(outlineBox(pill)))
  // Connectors, marks, labels and pills are local: index them in a grid so
  // long histories stay near-linear. Rails are one per branch.
  const near = shapeGrid(), connectorGrid = near(connectors), markGrid = near(marks), labelGrid = near(labels), boxGrid = near(boxes)
  commits.forEach((commit, index) => {
    const usual = pills[index]
    if (!usual || !connectorGrid.query(usual).some(i => polygonsOverlap(usual, connectors[i]!))) return
    const back = commitLabelPill(commit, direction, rotate, 'before'), backBox = boxOutline(outlineBox(back), COMMIT_LABEL_OUTLINE_REACH)
    const clear = !rails.some(shape => polygonsOverlap(back, shape))
      && !connectorGrid.query(back).some(i => polygonsOverlap(back, connectors[i]!))
      && !labelGrid.query(backBox).some(i => polygonsOverlap(backBox, labels[i]!))
      && !markGrid.query(backBox).some(other => other !== index && polygonsOverlap(backBox, marks[other]!))
      && !boxGrid.query(backBox).some(other => other !== index && boxes[other] !== undefined && polygonsOverlap(backBox, boxes[other]!))
    if (!clear) return
    commit.labelSide = 'before'
    boxes[index] = boxOutline(outlineBox(back))
    boxGrid.add(boxes[index], index)
  })
}

/** Past a pill's outline: its 0.75px stroke, rounded up. */
const COMMIT_LABEL_OUTLINE_REACH = 1

/** A label's painted box: its background, and its text band with the most
 * glyph ink a bundled face draws past the advance box (up to 0.58em beyond
 * the end, 0.25em before the start, 0.13em below a 0.3em descent). */
function paintedLabelBox(text: TextBounds, block: PixelTextBlock, background: TextBounds): Point[] {
  const em = block.fontSize
  return boxOutline(unionBox(background, { minX: text.minX - 0.25 * em, minY: text.minY, maxX: text.maxX + 0.6 * em, maxY: text.maxY + 0.15 * em }))
}

function outlineBox(shape: readonly Point[]): TextBounds {
  const xs = shape.map(point => point.x), ys = shape.map(point => point.y)
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) }
}

function unionBox(a: TextBounds, b: TextBounds): TextBounds {
  return { minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) }
}

function boxOutline(box: TextBounds, grow = 0): Point[] {
  const x0 = box.minX - grow, y0 = box.minY - grow, x1 = box.maxX + grow, y1 = box.maxY + grow
  return [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
}

/** A uniform grid over polygon bounding boxes: `query` returns the indices of
 * shapes whose cells a polygon's box meets (a superset of its overlaps). */
function shapeGrid(cell = 64) {
  const span = (shape: readonly Point[]) => {
    const xs = shape.map(p => p.x), ys = shape.map(p => p.y)
    return [Math.floor(Math.min(...xs) / cell), Math.floor(Math.max(...xs) / cell), Math.floor(Math.min(...ys) / cell), Math.floor(Math.max(...ys) / cell)] as const
  }
  const bucketable = (x0: number, x1: number, y0: number, y1: number) => [x0, x1, y0, y1].every(Number.isSafeInteger) && (x1 - x0 + 1) * (y1 - y0 + 1) <= 64
  return (shapes: readonly (readonly Point[] | undefined)[]) => {
    const cells = new Map<string, number[]>(), wide: number[] = []
    const add = (shape: readonly Point[], index: number) => {
      const [x0, x1, y0, y1] = span(shape)
      // A shape spanning many cells, or beyond exact integer cells, is always a candidate.
      if (!bucketable(x0, x1, y0, y1)) { wide.push(index); return }
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
        const key = `${x},${y}`, list = cells.get(key)
        if (list) list.push(index)
        else cells.set(key, [index])
      }
    }
    shapes.forEach((shape, index) => { if (shape) add(shape, index) })
    return {
      add,
      query(shape: readonly Point[]): number[] {
        const [x0, x1, y0, y1] = span(shape), found = new Set<number>(wide)
        if (!bucketable(x0, x1, y0, y1)) return [...new Set([...cells.values()].flat().concat(wide))].sort((a, b) => a - b)
        for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (const index of cells.get(`${x},${y}`) ?? []) found.add(index)
        return [...found].sort((a, b) => a - b)
      },
    }
  }
}

export interface GitGraphLayoutOptions {
  padding?: number
  renderOptions?: RenderOptions
  styleFace?: Readonly<InternalStyleFace>
  showBranches?: boolean
  showCommitLabel?: boolean
  rotateCommitLabel?: boolean
  parallelCommits?: boolean
  /** Resolved themeVariables.commitLabelFontSize; shared with the renderer. */
  commitLabelFontSize?: number
}

export function layoutGitGraph(diagram: GitGraphDiagram, options: GitGraphLayoutOptions = {}): PositionedGitGraphDiagram {
  const padding = finite(options.padding, 44)
  const showBranches = options.showBranches !== false
  const showCommitLabel = options.showCommitLabel !== false
  const rotateCommitLabel = options.rotateCommitLabel !== false
  const commitLabelFontSize = finitePositive(options.commitLabelFontSize, 11)
  const style = resolveRenderStyle(options.renderOptions ?? {}, { ...FLOWCHART_STYLE_DEFAULTS, nodeLabelFontSize: commitLabelFontSize, nodeLabelFontWeight: 500, groupHeaderFontSize: 12, groupHeaderFontWeight: 600 }, options.styleFace)
  const tagStyle = resolveRenderStyle(options.renderOptions ?? {}, { ...FLOWCHART_STYLE_DEFAULTS, nodeLabelFontSize: 10, nodeLabelFontWeight: 600 }, options.styleFace)
  const titleStyle = resolveRenderStyle(options.renderOptions ?? {}, { ...FLOWCHART_STYLE_DEFAULTS, groupHeaderFontSize: 16, groupHeaderFontWeight: 600 }, options.styleFace)
  const prepareCommit = (commit: GitGraphDiagram['commits'][number]) => ({
    ...commit,
    labelBlock: gitGraphText(gitGraphCommitLabel(commit), style.nodeLabelFontSize, style.nodeLabelFontWeight, { transform: style.nodeTextTransform, letterSpacing: style.nodeLetterSpacing }),
    tagBlocks: commit.tags.map(tag => gitGraphText(tag, tagStyle.nodeLabelFontSize, tagStyle.nodeLabelFontWeight, { transform: tagStyle.nodeTextTransform, letterSpacing: tagStyle.nodeLetterSpacing })),
  })
  const preparedCommits = diagram.commits.map(prepareCommit)
  const titleBlock = diagram.title ? gitGraphText(diagram.title, titleStyle.groupHeaderFontSize, titleStyle.groupHeaderFontWeight, { transform: titleStyle.groupTextTransform, letterSpacing: titleStyle.groupLetterSpacing }) : undefined
  const titleHeight = titleBlock ? 40 - 16 * LINE_HEIGHT_RATIO + titleBlock.height : 0
  const orderedBranches = diagram.branches
    .map(branch => ({ ...branch, labelBlock: gitGraphText(branch.name, style.groupHeaderFontSize, style.groupHeaderFontWeight, { transform: style.groupTextTransform, letterSpacing: style.groupLetterSpacing }) }))
    .sort((a, b) => a.order - b.order || a.sequence - b.sequence || compareCodePointStrings(a.name, b.name))
  const laneByBranch = new Map(orderedBranches.map((branch, lane) => [branch.name, lane]))
  const commitById = new Map(preparedCommits.map(commit => [commit.id, commit]))
  const depth = new Map<string, number>()
  for (const commit of preparedCommits) {
    const level = commit.parents.length === 0 ? 0 : Math.max(...commit.parents.map(parent => depth.get(parent) ?? 0)) + 1
    depth.set(commit.id, level)
  }
  const axisIndex = (commit: (typeof diagram.commits)[number]): number => (options.parallelCommits ? depth.get(commit.id)! : commit.sequence)
  const maxAxis = Math.max(0, ...preparedCommits.map(axisIndex))
  const laneGap = Math.max(
    82,
    ...orderedBranches.map(branch => branch.labelBlock.height + 20),
    ...preparedCommits.map(commit => {
      const bounds = relativeCommitTextBounds(commit, diagram.direction, rotateCommitLabel, commitLabelFontSize, showCommitLabel)
      return bounds.maxY - bounds.minY + 20
    }),
  )
  const verticalLaneGap = Math.max(150, ...orderedBranches.map(branch => branch.labelBlock.width + 20))
  const commitGap = 94
  const branchLabelSpace = showBranches ? Math.max(80, ...orderedBranches.map(branch => branch.labelBlock.width + 24)) : 20

  // Pack chronological slots by the actual label/tag extents. A fixed 94px
  // stride made adjacent 45° messages overlap in Gitflow, backport, transit,
  // and CI/CD histories. This keeps topology order fixed while adding only the
  // space required by authored text.
  const axisExtents = new Map<number, TextBounds>()
  for (const commit of preparedCommits) {
    const axis = axisIndex(commit)
    const bounds = relativeCommitTextBounds(commit, diagram.direction, rotateCommitLabel, commitLabelFontSize, showCommitLabel)
    const previous = axisExtents.get(axis)
    axisExtents.set(
      axis,
      previous
        ? {
            minX: Math.min(previous.minX, bounds.minX),
            minY: Math.min(previous.minY, bounds.minY),
            maxX: Math.max(previous.maxX, bounds.maxX),
            maxY: Math.max(previous.maxY, bounds.maxY),
          }
        : bounds,
    )
  }
  const axisPositions = new Map<number, number>()
  const axisOrder = Array.from({ length: maxAxis + 1 }, (_, index) => (diagram.direction === 'BT' ? maxAxis - index : index))
  for (const [index, axis] of axisOrder.entries()) {
    const current = axisExtents.get(axis) ?? { minX: -10, minY: -10, maxX: 10, maxY: 10 }
    const low = diagram.direction === 'LR' ? current.minX : current.minY
    if (index === 0) {
      axisPositions.set(axis, diagram.direction === 'LR' ? Math.max(0, -low) : 0)
      continue
    }
    const previousAxis = axisOrder[index - 1]!
    const previous = axisExtents.get(previousAxis) ?? { minX: -10, minY: -10, maxX: 10, maxY: 10 }
    const previousPosition = axisPositions.get(previousAxis)!
    const high = diagram.direction === 'LR' ? previous.maxX : previous.maxY
    axisPositions.set(axis, Math.max(previousPosition + commitGap, previousPosition + high - low + 18))
  }
  const commitStart = padding + branchLabelSpace + 20
  const verticalStart = padding + titleHeight + 38
  const commits: PositionedGitGraphCommit[] = preparedCommits.map(commit => {
    const lane = laneByBranch.get(commit.branch) ?? 0
    const axis = axisIndex(commit)
    if (diagram.direction === 'LR') {
      return { ...commit, lane, x: commitStart + axisPositions.get(axis)!, y: padding + titleHeight + lane * laneGap }
    }
    return {
      ...commit,
      lane,
      x: padding + branchLabelSpace + lane * verticalLaneGap,
      y: verticalStart + axisPositions.get(axis)!,
    }
  })
  const positionedById = new Map(commits.map(commit => [commit.id, commit]))
  const relations: Array<Omit<PositionedGitGraphEdge, 'points'>> = []
  const extentByBranch = new Map<string, number>()
  for (const commit of commits) {
    const coordinate = diagram.direction === 'LR' ? commit.x : commit.y
    extentByBranch.set(commit.branch, Math.max(extentByBranch.get(commit.branch) ?? -Infinity, coordinate))
    // Public typed callers can construct a history directly; never emit two
    // coincident semantic relations for a duplicated parent tuple.
    for (const [index, parentId] of [...new Set(commit.parents)].entries()) {
      if (!positionedById.has(parentId)) continue
      const kind: PositionedGitGraphEdge['kind'] = index === 0 ? 'parent' : commit.source === 'cherry-pick' ? 'cherry-pick' : 'merge'
      relations.push({ from: parentId, to: commit.id, kind })
    }
  }
  const laneCoordinate = (lane: number) => (diagram.direction === 'LR' ? padding + titleHeight + lane * laneGap : padding + branchLabelSpace + lane * verticalLaneGap)
  const edges = routeGitGraphEdges(relations, positionedById, diagram.direction, laneCoordinate, diagram.direction === 'LR' ? laneGap : verticalLaneGap)
  const branches: PositionedGitGraphBranch[] = orderedBranches.map((branch, lane) => {
    const extent = extentByBranch.get(branch.name) ?? -Infinity
    if (diagram.direction === 'LR') {
      const y = padding + titleHeight + lane * laneGap
      return { ...branch, lane, x1: commitStart - 14, y1: y, x2: Math.max(commitStart, extent), y2: y }
    }
    const x = padding + branchLabelSpace + lane * verticalLaneGap
    return { ...branch, lane, x1: x, y1: padding + titleHeight - 14, x2: x, y2: Math.max(verticalStart, extent) }
  })
  let width: number
  let height: number
  if (diagram.direction === 'LR') {
    width = Math.max(padding * 2 + branchLabelSpace + 80, ...commits.map(commit => commit.x + (showCommitLabel ? Math.max(26, commit.labelBlock!.width * 0.75) : 18))) + padding
    height = padding * 2 + titleHeight + Math.max(0, orderedBranches.length - 1) * laneGap + 82 + (showCommitLabel ? commitLabelFontSize * 2 + 26 : 0)
  } else {
    width = padding * 2 + branchLabelSpace + Math.max(1, orderedBranches.length) * verticalLaneGap
    height = Math.max(padding * 2 + titleHeight + 80, ...commits.map(commit => commit.y + (showCommitLabel ? 38 : 18))) + padding
  }

  if (diagram.title) width = Math.max(width, titleBlock!.width + padding * 2)

  // Canvas bounds follow the text the renderer actually displays (message
  // fallback to id), including LR's 45° rotation. The old id-only estimate
  // clipped long authored messages even though their commit marks were inside.
  const branchLabelBounds = showBranches ? branches.map(branch => measuredTextBounds(branch.labelBlock!, diagram.direction === 'LR' ? branch.x1 - 10 : branch.x1, diagram.direction === 'LR' ? branch.y1 : branch.y1 - 16, 12, 600, diagram.direction === 'LR' ? 'end' : 'middle', 0)) : []
  if (showCommitLabel) chooseCommitLabelSides(commits, edges, branches, branchLabelBounds, diagram.direction, rotateCommitLabel)
  const textBounds = [
    ...commits.flatMap(commit => [
      ...(showCommitLabel ? [commitLabelBounds(commit, diagram.direction, rotateCommitLabel, commitLabelFontSize)] : []),
      ...commit.tags.map((tag, index) => measuredTextBounds(commit.tagBlocks![index]!, commit.x + 14, commit.y + gitTagOffset(commit.tagBlocks!, index), 10, 600, 'start', 0)),
    ]),
    ...branchLabelBounds,
  ]
  if (textBounds.length > 0) {
    const minX = Math.min(...textBounds.map(bounds => bounds.minX))
    const minY = Math.min(...textBounds.map(bounds => bounds.minY))
    const maxX = Math.max(...textBounds.map(bounds => bounds.maxX))
    const maxY = Math.max(...textBounds.map(bounds => bounds.maxY))
    const shiftX = minX < padding ? padding - minX : 0
    const reservedTitleBottom = padding + titleHeight
    const shiftY = minY < reservedTitleBottom ? reservedTitleBottom - minY : 0
    if (shiftX !== 0 || shiftY !== 0) {
      for (const commit of commits) {
        commit.x += shiftX
        commit.y += shiftY
      }
      for (const branch of branches) {
        branch.x1 += shiftX
        branch.x2 += shiftX
        branch.y1 += shiftY
        branch.y2 += shiftY
      }
      for (const edge of edges)
        for (const point of edge.points) {
          point.x += shiftX
          point.y += shiftY
        }
    }
    width = Math.max(width + shiftX, maxX + shiftX + padding)
    height = Math.max(height + shiftY, maxY + shiftY + padding)
  }
  // Scene IR and crisp SVG share exact geometry. Quantize once at the layout
  // boundary instead of letting SVG serialization round a different copy.
  for (const commit of commits) {
    commit.x = round3(commit.x)
    commit.y = round3(commit.y)
  }
  for (const branch of branches) {
    branch.x1 = round3(branch.x1)
    branch.y1 = round3(branch.y1)
    branch.x2 = round3(branch.x2)
    branch.y2 = round3(branch.y2)
  }
  for (const edge of edges)
    for (const point of edge.points) {
      point.x = round3(point.x)
      point.y = round3(point.y)
    }
  // Final route certification: the router avoids both failures, so a finding
  // here is a drawn-but-uncertified layout (verify: LAYOUT_UNCERTIFIED), or a
  // refusal under strict layout safety.
  const violations = gitGraphRouteViolations(commits, edges)
  if (violations.length > 0 && options.renderOptions?.layoutSafety === 'strict') {
    throw new LayoutCertificationError([{ strategy: GITGRAPH_ROUTE_STRATEGY, violations: violations.map(violation => `${violation.kind}: ${violation.detail}`) }])
  }
  return {
    width: round3(width),
    height: round3(height),
    direction: diagram.direction,
    ...(diagram.title ? { title: diagram.title, titleBlock } : {}),
    commits,
    branches,
    edges,
    accessibilityTitle: diagram.accessibilityTitle,
    accessibilityDescription: diagram.accessibilityDescription,
    showBranches,
    showCommitLabel,
    rotateCommitLabel,
    ...(violations.length > 0 ? { uncertifiedLayout: { status: 'uncertified' as const, strategy: GITGRAPH_ROUTE_STRATEGY, attempts: 1, violations } } : {}),
  }
}

// ---------------------------------------------------------------------------
// Connector routing. A connector between lanes bends; where it bends decides
// which lane it travels along, and a connector travelling along a lane past
// another commit reads as if it passed through that commit (a merge drawn
// through `hotfix` claims the wrong history). Each connector takes the first
// route that passes no commit but its own two and shares no collinear ink with
// another connector, except a trunk leaving or entering a commit both attach
// to (a fork from one commit, a join into one). Preference: a branch-off bends
// next to its parent and runs along its new, still-empty lane; a merge or
// cherry-pick runs along its source lane and bends next to its target; either
// may take the other's shape; otherwise the connector leaves its lane, runs in
// the gap beside the target lane, and bends into its target there.
// ---------------------------------------------------------------------------

const GITGRAPH_ROUTE_STRATEGY = 'gitgraph-lanes'
/** A connector keeps this far from the centre of any commit it does not join
 *  (commit marks reach 10px from their centre). */
const COMMIT_CLEARANCE = 12
/** Axis distances from a commit at which a connector may bend. Commits sit at
 *  least 94px apart along the axis, so no bend column of one commit can meet
 *  another commit's (2 × 36 < 94). */
const BEND_OFFSETS = [24, 36, 14] as const
/** Where a gap channel may run between two lanes, as a fraction of the gap. */
const GAP_FRACTIONS = [0.5, 0.35, 0.65, 0.25, 0.75] as const
/** Extra cost per pixel for each step down a list of preferred lines. */
const BEND_RANK_COST = 1e-3

type RoutePoint = { x: number; y: number }
type RouteCommit = Pick<PositionedGitGraphCommit, 'id' | 'lane' | 'x' | 'y'>

function routeGitGraphEdges(
  relations: ReadonlyArray<Omit<PositionedGitGraphEdge, 'points'>>,
  commitById: ReadonlyMap<string, RouteCommit>,
  direction: GitGraphDiagram['direction'],
  laneCoordinate: (lane: number) => number,
  laneGap: number,
): PositionedGitGraphEdge[] {
  const lr = direction === 'LR'
  const point = (along: number, across: number): RoutePoint => (lr ? { x: along, y: across } : { x: across, y: along })
  const along = (commit: RouteCommit) => (lr ? commit.x : commit.y)
  const across = (commit: RouteCommit) => (lr ? commit.y : commit.x)
  const space = new RouteSpace([...commitById.values()])
  const routed: Array<PositionedGitGraphEdge | undefined> = relations.map(() => undefined)
  const accepted: PositionedGitGraphEdge[] = []
  // Gitgraph states the lines a connector may use and ranks them; the shared
  // router finds the cheapest route along them that passes no other commit.
  // Every connector leaves and arrives along the lane axis. It may bend only
  // at the bend columns beside its two commits, and travel along its own two
  // lanes or a gap channel beside the target lane. A branch-off prefers to
  // bend beside its parent, a merge or cherry-pick beside its target, nearest
  // offset first; only a connector that cannot make two bends clear takes a
  // gap channel (four bends).
  const routeFor = (relation: Omit<PositionedGitGraphEdge, 'points'>): RoutePoint[] => {
    const from = commitById.get(relation.from)!, to = commitById.get(relation.to)!
    const start = { x: from.x, y: from.y }, end = { x: to.x, y: to.y }
    const sign = Math.sign(along(to) - along(from)) || 1
    const sides = from.lane === to.lane ? [1, -1] : [Math.sign(laneCoordinate(from.lane) - laneCoordinate(to.lane))]
    const gaps = sides.flatMap(side => GAP_FRACTIONS.map(fraction => across(to) + side * laneGap * fraction))
    const nearSource = BEND_OFFSETS.map(k => along(from) + sign * k), nearTarget = BEND_OFFSETS.map(k => along(to) - sign * k)
    const columns = relation.kind === 'parent' ? [...nearSource, ...nearTarget] : [...nearTarget, ...nearSource]
    // Each step down a preference list costs a little per pixel: far less
    // than a bend, and the equal-length alternatives differ only in it.
    const ranked = (lines: readonly number[]) => lines.map((at, rank) => ({ at, cost: rank * BEND_RANK_COST }))
    const lanes = [across(from), across(to), ...gaps]
    const channels = lr ? { x: columns, y: lanes } : { x: lanes, y: columns }
    const lineCosts = lr ? { x: ranked(columns), y: ranked(gaps) } : { x: ranked(gaps), y: ranked(columns) }
    const heading = (lr ? (sign > 0 ? 'E' : 'W') : (sign > 0 ? 'S' : 'N')) as RouterDirection
    // Only what lies where the route can run matters: the box its lines span.
    const corner = (alongs: readonly number[], acrosses: readonly number[], pick: (...values: number[]) => number) => point(pick(...alongs), pick(...acrosses))
    const alongs = [along(from), along(to), ...columns], acrosses = lanes
    const low = corner(alongs, acrosses, Math.min), high = corner(alongs, acrosses, Math.max)
    const obstacles = space.commitsNear(low, high, COMMIT_CLEARANCE).filter(commit => commit.id !== relation.from && commit.id !== relation.to)
      .map(commit => ({ x0: commit.x - COMMIT_CLEARANCE, y0: commit.y - COMMIT_CLEARANCE, x1: commit.x + COMMIT_CLEARANCE, y1: commit.y + COMMIT_CLEARANCE }))
    const nearby = space.edgesNear(low, high, 1).map(index => accepted[index]!)
    const request = { start, end, exit: heading, entry: heading, clearance: 0, channels, channelsOnly: true, lineCosts, obstacles }
    // Collinear ink with an earlier connector is refused, except the trunk
    // two connectors share from a commit both join (a fork or a join).
    const clear = (points: RoutePoint[]) => {
      const edge = { ...relation, points }
      return !space.passedCommit(edge) && space.nearbyEdges(edge).every(other => !connectorsShareInk(edge, accepted[other]!, commitById))
    }
    const shares = (other: PositionedGitGraphEdge) => [other.from, other.to].some(id => id === relation.from || id === relation.to)
    const segments = (edges: readonly PositionedGitGraphEdge[]) => edges.flatMap(edge => edge.points.slice(1).map((point, index) => [edge.points[index]!, point] as const))
    const keepOff = (edges: readonly PositionedGitGraphEdge[]) => ({ segments: segments(edges), separation: 1, gap: 0 })
    const attempts = [keepOff(nearby.filter(edge => !shares(edge))), keepOff(nearby)]
    let fallback: RoutePoint[] | undefined
    for (const avoid of attempts) {
      const route = routeOrthogonal({ ...request, avoid })?.map(point => ({ x: point.x, y: point.y }))
      if (!route) continue
      if (clear(route)) return route
      fallback ??= route
    }
    // Nothing clear: draw the preferred shape anyway, so certification
    // names what it passes.
    return (fallback ?? routeOrthogonal(request) ?? orthogonalFallback(request)).map(point => ({ x: point.x, y: point.y }))
  }
  // Same-lane links are fixed; branch-offs choose before merges and
  // cherry-picks, which have more freedom. Output keeps relation order.
  const rank = (relation: Omit<PositionedGitGraphEdge, 'points'>) => (commitById.get(relation.from)!.lane === commitById.get(relation.to)!.lane ? 0 : relation.kind === 'parent' ? 1 : 2)
  const order = relations.map((_, index) => index).sort((a, b) => rank(relations[a]!) - rank(relations[b]!) || a - b)
  for (const index of order) {
    const relation = relations[index]!
    const edge = { ...relation, points: routeFor(relation) }
    routed[index] = edge
    space.addEdge(edge, accepted.length)
    accepted.push(edge)
  }
  return routed as PositionedGitGraphEdge[]
}

function distanceToSegment(p: RoutePoint, a: RoutePoint, b: RoutePoint): number {
  const dx = b.x - a.x, dy = b.y - a.y, length2 = dx * dx + dy * dy
  const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length2))
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy)
}

/** Side of the square buckets that index commits and connector segments. */
const ROUTE_CELL = 64
/** Most buckets one segment is entered into; a larger, unsafe or non-finite
 *  span is kept in a list every check scans instead. */
const ROUTE_CELL_LIMIT = 4096

/**
 * Uniform buckets over commits and placed connector segments, so each route
 * check visits only nearby ink instead of every commit and every earlier
 * connector. A commit a segment passes lies within the segment's bounding box
 * widened by COMMIT_CLEARANCE, and two connectors share collinear ink only
 * where their boxes overlap, so the bucket search finds exactly what a full
 * scan finds; ties resolve by original order, as a scan would. Geometry too
 * large to bucket (huge configured sizes) falls back to scanning, so the
 * index never enumerates an unbounded or non-advancing range of buckets.
 */
class RouteSpace {
  private readonly commitCells = new Map<string, number[]>()
  private readonly edgeCells = new Map<string, number[]>()
  private readonly commitWide: number[] = []
  private readonly edgeWide: number[] = []
  private readonly edges: number[] = []
  constructor(private readonly commits: readonly RouteCommit[]) {
    commits.forEach((commit, index) => this.bucket(this.commitCells, this.commitWide, commit, commit, 0, index))
  }

  /** The first commit in document order, other than its own two, that the
   *  connector passes on its first segment that passes any. */
  passedCommit(edge: PositionedGitGraphEdge): RouteCommit | undefined {
    for (let i = 1; i < edge.points.length; i++) {
      const a = edge.points[i - 1]!, b = edge.points[i]!
      let first = Infinity
      this.visit(this.commitCells, this.commitWide, () => this.commits.keys(), a, b, COMMIT_CLEARANCE, index => {
        const commit = this.commits[index]!
        if (index < first && commit.id !== edge.from && commit.id !== edge.to && distanceToSegment(commit, a, b) < COMMIT_CLEARANCE) first = index
      })
      if (first !== Infinity) return this.commits[first]
    }
    return undefined
  }

  /** Commits whose centre lies in the box spanned by a and b, widened by
   *  margin, in document order. */
  commitsNear(a: RoutePoint, b: RoutePoint, margin: number): RouteCommit[] {
    const found = new Set<number>()
    this.visit(this.commitCells, this.commitWide, () => this.commits.keys(), a, b, margin, index => {
      const commit = this.commits[index]!
      if (commit.x >= Math.min(a.x, b.x) - margin && commit.x <= Math.max(a.x, b.x) + margin && commit.y >= Math.min(a.y, b.y) - margin && commit.y <= Math.max(a.y, b.y) + margin) found.add(index)
    })
    return [...found].sort((x, y) => x - y).map(index => this.commits[index]!)
  }

  /** Indices of added connectors with a segment near the box spanned by a
   *  and b, ascending. */
  edgesNear(a: RoutePoint, b: RoutePoint, margin: number): number[] {
    const found = new Set<number>()
    this.visit(this.edgeCells, this.edgeWide, () => this.edges.values(), a, b, margin, index => found.add(index))
    return [...found].sort((x, y) => x - y)
  }

  addEdge(edge: PositionedGitGraphEdge, index: number): void {
    this.edges.push(index)
    for (let i = 1; i < edge.points.length; i++) this.bucket(this.edgeCells, this.edgeWide, edge.points[i - 1]!, edge.points[i]!, 1, index)
  }

  /** Indices of added connectors with a segment near one of this edge's, ascending. */
  nearbyEdges(edge: PositionedGitGraphEdge): number[] {
    const found = new Set<number>()
    for (let i = 1; i < edge.points.length; i++) this.visit(this.edgeCells, this.edgeWide, () => this.edges.values(), edge.points[i - 1]!, edge.points[i]!, 1, index => found.add(index))
    return [...found].sort((a, b) => a - b)
  }

  /** The buckets a segment's widened box touches, or false when there are too
   *  many to enumerate (or its coordinates are not finite). */
  private cells(a: RoutePoint, b: RoutePoint, margin: number, each: (key: string) => void): boolean {
    const x0 = Math.floor((Math.min(a.x, b.x) - margin) / ROUTE_CELL), x1 = Math.floor((Math.max(a.x, b.x) + margin) / ROUTE_CELL)
    const y0 = Math.floor((Math.min(a.y, b.y) - margin) / ROUTE_CELL), y1 = Math.floor((Math.max(a.y, b.y) + margin) / ROUTE_CELL)
    if (![x0, x1, y0, y1].every(Number.isSafeInteger) || (x1 - x0 + 1) * (y1 - y0 + 1) > ROUTE_CELL_LIMIT) return false
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) each(`${x},${y}`)
    return true
  }

  private bucket(cells: Map<string, number[]>, wide: number[], a: RoutePoint, b: RoutePoint, margin: number, index: number): void {
    const bucketed = this.cells(a, b, margin, key => {
      const list = cells.get(key)
      if (!list) cells.set(key, [index])
      else if (list.at(-1) !== index) list.push(index)
    })
    if (!bucketed && wide.at(-1) !== index) wide.push(index)
  }

  /** Every item that may lie near the segment: its buckets' items and the
   *  unbucketed ones, or every item when the segment itself is too large. */
  private visit(cells: ReadonlyMap<string, number[]>, wide: readonly number[], all: () => Iterable<number>, a: RoutePoint, b: RoutePoint, margin: number, each: (index: number) => void): void {
    const keys: string[] = []
    if (!this.cells(a, b, margin, key => keys.push(key))) {
      for (const index of all()) each(index)
      return
    }
    for (const key of keys) for (const index of cells.get(key) ?? []) each(index)
    for (const index of wide) each(index)
  }
}

/** Whether two connectors draw collinear ink anywhere other than a trunk
 *  attached to a commit both of them join. */
function connectorsShareInk(a: PositionedGitGraphEdge, b: PositionedGitGraphEdge, commitById: ReadonlyMap<string, RouteCommit>): boolean {
  const trunks = [a.from, a.to].filter(id => id === b.from || id === b.to).map(id => sharedTrunk(a, b, commitById.get(id)!))
  for (let i = 1; i < a.points.length; i++) {
    for (let j = 1; j < b.points.length; j++) {
      const overlap = collinearOverlap(a.points[i - 1]!, a.points[i]!, b.points[j - 1]!, b.points[j]!)
      if (overlap && !trunks.some(trunk => onPolyline(overlap[0], trunk) && onPolyline(overlap[1], trunk))) return true
    }
  }
  return false
}

/** The ink two connectors draw identically from a commit both join: their
 *  common vertices from it, then the common part of the next segment when
 *  both continue in the same direction (a fork or a join). */
function sharedTrunk(a: PositionedGitGraphEdge, b: PositionedGitGraphEdge, commit: RouteCommit): RoutePoint[] {
  const fromCommit = (edge: PositionedGitGraphEdge) => (edge.from === commit.id ? edge.points : [...edge.points].reverse())
  const p = fromCommit(a), q = fromCommit(b)
  const trunk = [p[0]!]
  let i = 1
  while (i < p.length && i < q.length && samePoint(p[i]!, q[i]!)) trunk.push(p[i++]!)
  if (i < p.length && i < q.length) {
    const origin = trunk.at(-1)!
    const u = { x: p[i]!.x - origin.x, y: p[i]!.y - origin.y }, v = { x: q[i]!.x - origin.x, y: q[i]!.y - origin.y }
    const lu = Math.hypot(u.x, u.y), lv = Math.hypot(v.x, v.y)
    if (lu > 0 && lv > 0 && Math.abs(u.x / lu - v.x / lv) < 1e-6 && Math.abs(u.y / lu - v.y / lv) < 1e-6) trunk.push(lu < lv ? p[i]! : q[i]!)
  }
  return trunk
}

function samePoint(a: RoutePoint, b: RoutePoint): boolean {
  return Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5
}

function onPolyline(p: RoutePoint, points: readonly RoutePoint[]): boolean {
  if (points.length === 1) return samePoint(p, points[0]!)
  return points.slice(1).some((point, index) => onSegment(p, points[index]!, point))
}

/** The overlapping run of two axis-aligned segments on one line, if longer
 *  than a pixel. */
function collinearOverlap(a1: RoutePoint, a2: RoutePoint, b1: RoutePoint, b2: RoutePoint): [RoutePoint, RoutePoint] | undefined {
  const EPS = 0.5
  const horizontal = (p: RoutePoint, q: RoutePoint) => Math.abs(p.y - q.y) < EPS && Math.abs(p.x - q.x) >= EPS
  const vertical = (p: RoutePoint, q: RoutePoint) => Math.abs(p.x - q.x) < EPS && Math.abs(p.y - q.y) >= EPS
  if (horizontal(a1, a2) && horizontal(b1, b2) && Math.abs(a1.y - b1.y) < EPS) {
    const low = Math.max(Math.min(a1.x, a2.x), Math.min(b1.x, b2.x)), high = Math.min(Math.max(a1.x, a2.x), Math.max(b1.x, b2.x))
    return high - low > 1 ? [{ x: low, y: a1.y }, { x: high, y: a1.y }] : undefined
  }
  if (vertical(a1, a2) && vertical(b1, b2) && Math.abs(a1.x - b1.x) < EPS) {
    const low = Math.max(Math.min(a1.y, a2.y), Math.min(b1.y, b2.y)), high = Math.min(Math.max(a1.y, a2.y), Math.max(b1.y, b2.y))
    return high - low > 1 ? [{ x: a1.x, y: low }, { x: a1.x, y: high }] : undefined
  }
  return undefined
}

function onSegment(p: RoutePoint, a: RoutePoint, b: RoutePoint): boolean {
  return distanceToSegment(p, a, b) < 0.5
}

/** Final route findings over the drawn geometry: a connector passing a commit
 *  it does not join (`edgeThroughNode`) or sharing collinear ink with another
 *  connector away from a commit both join (`collinearEdges`). Edges are named
 *  `from->to`, as the layout certificate names them. */
export function gitGraphRouteViolations(commits: readonly RouteCommit[], edges: readonly PositionedGitGraphEdge[]): LayoutCertificationViolation[] {
  const commitById = new Map(commits.map(commit => [commit.id, commit]))
  const name = (edge: PositionedGitGraphEdge) => `${edge.from}->${edge.to}`
  const violations: LayoutCertificationViolation[] = []
  const space = new RouteSpace(commits)
  edges.forEach((edge, index) => space.addEdge(edge, index))
  edges.forEach((edge, index) => {
    const passed = space.passedCommit(edge)
    if (passed) violations.push({ kind: 'edgeThroughNode', targets: [name(edge), passed.id], detail: `${name(edge)} passes commit ${passed.id}` })
    for (const otherIndex of space.nearbyEdges(edge)) {
      const other = edges[otherIndex]!
      if (otherIndex > index && connectorsShareInk(edge, other, commitById)) violations.push({ kind: 'collinearEdges', targets: [name(edge), name(other)], detail: `${name(edge)} runs along ${name(other)}` })
    }
  })
  return violations
}

interface TextBounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

function relativeCommitTextBounds(commit: GitGraphDiagram['commits'][number] & { labelBlock?: PixelTextBlock; tagBlocks?: PixelTextBlock[] }, direction: GitGraphDiagram['direction'], rotate: boolean, fontSize: number, showCommitLabel: boolean): TextBounds {
  const bounds: TextBounds[] = [{ minX: -10, minY: -10, maxX: 10, maxY: 10 }]
  if (showCommitLabel) {
    const label = commit.labelBlock ?? gitGraphText(gitGraphCommitLabel(commit), fontSize, 500)
    const place = gitCommitLabelPlacement(label, direction, rotate)
    bounds.push(commitLabelBackgroundBounds(label, place.dx, place.dy, fontSize, place.anchor, place.angle))
  }
  const tagBlocks = commit.tagBlocks ?? commit.tags.map(tag => gitGraphText(tag, 10, 600))
  for (const [index, tag] of commit.tags.entries()) {
    const tagBounds = measuredTextBounds(tagBlocks[index]!, 14, gitTagOffset(tagBlocks, index), 10, 600, 'start', 0)
    bounds.push({ ...tagBounds, minX: tagBounds.minX - 4, maxX: tagBounds.maxX + 6, minY: tagBounds.minY - 2, maxY: tagBounds.maxY + 2 })
  }
  return {
    minX: Math.min(...bounds.map(bound => bound.minX)),
    minY: Math.min(...bounds.map(bound => bound.minY)),
    maxX: Math.max(...bounds.map(bound => bound.maxX)),
    maxY: Math.max(...bounds.map(bound => bound.maxY)),
  }
}

function commitLabelBounds(commit: PositionedGitGraphCommit, direction: GitGraphDiagram['direction'], rotate: boolean, fontSize: number): TextBounds {
  const label = commit.labelBlock ?? gitGraphText(gitGraphCommitLabel(commit), fontSize, 500)
  const place = gitCommitLabelPlacement(label, direction, rotate, commit.labelSide)
  return commitLabelBackgroundBounds(label, commit.x + place.dx, commit.y + place.dy, fontSize, place.anchor, place.angle)
}

function commitLabelBackgroundBounds(text: string | PixelTextBlock, x: number, baselineY: number, fontSize: number, anchor: 'start' | 'middle' | 'end', angle: number): TextBounds {
  const block = typeof text === 'string' ? gitGraphText(text, fontSize, 500) : text
  fontSize = block.fontSize
  const extraHeight = block.height - block.lineHeight
  const width = Math.max(18, block.width + GITGRAPH_COMMIT_LABEL_PADDING_X * 2)
  const left = anchor === 'middle' ? -width / 2 : anchor === 'end' ? GITGRAPH_COMMIT_LABEL_PADDING_X - width : -GITGRAPH_COMMIT_LABEL_PADDING_X
  const bounds = rotateBoxBounds({ x0: x + left, y0: baselineY - fontSize - extraHeight / 2, x1: x + left + width, y1: baselineY + 6 + extraHeight / 2 }, { x, y: baselineY }, angle)
  return { minX: bounds.x0, minY: bounds.y0, maxX: bounds.x1, maxY: bounds.y1 }
}

function measuredTextBounds(text: string | PixelTextBlock, x: number, baselineY: number, fontSize: number, fontWeight: number, anchor: 'start' | 'middle' | 'end', angle: number): TextBounds {
  const block = typeof text === 'string' ? gitGraphText(text, fontSize, fontWeight) : text
  fontSize = block.fontSize
  const extraHeight = block.height - block.lineHeight
  const width = block.width
  const left = anchor === 'middle' ? -width / 2 : anchor === 'end' ? -width : 0
  const top = -fontSize - extraHeight / 2
  const bottom = fontSize * 0.28 + extraHeight / 2
  const bounds = rotateBoxBounds({ x0: x + left, y0: baselineY + top, x1: x + left + width, y1: baselineY + bottom }, { x, y: baselineY }, angle)
  return { minX: bounds.x0, minY: bounds.y0, maxX: bounds.x1, maxY: bounds.y1 }
}

function finite(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback
}

function finitePositive(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000
}
