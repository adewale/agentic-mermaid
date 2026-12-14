import { resolveMindmapIcon } from './icons.ts'
import { iconFallbackToken } from '../shared/icon-fallback.ts'
import type { MindmapDiagram, MindmapNode, PositionedMindmapDiagram, PositionedMindmapEdge, PositionedMindmapNode } from './types.ts'
import { diagramTitleBand, positionDiagramTitle } from '../styles.ts'
import type { ResolvedRenderStyle } from '../styles.ts'
import { MINDMAP_BRANCH_COLUMN_CLEARANCE, mindmapHorizontalBoundaryX, mindmapOutlineHolds } from './geometry.ts'
import { preparePixelText } from '../shared/prepared-text.ts'

export interface MindmapLayoutOptions {
  padding?: number
  textStyle?: Partial<Pick<ResolvedRenderStyle, 'nodeTextTransform' | 'nodeLetterSpacing' | 'nodeLabelFontSize' | 'nodeLabelFontWeight'>>
  maxNodeWidth?: number
  nodeGap?: number
  layerGap?: number
  /** Mermaid's force-directed default is represented by a deterministic bilateral tree. */
  layout?: 'radial' | 'tidy-tree'
}

const FONT_SIZE = 13
const FONT_WEIGHT = 500
/** Least room between a label and the outline of a circle, burst or cloud:
 * the outline's half stroke and a gap. */
const OUTLINE_LABEL_CLEARANCE = 4

export function layoutMindmap(diagram: MindmapDiagram, options: MindmapLayoutOptions = {}): PositionedMindmapDiagram {
  const padding = finite(options.padding, 32)
  const maxNodeWidth = finite(options.maxNodeWidth, 180)
  const nodeGap = finite(options.nodeGap, 40)
  const layerGap = finite(options.layerGap, 20)
  const entries = measureNodes(diagram.root, maxNodeWidth, options.textStyle)

  return options.layout === 'tidy-tree'
    ? layoutTidy(diagram, entries, padding, nodeGap, layerGap)
    : layoutBilateral(diagram, entries, padding, nodeGap, layerGap)
}

function measureNodes(root: MindmapNode, maxNodeWidth: number, style: MindmapLayoutOptions['textStyle']): Map<string, PositionedMindmapNode> {
  const entries = new Map<string, PositionedMindmapNode>()
  const measure = (node: MindmapNode, depth: number, parentId?: string): void => {
    const labelBlock = preparePixelText(node.label, { fontSize: style?.nodeLabelFontSize ?? FONT_SIZE, fontWeight: style?.nodeLabelFontWeight ?? FONT_WEIGHT, letterSpacing: style?.nodeLetterSpacing, transform: style?.nodeTextTransform, maxWidth: maxNodeWidth })
    const label = labelBlock.text
    const metrics = labelBlock
    let width = Math.max(56, metrics.width + 24)
    let height = Math.max(34, metrics.height + 18 + (node.icon ? 14 : 0))
    if (node.shape === 'circle') width = height = Math.max(width, height, 54)
    if (node.shape === 'bang' || node.shape === 'cloud') { width += 18; height += 10 }
    // A circle, burst or cloud grows about its centre until its painted
    // outline holds the label (drawn 5px lower under an icon) with
    // OUTLINE_LABEL_CLEARANCE to spare.
    const labelBox = (w: number, h: number) => ({ x0: (w - metrics.width) / 2, y0: (h - metrics.height) / 2 + (node.icon ? 5 : 0), x1: (w + metrics.width) / 2, y1: (h + metrics.height) / 2 + (node.icon ? 5 : 0) })
    for (let scale = 1, w = width, h = height; scale <= 4; scale += 0.02, w = width * scale, h = height * scale) {
      if (!mindmapOutlineHolds(node.shape, { x: 0, y: 0, width: w, height: h }, labelBox(w, h), OUTLINE_LABEL_CLEARANCE)) continue
      width = w
      height = h
      break
    }
    entries.set(node.id, {
      id: node.id, label, labelBlock,
      iconFallbackBlock: node.icon && !resolveMindmapIcon(node.icon) ? preparePixelText(iconFallbackToken(node.icon), { fontSize: 9, fontWeight: 400 }) : undefined,
      shape: node.shape, markdown: node.markdown, icon: node.icon, className: node.className,
      ...(parentId ? { parentId } : {}), depth, side: depth === 0 ? 'root' : 'right', x: 0, y: 0, width, height,
    })
    for (const child of node.children) measure(child, depth + 1, node.id)
  }
  measure(root, 0)
  return entries
}

