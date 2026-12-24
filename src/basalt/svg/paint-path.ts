import { consumePathCharacters, createPathBoundsRead, type TypedPathSegment, typedPathArgumentCount } from '../../scene/bounds.ts'
import type { Rectangle } from '../../shared/rectangle.ts'
import type { PaintPathRead } from '../../scene/inspection.ts'
import { type NodePathLiteralWrite } from '../../scene/node-path-literals.ts'
import type { PaintPathRingSegments } from '../../scene/paint-certification.ts'
import type { CuratedIconPath } from '../../shared/curated-icon-programs.ts'

/** The checker's read of one curated icon path over its own command events:
 * shared source data, never a request's. */
export function curatedIconPathRead(signature: string, program: CuratedIconPath): Extract<PaintPathRead, { kind: 'owned' }> {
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
  return ({ kind: 'owned', signature, moveCount,
    bounds() { let bounds: Rectangle | undefined; segments(() => true, () => true, undefined, value => { bounds = value }); return bounds },
    segments(visit, work) { const result = segments(visit, work); return result },
    subpaths(visit, work) {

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
        if (!visit({ x, y }, last?.command === 'Z', read)) { return false }
      }
      return true
    },
  })
}

/** Original closed literal reader shared by genuine path occurrences. */
export function ownedLiteralPathRead(signature: string, literal: (write: NodePathLiteralWrite) => void): Extract<PaintPathRead, { kind: 'owned' }> {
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
  return ({ kind: 'owned', signature, moveCount,
    bounds() { let bounds: Rectangle | undefined; segments(() => true, () => true, undefined, value => { bounds = value }); return bounds },
    segments(visit, work) { const result = segments(visit, work); return result },
    subpaths(visit, work) {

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
        if (!visit({ x, y }, joined, read)) { return false }
      }
      return true
    },
  })
}
