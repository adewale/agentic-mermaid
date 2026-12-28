import { DeferredDependencyError } from '../layout/certification-error.ts'

/** One statement of a family's own reading of its source, for telling its text
 * from an accTitle/accDescr directive (FamilyOperations.statements). */
export interface FamilyStatement {
  line: number
  /** Where it starts on `line`, and, for a family that takes `;` for a line
   * break, where it stops there. */
  column: number
  endColumn?: number
  /** Its last line: none up to there is a directive, where it is the family's own. */
  endLine: number
  /** False where the reader makes nothing of the text. Only a statement that
   * starts with one of the words without its colon needs the question asked. */
  own: boolean
}

type Statements = (lines: readonly string[], ends?: readonly number[]) => FamilyStatement[]

const COLONLESS = /^(\s*acc(?:Title|Descr))[^\S\r\n]+(?![\s:{])\S/i

/** The word `text` starts with, up to where its colon belongs, or undefined. */
export function colonlessWord(text: string): string | undefined {
  return COLONLESS.exec(text)?.[1]
}

/** `read`, or `refused` for a source the family's reader refuses: normalization
 * asks before the render and verify that report the refusal. */
export function readOr<T>(read: () => T, refused: T): T {
  try { return read() } catch (error) {
    if (error instanceof DeferredDependencyError) throw error
    return refused
  }
}

/** Reads by itself each line that starts with one of the words without its
 * colon, for a family whose parser refuses the whole source for one line it
 * cannot read. `read` answers false, or refuses, where the text is no
 * statement. */
export function statementsAlone(read: (text: string, line: number) => unknown): Statements {
  return (lines, ends) => lines.flatMap((text, line) => {
    if (colonlessWord(text) === undefined) return []
    const endLine = Math.max(line, ends?.[line] ?? line)
    return [{ line, column: 0, endLine, own: readOr(() => read(lines.slice(line, endLine + 1).join('\n').trim(), line) !== false, false) }]
  })
}

/** As statementsAlone, for an indented tree (Mindmap, Kanban), where a line
 * must also stand where a node can: the first node is the root (or the first
 * column), and no other is shallower. A Mindmap has one root, so there every
 * other node is deeper. */
export function treeStatements(header: RegExp, oneRoot: boolean, parse: (text: string) => unknown): Statements {
  return (lines, ends) => {
    const top = lines.findIndex(line => header.test(line))
    const nodes = lines.flatMap((line, at) => at > top && /^\s*(?!%%|:::)\S/.test(line) ? [{ at, depth: line.search(/\S/) }] : [])
    const root = nodes[0]
    const shallowest = nodes.slice(1).reduce((least, node) => Math.min(least, node.depth), Infinity)
    const under = (depth: number, above: number): boolean => oneRoot ? depth > above : depth >= above
    return statementsAlone((text, line) => root !== undefined
      && under(line === root.at ? shallowest : lines[line]!.search(/\S/), root.depth) && parse(text) !== false)(lines, ends)
  }
}
