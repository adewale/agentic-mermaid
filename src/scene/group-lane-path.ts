import type { PositionedGroup } from '../types.ts'
import type { Rectangle } from '../shared/rectangle.ts'
import { visitSideRoundedRectPath, visitLanePathLiteral, type LanePathObserver, type LanePathCommand } from './rounded-rect-paths.ts'
import { collectNodePathLiteral, type NodePathLiteralWrite } from './path-literal-writer.ts'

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

export function visitGroupLanePathLiteral(program: GroupLanePathProgram<GroupLaneFrame, Rectangle>, write: NodePathLiteralWrite, observe?: LanePathObserver): void {
  const frame = program.frame
  visitLanePathLiteral(command => {
    if (program.kind === 'corner-rounded-rect') cornerRoundedRectCommands(frame.x, frame.y, frame.width, frame.height, program.radius, program.corners, command)
    else if (program.kind === 'side-band') visitSideRoundedRectPath(frame.x, frame.y, frame.width, frame.height, program.radius, program.side, command)
    else poolLaneCommands(frame, program.metadata, program.band, program.radius, program.corners, command)
  }, write, observe)
}
export function groupLanePathData(program: GroupLanePathProgram<GroupLaneFrame, Rectangle>, observe: LanePathObserver | undefined = undefined): string {
  return collectNodePathLiteral(write => visitGroupLanePathLiteral(program, write, observe))
}

function cornerRoundedRectCommands(x: number, y: number, width: number, height: number, r: number, c: GroupLaneCorners, command: LanePathObserver): void {
  const x1 = x + width, y1 = y + height
  const tl = c.tl ? r : 0, tr = c.tr ? r : 0, br = c.br ? r : 0, bl = c.bl ? r : 0
  const cmd = (name: LanePathCommand, ...args: number[]) => command(name, args)
  if (tl + tr + br + bl === 0) { cmd('M', x, y); cmd('H', x1); cmd('V', y1); cmd('H', x); cmd('Z'); return }
  cmd('M', x + tl, y); cmd('H', x1 - tr); if (tr) cmd('A', tr, tr, 0, 0, 1, x1, y + tr)
  cmd('V', y1 - br); if (br) cmd('A', br, br, 0, 0, 1, x1 - br, y1)
  cmd('H', x + bl); if (bl) cmd('A', bl, bl, 0, 0, 1, x, y1 - bl)
  cmd('V', y + tl); if (tl) cmd('A', tl, tl, 0, 0, 1, x + tl, y)
  cmd('Z')
}
/** A rectangle whose named corners are rounded by `r`, the others square. */
export function cornerRoundedRectPath(x: number, y: number, width: number, height: number, r: number, c: GroupLaneCorners, observe: LanePathObserver | undefined = undefined): string {
  return collectNodePathLiteral(write => visitLanePathLiteral(command => cornerRoundedRectCommands(x, y, width, height, r, c, command), write, observe))
}

function poolLaneCommands(group: Pick<PositionedGroup, 'x' | 'y' | 'width' | 'height'>, metadata: Pick<PositionedGroup, 'poolLane' | 'sideHeader'>, band: Rectangle, r: number, c: GroupLaneCorners, command: LanePathObserver): void {
  const { x, y } = group, x1 = x + group.width, y1 = y + group.height
  const open = metadata.poolLane?.openSide
  const tl = c.tl ? r : 0, tr = c.tr ? r : 0, bl = c.bl ? r : 0
  const cmd = (name: LanePathCommand, ...args: number[]) => command(name, args)
  const arc = (radius: number, sweep: 0 | 1, toX: number, toY: number) => { if (radius) cmd('A', radius, radius, 0, 0, sweep, toX, toY) }
  if (open === 'bottom') {
    cmd('M', x, y1); cmd('V', y + tl); arc(tl, 1, x + tl, y); cmd('H', x1 - tr); arc(tr, 1, x1, y + tr); cmd('V', y1)
  } else if (open === 'right') {
    cmd('M', x1, y); cmd('H', x + tl); arc(tl, 0, x, y + tl); cmd('V', y1 - bl); arc(bl, 0, x + bl, y1); cmd('H', x1)
  } else cornerRoundedRectCommands(x, y, group.width, group.height, r, c, command)
  const side = metadata.sideHeader?.side
  if (side === 'left') { cmd('M', band.right, y); cmd('V', y1) }
  else if (side === 'right') { cmd('M', band.x, y); cmd('V', y1) }
  else { cmd('M', x, y + band.height); cmd('H', x1) }
}
/** The original open-side pool outline and its independent inner divider. */
export function poolLaneOutline(group: Pick<PositionedGroup, 'x' | 'y' | 'width' | 'height'>, metadata: Pick<PositionedGroup, 'poolLane' | 'sideHeader'>, band: Rectangle, r: number, c: GroupLaneCorners, observe: LanePathObserver | undefined = undefined): string {
  return collectNodePathLiteral(write => visitLanePathLiteral(command => poolLaneCommands(group, metadata, band, r, c, command), write, observe))
}
