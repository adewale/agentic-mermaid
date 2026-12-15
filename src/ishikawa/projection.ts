import type { PositionedIshikawa } from './types.ts'
import type { FamilyPositionedProjectionContext, FamilyPositionedView } from '../agent/families.ts'
import type { Finite } from '../agent/types.ts'
import { f, toFinite, retainedLabelBounds, retainedLabelGeometry, labelContainerBounds, canvasOf } from '../positioned-views/geometry.ts'

type Path = Array<[Finite, Finite]>

/** Twice the signed area of (a, b, p): which side of the line a-b p lies on. */
const side = ([ax, ay]: readonly [number, number], [bx, by]: readonly [number, number], [px, py]: readonly [number, number]) => Math.sign((bx - ax) * (py - ay) - (by - ay) * (px - ax))

/** A branch ends on its parent's bone, where the drawing makes a T. Rounding
 * each end to the whole pixel on its own can carry the branch's end up to
 * half a pixel past the rounded bone, which the public view then reads as a
 * crossing the ink does not draw (official Ishikawa #0's "Shutter speed too
 * slow" tick, 0.4px past the Process bone at Inter's widths). Step the end
 * back toward its own start, a pixel at a time, until it lies on the bone or
 * on its start's side of it. */
function keepEndOnParentBone(path: Path, parent: Path | undefined): Path {
  if (!parent || parent.length !== 2 || path.length !== 2) return path
  const [start, end] = path as [[Finite, Finite], [Finite, Finite]]
  const [a, b] = parent as [[Finite, Finite], [Finite, Finite]]
  const from = side(a, b, start)
  if (from === 0) return path
  const step = Math.sign(start[0] - end[0])
  if (step === 0) return path
  let x: number = end[0]
  for (let guard = 0; side(a, b, [x, end[1]]) === -from && guard < 2; guard++) x += step
  return [start, [toFinite(x), end[1]]]
}

export function projectIshikawaPositioned({ positioned: p }: FamilyPositionedProjectionContext<PositionedIshikawa>): FamilyPositionedView {
  const paths = new Map(p.branches.map(branch => [branch.from, branch.points.map((point): [Finite, Finite] => [f(point.x), f(point.y)])]))
  return {
    version: 1,
    bounds: { w: f(p.width), h: f(p.height) },
    nodes: p.nodes.map(item => ({ id: item.node.id, x: f(item.x), y: f(item.y), w: f(item.width), h: f(item.height), shape: 'rectangle', label: item.node.label, role: item.depth <= 1 ? 'box' : 'labelled-mark', ...retainedLabelGeometry(item.block, item.x + item.width / 2, item.y + item.height / 2, item) })),
    edges: p.branches.map(branch => ({ id: branch.id, from: branch.from, to: branch.to, path: keepEndOnParentBone(paths.get(branch.from)!, paths.get(branch.to)) })),
    groups: [],
    labels: p.title ? [{ id: 'title', text: p.title.text, bounds: retainedLabelBounds(p.title.block, p.title.x, p.title.y), container: labelContainerBounds(canvasOf(p)) }] : [],
  }
}
