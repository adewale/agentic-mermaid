import { createPathBoundsRead, pathBounds, type PathCommandRead } from '../scene/bounds.ts'

/** A curated icon path as the shipped path lexer reads it: each command with
 * the source text it consumed. Joining the literals and the tail gives the
 * path back byte for byte. */
export interface CuratedIconPath { readonly events: readonly Readonly<{ literal: string; command: string; args: readonly number[] }>[]; readonly tail: string }

/** Run the shipped path lexer over one literal, recording each command with the
 * source text it consumed. Returns the unconsumed tail, or undefined when the
 * lexer does not admit the whole path. */
function readPathCommands(d: string, use: (literal: string, command: string, args: readonly number[]) => void): string | undefined {
  const reader = createPathBoundsRead()
  let offset = 0, previous = 0
  const recording: PathCommandRead = {
    get bounds() { return reader.bounds },
    command(command, args) { use(d.slice(previous, offset), command, args); previous = offset; return reader.command(command, args) },
  }
  const admitted = pathBounds(d, undefined, () => { offset++; return true }, recording) !== undefined
  return admitted && offset === d.length ? d.slice(previous) : undefined
}

const programs = new Map<string, CuratedIconPath>()
/** The command events of one curated path literal, read once and shared. The
 * literal tables in `architecture/icons.ts` and `mindmap/icons.ts` are the only
 * source; only Basalt reads the events, so the shipped renderer carries the
 * literals alone. */
export function curatedIconPath(literal: string): CuratedIconPath {
  let program = programs.get(literal)
  if (!program) {
    const events: Array<Readonly<{ literal: string; command: string; args: readonly number[] }>> = []
    const tail = readPathCommands(literal, (text, command, args) => { events.push(Object.freeze({ literal: text, command, args: Object.freeze([...args]) })) })
    if (tail === undefined) throw new TypeError('A curated icon path is not admitted by the path lexer')
    program = Object.freeze({ events: Object.freeze(events), tail })
    programs.set(literal, program)
  }
  return program
}
export function iconPathLiteral(program: CuratedIconPath): string { return program.events.map(event => event.literal).join('') + program.tail }
