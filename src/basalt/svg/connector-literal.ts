import { consumePathCharacters, createPathBoundsRead } from '../../scene/bounds.ts'
import type { ConnectorPathCommands, ConnectorPathProjectionSegment } from '../../scene/connector-geometry.ts'
import type { PaintPathRead } from '../../scene/inspection.ts'
import type { ScenePoint } from '../../scene/ir.ts'
import { rectangleFromEdges } from '../../shared/rectangle.ts'
import { formatSvgNumber, formatSvgNumericAttribute } from '../../shared/svg-number.ts'

type Path = Extract<PaintPathRead, { kind: 'owned' }>

/** Emit the connector's closed grammar directly into its ink record. A command
 * stores its written points and the number of characters up to its end. That
 * is enough to charge the exact reader budget before visiting the command,
 * without building tokens, replaying a lexer or parsing numbers again. */
export function writeConnectorPath(commands: ConnectorPathCommands) {
  const cubic = commands.syntax === 'cubic'
  let literal = cubic ? 'M ' : 'M'
  const ends: number[] = []
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
  const emit = (p: ScenePoint, separator: string): ScenePoint => {
    const sx = formatSvgNumber(p.x), sy = formatSvgNumber(p.y)
    const x = Number(sx), y = Number(sy)
    literal += sx + separator + sy
    left = Math.min(left, x); top = Math.min(top, y)
    right = Math.max(right, x); bottom = Math.max(bottom, y)
    return { x, y }
  }
  const start = emit(commands.start, cubic ? ' ' : ',')
  let last = start
  const segments: ConnectorPathProjectionSegment[] = []
  ends.push(literal.length)
  for (const segment of commands.segments) {
    switch (segment.kind) {
      case 'line':
        literal += ' L'
        last = emit(segment.end, ',')
        segments.push({ kind: 'line', end: last })
        break
      case 'quadratic': {
        literal += ' Q'
        const control = emit(segment.control, ',')
        literal += ' '
        last = emit(segment.end, ',')
        segments.push({ kind: 'quadratic', control, end: last })
        break
      }
      case 'cubic': {
        literal += ' C '
        const control1 = emit(segment.control1, ' ')
        literal += ', '
        const control2 = emit(segment.control2, ' ')
        literal += ', '
        last = emit(segment.end, ' ')
        segments.push({ kind: 'cubic', control1, control2, end: last })
        break
      }
    }
    ends.push(literal.length)
  }
  const signature = formatSvgNumericAttribute('d', literal)
  if (signature.length !== literal.length) throw new TypeError('Written path disagrees with its actual literal program')

  // The numeric path reader takes the hull of command operands (including
  // control points) for these four absolute commands. A stroke intersection
  // query still visits real curve segments, in their original order.
  const bounds = rectangleFromEdges(left, top, right, bottom)
  const read: Path['segments'] = (visit, work) => {
    const reader = createPathBoundsRead(visit)
    if (!consumePathCharacters(ends[0]!, work) || !reader.command('M', [start.x, start.y])) return false
    for (let i = 0; i < segments.length; i++) {
      if (!consumePathCharacters(ends[i + 1]! - ends[i]!, work)) return false
      const s = segments[i]!, { x, y } = s.end
      if (s.kind === 'line') {
        if (!reader.command('L', [x, y])) return false
      } else if (s.kind === 'quadratic') {
        if (!reader.command('Q', [s.control.x, s.control.y, x, y])) return false
      } else if (!reader.command('C', [s.control1.x, s.control1.y, s.control2.x, s.control2.y, x, y])) return false
    }
    return true
  }
  const path: Path = { kind: 'owned', signature, moveCount: 1, bounds: () => bounds, segments: read,
    subpaths: visit => visit(start, false, read) }
  return { path, start, last, segments, zeroLength: left === right && top === bottom }
}
