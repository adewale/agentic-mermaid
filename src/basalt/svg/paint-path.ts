import { mapGroupLanePathProgram, visitGroupLanePathLiteral } from '../../scene/group-lane-path.ts'
import { visitGraphConnectorPathLiteral } from './connector-literal.ts'
import { consumePathCharacters, createPathBoundsRead, type TypedPathSegment, typedPathArgumentCount } from '../../scene/bounds.ts'
import type { Rectangle } from '../../shared/rectangle.ts'
import type { PaintPathRead } from '../../scene/inspection.ts'
import { documentPathLiteral, type NodePathLiteralWrite, roundedHeaderPathLiteral, squareHeaderPathLiteral, imageLandscapePathLiteral } from '../../scene/node-path-literals.ts'
import type { PaintPathRingSegments } from '../../scene/paint-certification.ts'
import { formatSvgNumber } from '../../shared/svg-number.ts'
import { readConstructedGraphPaintInputs, type WrittenGraphDocument } from './graph-document.ts'
import { visitSemanticPathRefs } from './semantic-path.ts'

/** Bind the existing checker's path reads to one actual written closed source
 * program. The d operand is only its signature; geometry is read from genuine
 * emitted refs. This does not authorize a complete receipt or arbitrary path. */
export function readWrittenGraphPath(output: WrittenGraphDocument, surfaceIndex: number): Extract<PaintPathRead, { kind: 'owned' }> {
  const verify = (): void => { readConstructedGraphPaintInputs(output) }
  verify()
  if (!Number.isSafeInteger(surfaceIndex) || surfaceIndex < 0) throw new TypeError('Invalid written path occurrence')
  const surface = output.surfaces[surfaceIndex]
  if (!surface || surface.pathData === undefined) throw new TypeError('Written occurrence has no closed path program')
  const geometry = surface.geometry, view = output.emission.surfaceGeometry, signature = surface.pathData
  if (geometry.kind === 'curated-icon') {
    const program = geometry.program
    const moveCount = program.events.filter(event => event.command.toUpperCase() === 'M').length
    const segments = (visit: (part: TypedPathSegment, arc?: readonly [number, number, number, number, number, number, number]) => boolean, work: () => boolean, selected?: number, measured?: (bounds: Rectangle | undefined) => void): boolean => {
      let command = '', args: readonly number[] = [], chunk = -1
      const reader = createPathBoundsRead(part => visit(part, command === 'A' ? [args[0]!, args[1]!, args[2]!, args[3]!, args[4]!, args[5]!, args[6]!] : undefined))
      for (const event of program.events) {
        if (event.command === 'M') chunk++
        if (selected !== undefined && selected !== chunk) continue
        if (!consumePathCharacters(event.literal.length, work)) return false
        command = event.command; args = event.args
        if (!reader.command(command, args)) return false
      }
      if ((selected === undefined || selected === chunk) && !consumePathCharacters(program.tail.length, work)) return false
      measured?.(reader.bounds)
      return reader.bounds !== undefined
    }
    return Object.freeze({ kind: 'owned', signature, moveCount,
      bounds() { verify(); let bounds: Rectangle | undefined; segments(() => true, () => true, undefined, value => { bounds = value }); verify(); return bounds },
      segments(visit, work) { verify(); const result = segments(visit, work); verify(); return result },
      subpaths(visit, work) {
        verify()
        // The original ring reader declines relative syntax before charging.
        if (moveCount > 16 || program.events.some(event => event.command !== event.command.toUpperCase())) return false
        let chunk = -1
        for (const [at, event] of program.events.entries()) {
          if (event.command !== 'M') continue
          chunk++
          const next = program.events.findIndex((part, index) => index > at && part.command === 'M'), last = program.events[(next < 0 ? program.events.length : next) - 1]
          const x = event.args[0], y = event.args[1]
          if (x === undefined || y === undefined) return false
          const selected = chunk, read: PaintPathRingSegments = (part, pay) => segments(part, pay, selected)
          if (!visit({ x, y }, last?.command === 'Z', read)) { verify(); return false }
        }
        verify(); return true
      },
    })
  }
  const point = (index: number) => ({ x: view.points.x[index]!, y: view.points.y[index]! })
  const literal = (write: NodePathLiteralWrite): void => {
    if (geometry.kind === 'group-lane-path') {
      const frame = (at: number): Rectangle => {
        const b = view.boxes
        if (b.owner[at] !== surface.declaredOwner || b.role[at] !== 'group') throw new TypeError('Written lane path lost its actual owner-bound frame')
        return { x: b.x[at]!, y: b.y[at]!, width: b.width[at]!, height: b.height[at]!, right: b.right[at]!, bottom: b.bottom[at]! }
      }
      visitGroupLanePathLiteral(mapGroupLanePathProgram(geometry.program, frame, frame), (part, kind) => write(kind === 'number' ? formatSvgNumber(Number(part)) : part, kind))
    } else if (geometry.kind === 'image-landscape') {
      const a = point(geometry.vertices[0]), b = point(geometry.vertices[1]), c = point(geometry.vertices[2]), d = point(geometry.vertices[3]), e = point(geometry.vertices[4])
      imageLandscapePathLiteral(write, String, a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y, e.x, e.y)
    } else if (geometry.kind === 'semantic-path') visitSemanticPathRefs(geometry.program, point, formatSvgNumber, write)
    else if (geometry.kind === 'document-path') {
      const start = point(geometry.start), top = point(geometry.topRight), shoulder = point(geometry.rightShoulder), first = point(geometry.firstControl), middle = point(geometry.middle), second = point(geometry.secondControl), left = point(geometry.leftShoulder)
      documentPathLiteral(write, formatSvgNumber, start.x, start.y, top.x, shoulder.y, first.x, first.y, middle.x, middle.y, second.x, second.y, left.x, left.y)
    } else if (geometry.kind === 'top-band') {
      if (geometry.topStart === undefined) squareHeaderPathLiteral(write, formatSvgNumber, geometry.x, geometry.y, geometry.right, geometry.bottom)
      else {
        if (geometry.topEnd === undefined || geometry.shoulderY === undefined) throw new TypeError('Written header lost its actual rounded operands')
        roundedHeaderPathLiteral(write, formatSvgNumber, geometry.x, geometry.y, geometry.right, geometry.bottom, geometry.radius, geometry.topStart, geometry.topEnd, geometry.shoulderY)
      }
    } else throw new TypeError('Written occurrence has no shared closed path literal program')
  }
  return ownedLiteralPathRead(verify, signature, literal)
}