function layoutTidy(
  diagram: MindmapDiagram,
  entries: Map<string, PositionedMindmapNode>,
  padding: number,
  nodeGap: number,
  layerGap: number,
): PositionedMindmapDiagram {
  const maxWidthAtDepth = widthsByDepth(entries)
  const xAtDepth = new Map<number, number>([[0, padding]])
  const maxDepth = Math.max(...Array.from(entries.values(), node => node.depth))
  for (let depth = 1; depth <= maxDepth; depth++) {
    xAtDepth.set(depth, xAtDepth.get(depth - 1)! + (maxWidthAtDepth.get(depth - 1) ?? 0) + layerGap)
  }
  stackSubtrees([diagram.root], padding, entries, nodeGap, positioned => {
    positioned.side = positioned.depth === 0 ? 'root' : 'right'
    positioned.x = xAtDepth.get(positioned.depth)!
  })
  normalizeY(entries, padding)
  return finish(diagram, entries, padding)
}

/**
 * Deterministic central layout. First-level subtrees are greedily balanced by
 * measured leaf-span, then each side is a tidy tree growing away from the root.
 * The side is assigned once at the root boundary and inherited, making an
 * impossible state (a subtree crossing through the root) unrepresentable.
 */
function layoutBilateral(
  diagram: MindmapDiagram,
  entries: Map<string, PositionedMindmapNode>,
  padding: number,
  nodeGap: number,
  layerGap: number,
): PositionedMindmapDiagram {
  const root = entries.get(diagram.root.id)!

  const subtreeSpan = (node: MindmapNode): number => {
    const own = entries.get(node.id)!.height
    if (node.children.length === 0) return own
    return Math.max(own, node.children.reduce((sum, child) => sum + subtreeSpan(child), 0) + nodeGap * (node.children.length - 1))
  }
  const left: MindmapNode[] = []
  const right: MindmapNode[] = []
  let leftWeight = 0
  let rightWeight = 0
  diagram.root.children.forEach((child, index) => {
    const weight = subtreeSpan(child) + nodeGap
    // Seed opposite sides, then greedily balance. Source order within each side
    // remains unchanged, so geometry is deterministic and serializer-stable.
    const chooseLeft = index === 1 || (index > 1 && leftWeight < rightWeight)
    if (chooseLeft) { left.push(child); leftWeight += weight } else { right.push(child); rightWeight += weight }
  })

  const assignSide = (node: MindmapNode, side: 'left' | 'right'): void => {
    entries.get(node.id)!.side = side
    node.children.forEach(child => assignSide(child, side))
  }
  left.forEach(node => assignSide(node, 'left'))
  right.forEach(node => assignSide(node, 'right'))

  // The former global width-per-depth table charged both sides for the widest
  // label on either side and then added a full 80px at every layer. A single
  // long right-hand label therefore created empty columns on the left and a
  // very wide, very short diagram. Size each side independently and right-align
  // left nodes / left-align right nodes within compact columns.
  const widthsFor = (side: 'left' | 'right'): Map<number, number> => {
    const widths = new Map<number, number>()
    for (const node of entries.values()) {
      if (node.side !== side) continue
      widths.set(node.depth, Math.max(widths.get(node.depth) ?? 0, node.width))
    }
    return widths
  }
  const leftWidths = widthsFor('left')
  const rightWidths = widthsFor('right')
  const sideExtent = (widths: Map<number, number>): number =>
    [...widths.values()].reduce((sum, width) => sum + width + layerGap, 0)
  root.x = padding + sideExtent(leftWidths)

  const xByDepth = (side: 'left' | 'right', widths: Map<number, number>): Map<number, number> => {
    const result = new Map<number, number>()
    let cursor = side === 'left' ? root.x : root.x + root.width
    const maxDepth = Math.max(0, ...widths.keys())
    for (let depth = 1; depth <= maxDepth; depth++) {
      const width = widths.get(depth) ?? 0
      if (side === 'left') {
        cursor -= layerGap + width
        result.set(depth, cursor)
      } else {
        cursor += layerGap
        result.set(depth, cursor)
        cursor += width
      }
    }
    return result
  }
  const leftX = xByDepth('left', leftWidths)
  const rightX = xByDepth('right', rightWidths)

  const placeSide = (roots: MindmapNode[], side: 'left' | 'right'): { min: number; max: number } => {
    const widths = side === 'left' ? leftWidths : rightWidths
    const positions = side === 'left' ? leftX : rightX
    const bottom = stackSubtrees(roots, padding, entries, nodeGap, positioned => {
      const columnX = positions.get(positioned.depth)!
      positioned.x = side === 'left'
        ? columnX + (widths.get(positioned.depth)! - positioned.width)
        : columnX
    })
    return { min: padding, max: Math.max(padding, bottom) }
  }

  const leftBounds = placeSide(left, 'left')
  const rightBounds = placeSide(right, 'right')
  const contentHeight = Math.max(root.height, leftBounds.max - leftBounds.min, rightBounds.max - rightBounds.min)
  root.y = padding + Math.max(0, (contentHeight - root.height) / 2)
  const alignSide = (roots: MindmapNode[], bounds: { min: number; max: number }): void => {
    if (roots.length === 0) return
    const sideHeight = bounds.max - bounds.min
    const delta = padding + (contentHeight - sideHeight) / 2 - bounds.min
    const shift = (node: MindmapNode): void => {
      entries.get(node.id)!.y += delta
      node.children.forEach(shift)
    }
    roots.forEach(shift)
  }
  alignSide(left, leftBounds)
  alignSide(right, rightBounds)
  normalizeY(entries, padding)
  return finish(diagram, entries, padding)
}

