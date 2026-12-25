import { consumePathCharacters, type TypedPathSegment } from '../../scene/bounds.ts'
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
  const ink: Array<TypedPathSegment & { charge: number }> = []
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
  // The reader's absolute L, Q and C commands include their controls in
  // the segment box. Quadratics elevate with the same operation order as
  // createPathBoundsRead. This retained segment is also what the endpoint
  // marker, card and text predicates read on their independently charged walks.
  let charged = 0
  for (const segment of commands.segments) {
    const from = last
    switch (segment.kind) {
      case 'line':
        literal += ' L'
        last = emit(segment.end, ',')
        segments.push({ kind: 'line', end: last })
        ink.push({ charge: literal.length - charged,
          bounds: rectangleFromEdges(Math.min(from.x, last.x), Math.min(from.y, last.y), Math.max(from.x, last.x), Math.max(from.y, last.y)),
          line: [from, last] })
        break
      case 'quadratic': {
        literal += ' Q'
        const control = emit(segment.control, ',')
        literal += ' '
        last = emit(segment.end, ',')
        segments.push({ kind: 'quadratic', control, end: last })
        const lift = (p: ScenePoint) => ({ x: p.x + 2 / 3 * (control.x - p.x), y: p.y + 2 / 3 * (control.y - p.y) })
        ink.push({ charge: literal.length - charged,
          bounds: rectangleFromEdges(Math.min(from.x, control.x, last.x), Math.min(from.y, control.y, last.y),
            Math.max(from.x, control.x, last.x), Math.max(from.y, control.y, last.y)),
          cubic: [from, lift(from), lift(last), last] })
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
        ink.push({ charge: literal.length - charged,
          bounds: rectangleFromEdges(Math.min(from.x, control1.x, control2.x, last.x), Math.min(from.y, control1.y, control2.y, last.y),
            Math.max(from.x, control1.x, control2.x, last.x), Math.max(from.y, control1.y, control2.y, last.y)),
          cubic: [from, control1, control2, last] })
        break
      }
    }
    charged = literal.length
  }
  const signature = formatSvgNumericAttribute('d', literal)
  if (signature.length !== literal.length) throw new TypeError('Written path disagrees with its actual literal program')

  // The numeric path reader takes the hull of command operands (including
  // control points) for these four absolute commands. A stroke intersection
  // query still visits real curve segments, in their original order.
  const bounds = rectangleFromEdges(left, top, right, bottom)
  const read: Path['segments'] = (visit, work) => {
    if (!ink.length) return consumePathCharacters(signature.length, work)
    for (const segment of ink) if (!consumePathCharacters(segment.charge, work) || !visit(segment)) return false
    return true
  }
  const path: Path = { kind: 'owned', signature, moveCount: 1, bounds: () => bounds, segments: read,
    subpaths: visit => visit(start, false, read) }
  return { path, start, last, segments, zeroLength: left === right && top === bottom }
}
