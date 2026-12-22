import type { PositionedGroup } from '../types.ts'
import type { Rectangle } from '../shared/rectangle.ts'
import { sideRoundedRectPath } from './svg-writer.ts'

export interface GroupLaneCorners { readonly tl: boolean; readonly tr: boolean; readonly br: boolean; readonly bl: boolean }
export type GroupLaneFrame = Pick<Rectangle, 'x' | 'y' | 'width' | 'height'>
/** Closed original lane templates over actual frame operands, not a path parser. */
export type GroupLanePathProgram<Frame, Band = Frame> =
  | Readonly<{ kind: 'corner-rounded-rect'; frame: Frame; radius: number; corners: GroupLaneCorners }>
  | Readonly<{ kind: 'pool-lane-outline'; frame: Frame; band: Band; radius: number; corners: GroupLaneCorners; metadata: Readonly<Pick<PositionedGroup, 'poolLane' | 'sideHeader'>> }>
  | Readonly<{ kind: 'side-band'; frame: Frame; radius: number; side: 'left' | 'right' }>

/** Rebind only the fixed template's actual frame operands. */
export function mapGroupLanePathProgram<A, B, C, D>(program: GroupLanePathProgram<A, B>, frame: (value: A) => C, band: (value: B) => D): GroupLanePathProgram<C, D> {
  if (program.kind === 'pool-lane-outline') return Object.freeze({ ...program, frame: frame(program.frame), band: band(program.band) })
  return Object.freeze({ ...program, frame: frame(program.frame) })
}

export function groupLanePathData(program: GroupLanePathProgram<GroupLaneFrame, Rectangle>): string {
  const frame = program.frame
  if (program.kind === 'corner-rounded-rect') return cornerRoundedRectPath(frame.x, frame.y, frame.width, frame.height, program.radius, program.corners)
  if (program.kind === 'side-band') return sideRoundedRectPath(frame.x, frame.y, frame.width, frame.height, program.radius, program.side)
  return poolLaneOutline(frame, program.metadata, program.band, program.radius, program.corners)
}

/** A rectangle whose named corners are rounded by `r`, the others square. */
export function cornerRoundedRectPath(x: number, y: number, width: number, height: number, r: number, c: GroupLaneCorners): string {
  const x1 = x + width, y1 = y + height
  const tl = c.tl ? r : 0, tr = c.tr ? r : 0, br = c.br ? r : 0, bl = c.bl ? r : 0
  if (tl + tr + br + bl === 0) return `M${x},${y} H${x1} V${y1} H${x} Z`
  return [
    `M${x + tl},${y}`, `H${x1 - tr}`, tr ? `A${tr},${tr} 0 0 1 ${x1},${y + tr}` : '',
    `V${y1 - br}`, br ? `A${br},${br} 0 0 1 ${x1 - br},${y1}` : '',
    `H${x + bl}`, bl ? `A${bl},${bl} 0 0 1 ${x},${y1 - bl}` : '',
    `V${y + tl}`, tl ? `A${tl},${tl} 0 0 1 ${x + tl},${y}` : '', 'Z',
  ].filter(Boolean).join(' ')
}

/** A pool lane's outline: its leading edge and sides, its far edge only where
 *  no later lane draws it as their shared divider, and its title band's inner
 *  edge. The pool's outer corners it holds are rounded by `r`. */
export function poolLaneOutline(group: Pick<PositionedGroup, 'x' | 'y' | 'width' | 'height'>, metadata: Pick<PositionedGroup, 'poolLane' | 'sideHeader'>, band: Rectangle, r: number, c: GroupLaneCorners): string {
  const { x, y } = group, x1 = x + group.width, y1 = y + group.height
  const open = metadata.poolLane?.openSide
  const tl = c.tl ? r : 0, tr = c.tr ? r : 0, bl = c.bl ? r : 0
  const arc = (radius: number, sweep: 0 | 1, toX: number, toY: number) => radius ? ` A${radius},${radius} 0 0 ${sweep} ${toX},${toY}` : ''
  // A lane that leaves its far edge open holds no corner on that edge.
  const frame = open === 'bottom'
    ? `M${x},${y1} V${y + tl}${arc(tl, 1, x + tl, y)} H${x1 - tr}${arc(tr, 1, x1, y + tr)} V${y1}`
    : open === 'right'
    ? `M${x1},${y} H${x + tl}${arc(tl, 0, x, y + tl)} V${y1 - bl}${arc(bl, 0, x + bl, y1)} H${x1}`
    : cornerRoundedRectPath(x, y, group.width, group.height, r, c)
  const side = metadata.sideHeader?.side
  const inner = side === 'left' ? `M${band.right},${y} V${y1}` : side === 'right' ? `M${band.x},${y} V${y1}` : `M${x},${y + band.height} H${x1}`
  return `${frame} ${inner}`
}