/**
 * Stack subtrees top-down from `top`, each in its own band: a horizontal
 * strip holding the subtree's root and every descendant, `nodeGap` from the
 * next band. A parent is centred on its first and last children; when it is
 * taller than they span, its children move down with it so the parent starts
 * at the band's top. Every node of one depth shares a column, so two bands
 * never share a node's room, and a branch, which runs between its parent's
 * and its child's centres, stays inside its parent's band. Returns the
 * bottom of the last band.
 */
function stackSubtrees(
  nodes: readonly MindmapNode[],
  top: number,
  entries: Map<string, PositionedMindmapNode>,
  nodeGap: number,
  placeX: (node: PositionedMindmapNode) => void,
): number {
  const shift = (node: MindmapNode, dy: number): void => {
    entries.get(node.id)!.y += dy
    node.children.forEach(child => shift(child, dy))
  }
  const place = (node: MindmapNode, bandTop: number): number => {
    const positioned = entries.get(node.id)!
    placeX(positioned)
    if (node.children.length === 0) {
      positioned.y = bandTop
      return bandTop + positioned.height
    }
    const childrenBottom = stackSubtrees(node.children, bandTop, entries, nodeGap, placeX)
    const centre = (child: MindmapNode) => entries.get(child.id)!.y + entries.get(child.id)!.height / 2
    positioned.y = (centre(node.children[0]!) + centre(node.children.at(-1)!)) / 2 - positioned.height / 2
    const overhang = bandTop - positioned.y
    if (overhang <= 0) return Math.max(childrenBottom, positioned.y + positioned.height)
    positioned.y = bandTop
    node.children.forEach(child => shift(child, overhang))
    return Math.max(childrenBottom + overhang, bandTop + positioned.height)
  }
  let cursor = top
  let bottom = top
  for (const node of nodes) {
    bottom = place(node, cursor)
    cursor = bottom + nodeGap
  }
  return bottom
}

function widthsByDepth(entries: Map<string, PositionedMindmapNode>): Map<number, number> {
  const widths = new Map<number, number>()
  for (const node of entries.values()) widths.set(node.depth, Math.max(widths.get(node.depth) ?? 0, node.width))
  return widths
}

