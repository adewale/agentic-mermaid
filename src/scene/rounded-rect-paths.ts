// Fixed rounded-rectangle path templates for header bands and lanes. They are
// separate from the mark writer, which every family loads, because only the
// families that draw these bands read them.
import { collectNodePathLiteral, rawNodePathNumber, squareHeaderPathLiteral, roundedHeaderPathLiteral, type NodePathLiteralWrite } from './path-literal-writer.ts'
import { clampRadius, topRoundedRectOperands } from './svg-writer.ts'

/** Path for a header band with rounded top corners and a square bottom. */
export function topRoundedRectPath(x: number, y: number, width: number, height: number, radius: number): string {
  const p = topRoundedRectOperands(x, y, width, height, radius), r = p.r
  return collectNodePathLiteral(write => {
    if (r === 0) squareHeaderPathLiteral(write, rawNodePathNumber, p.x, p.y, p.right, p.bottom)
    else roundedHeaderPathLiteral(write, rawNodePathNumber, p.x, p.y, p.right, p.bottom, r, p.topStart, p.topEnd, p.shoulderY)
  })
}

export type LanePathCommand = 'M' | 'H' | 'V' | 'A' | 'Z'
export type LanePathObserver = (command: LanePathCommand, args: readonly number[]) => void
/** Literal spelling shared by the fixed source lane templates. */
export function visitGroupLanePathCommand(command: LanePathCommand, args: readonly number[], write: NodePathLiteralWrite, observe?: LanePathObserver): void {
  observe?.(command, args)
  if (command !== 'M' && command !== 'H' && command !== 'V' && command !== 'A') { write('Z', 'command'); return }
  write(command, 'command')
  const n = (at: number) => write(`${args[at]}`, 'number'), comma = () => write(',', 'separator'), space = () => write(' ', 'separator')
  if (command === 'M') { n(0); comma(); n(1) }
  else if (command === 'H' || command === 'V') n(0)
  else if (command === 'A') { n(0); comma(); n(1); space(); n(2); space(); n(3); space(); n(4); space(); n(5); comma(); n(6) }
}
export function groupLanePathCommand(command: LanePathCommand, args: readonly number[], observe?: LanePathObserver): string {
  return collectNodePathLiteral(write => visitGroupLanePathCommand(command, args, write, observe))
}

/** The original lane controller; default output and owned reads share it. */
export function visitLanePathLiteral(program: (command: LanePathObserver) => void, write: NodePathLiteralWrite, observe?: LanePathObserver): void {
  let first = true
  program((command, args) => {
    if (!first) write(' ', 'separator')
    first = false
    visitGroupLanePathCommand(command, args, write, observe)
  })
}

export function visitSideRoundedRectPath(x: number, y: number, width: number, height: number, radius: number, side: 'left' | 'right', command: LanePathObserver): void {
  const r = clampRadius(radius, width, height / 2)
  const cmd = (name: LanePathCommand, ...args: number[]) => command(name, args)
  if (r === 0) { cmd('M', x, y); cmd('H', x + width); cmd('V', y + height); cmd('H', x); cmd('Z'); return }
  if (side === 'left') {
    cmd('M', x + r, y); cmd('H', x + width); cmd('V', y + height); cmd('H', x + r); cmd('A', r, r, 0, 0, 1, x, y + height - r); cmd('V', y + r); cmd('A', r, r, 0, 0, 1, x + r, y); cmd('Z')
  } else {
    cmd('M', x, y); cmd('H', x + width - r); cmd('A', r, r, 0, 0, 1, x + width, y + r); cmd('V', y + height - r); cmd('A', r, r, 0, 0, 1, x + width - r, y + height); cmd('H', x); cmd('Z')
  }
}

/** A band down the left or right side of a rounded frame: its outer corners
 * follow the frame's, its inner ones are square. */
export function sideRoundedRectPath(x: number, y: number, width: number, height: number, radius: number, side: 'left' | 'right', observe: LanePathObserver | undefined = undefined): string {
  return collectNodePathLiteral(write => visitLanePathLiteral(command => visitSideRoundedRectPath(x, y, width, height, radius, side, command), write, observe))
}