/** Original closed literal reader shared by genuine path occurrences. */
function ownedLiteralPathRead(verify: () => void, signature: string, literal: (write: NodePathLiteralWrite) => void): Extract<PaintPathRead, { kind: 'owned' }> {
  let moveCount = 0, characters = 0
  literal((part, kind) => { characters += part.length; if (kind === 'command' && part === 'M') moveCount++ })
  if (characters !== signature.length) throw new TypeError('Written path disagrees with its actual literal program')

  // The source lexer charges each spelling BEFORE applying its numeric command.
  // Args are the current command's bounded working set, never a command roster.
  const segments = (visit: (segment: TypedPathSegment, arc?: readonly [number, number, number, number, number, number, number]) => boolean, work: () => boolean, selected?: number, measured?: (bounds: Rectangle | undefined) => void): boolean => {
    let complete = true, command = '', args: number[] = [], chunk = -1
    const reader = createPathBoundsRead(part => visit(part, command === 'A' ? [args[0]!, args[1]!, args[2]!, args[3]!, args[4]!, args[5]!, args[6]!] : undefined))
    literal((part, kind) => {
      if (!complete) return
      if (kind === 'command' && part === 'M') chunk++
      if (selected !== undefined && selected !== chunk) return
      if (!consumePathCharacters(part.length, work)) { complete = false; return }
      if (kind === 'separator') return
      if (kind === 'command') {
        if (args.length) { complete = false; return }
        command = part
        if (part === 'Z' && !reader.command(part, args)) complete = false
      } else {
        // These are scalar tokens from the source writer, not a d lexer.
        const value = Number(part)
        if (!Number.isFinite(value)) { complete = false; return }
        args.push(value)
        if (args.length === typedPathArgumentCount(command)) {
          if (!reader.command(command, args)) complete = false
          args = []
        }
      }
    })
    if (complete && args.length === 0) measured?.(reader.bounds)
    return complete && args.length === 0 && reader.bounds !== undefined
  }
  return Object.freeze({ kind: 'owned', signature, moveCount,
    bounds() { verify(); let bounds: Rectangle | undefined; segments(() => true, () => true, undefined, value => { bounds = value }); verify(); return bounds },
    segments(visit, work) { verify(); const result = segments(visit, work); verify(); return result },
    subpaths(visit, work) {
      verify()
      if (moveCount > 16) return false
      for (let selected = 0; selected < moveCount; selected++) {
        let chunk = -1, command = '', x: number | undefined, y: number | undefined, joined = false
        // The old subpath split/move/close inspection is uncharged. Retain only
        // this subpath's start and closure, not its points or serialized chunk.
        literal((part, kind) => {
          if (kind === 'command' && part === 'M') chunk++
          if (chunk !== selected) return
          if (kind === 'command') { command = part; joined = part === 'Z' }
          else if (kind === 'number' && command === 'M') {
            if (x === undefined) x = Number(part)
            else if (y === undefined) y = Number(part)
          }
        })
        if (x === undefined || y === undefined) return false
        const read: PaintPathRingSegments = (segment, pay) => segments(segment, pay, selected)
        if (!visit({ x, y }, joined, read)) { verify(); return false }
      }
      verify(); return true
    },
  })
}

/** Bind the actual graph path occurrence and emitted d value. No d is parsed
 * or reserialized for a separate source model. */
export function readWrittenGraphConnectorPath(output: WrittenGraphDocument, operationIndex: number): Extract<PaintPathRead, { kind: 'owned' }> {
  const verify = (): void => { readConstructedGraphPaintInputs(output) }
  verify()
  if (!Number.isSafeInteger(operationIndex) || operationIndex < 0) throw new TypeError('Invalid connector path occurrence')
  const operation = output.components.observation.operations[operationIndex], route = operation?.route
  if (!operation?.written || route?.kind !== 'path' || operation.pathData === undefined) throw new TypeError('Connector occurrence has no actual written path')
  const points = output.components.observation.geometry.points
  const literal = (write: NodePathLiteralWrite): void => visitGraphConnectorPathLiteral(route, (index, delimiter) => {
    write(formatSvgNumber(points.x[index]!), 'number'); write(delimiter, 'separator'); write(formatSvgNumber(points.y[index]!), 'number')
  }, write)
  return ownedLiteralPathRead(verify, operation.pathData, literal)
}