function normalizeY(entries: Map<string, PositionedMindmapNode>, padding: number): void {
  const minY = Math.min(...Array.from(entries.values(), node => node.y))
  if (minY < padding) for (const node of entries.values()) node.y += padding - minY
}

function finish(
  diagram: MindmapDiagram,
  entries: Map<string, PositionedMindmapNode>,
  padding: number,
): PositionedMindmapDiagram {
  const edges: PositionedMindmapEdge[] = Array.from(entries.values()).flatMap(node => {
    if (!node.parentId) return []
    const parent = entries.get(node.parentId)!
    const leftward = node.side === 'left'
    const start = {
      x: mindmapHorizontalBoundaryX(parent, leftward ? 'left' : 'right'),
      y: parent.y + parent.height / 2,
    }
    const end = {
      x: mindmapHorizontalBoundaryX(node, leftward ? 'right' : 'left'),
      y: node.y + node.height / 2,
    }
    // The curve stops short of the child's column (every node of a depth is
    // aligned to the column's edge facing the root), by enough that its ink
    // cannot meet the outline ink of the child's siblings there; a straight
    // run along the child's centre line enters the column and reaches the
    // painted outline, which for a burst lies inside its box.
    const columnEdge = leftward ? node.x + node.width : node.x
    const join = { x: columnEdge + (leftward ? MINDMAP_BRANCH_COLUMN_CLEARANCE : -MINDMAP_BRANCH_COLUMN_CLEARANCE), y: end.y }
    // Keep cubic controls ordered between their endpoints. The old 24px
    // minimum (and 0.52 ratio) crossed controls on short parent/child gaps,
    // producing a visible hook immediately before otherwise straight branches.
    const bend = Math.abs(join.x - start.x) * 0.42
    const c1 = { x: start.x + (leftward ? -bend : bend), y: start.y }
    const c2 = { x: join.x + (leftward ? bend : -bend), y: join.y }
    const points = [start, c1, c2, join, end]
    return [{ from: parent.id, to: node.id, points, d: mindmapBranchPath(points) }]
  })
  const minX = Math.min(...Array.from(entries.values(), node => node.x))
  if (minX < padding) {
    const delta = padding - minX
    for (const node of entries.values()) node.x += delta
    for (const edge of edges) {
      edge.points.forEach(point => { point.x += delta })
      edge.d = mindmapBranchPath(edge.points)
    }
  }
  const width = Math.max(...Array.from(entries.values(), node => node.x + node.width)) + padding
  const height = Math.max(...Array.from(entries.values(), node => node.y + node.height)) + padding
  return {
    width, height,
    accessibilityTitle: diagram.accessibilityTitle,
    accessibilityDescription: diagram.accessibilityDescription,
    nodes: [...entries.values()], edges,
  }
}

/** The diagram's title takes a band above everything the layout placed. */
export function withMindmapTitle(
  positioned: PositionedMindmapDiagram,
  title: string | undefined,
  style: Pick<ResolvedRenderStyle, 'groupTextTransform' | 'groupLetterSpacing'>,
  options: { padding?: number } = {},
): PositionedMindmapDiagram {
  const band = diagramTitleBand(title, style)
  if (!band) return positioned
  const padding = finite(options.padding, 32)
  const dy = band.height
  const nodes = positioned.nodes.map(node => ({ ...node, y: node.y + dy }))
  const edges = positioned.edges.map(edge => {
    const points = edge.points.map(point => ({ x: point.x, y: point.y + dy }))
    return { ...edge, points, d: mindmapBranchPath(points) }
  })
  const width = Math.max(positioned.width, band.width + 2 * padding)
  return { ...positioned, width, height: positioned.height + dy, nodes, edges, title: positionDiagramTitle(band, width, padding) }
}

/** A branch's path: its cubic from the parent to the join, then the straight
 * run into the child. */
function mindmapBranchPath(points: readonly { x: number; y: number }[]): string {
  const [start, c1, c2, join, end] = points.map(point => `${round(point.x)} ${round(point.y)}`)
  return `M ${start} C ${c1} ${c2} ${join} L ${end}`
}

function finite(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback
}

function round(value: number): number { return Math.round(value * 1000) / 1000 }
