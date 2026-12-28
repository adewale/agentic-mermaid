import { DeferredDependencyError } from '../layout/certification-error.ts'

/** Whether a line makes a statement of its family (FamilyOperations.statementReader). */
export type StatementReader = (text: string, line: number) => boolean

/** `read`, or `refused` for a source the family's reader refuses: normalization
 * asks before the render and verify that report the refusal. */
export function readOr<T>(read: () => T, refused: T): T {
  try { return read() } catch (error) {
    if (error instanceof DeferredDependencyError) throw error
    return refused
  }
}

/** A statement is what the family's own reader reads by itself: it answers
 * false, or refuses it, where the text is none. */
export function readsAlone(read: (text: string) => unknown): () => StatementReader {
  return () => text => readOr(() => read(text) !== false, false)
}

/** Every line is text of a family that has no other reading for it. */
export const readsEveryLine = (): StatementReader => () => true

/** An indented tree (Mindmap, Kanban), where a line must also stand where a
 * node can: the first node is the root (or the first column), and no other is
 * shallower. A Mindmap has one root, so there every other node is deeper. */
export function readsTreeNode(header: RegExp, oneRoot: boolean, parse: (text: string) => unknown): (lines: readonly string[]) => StatementReader {
  return lines => {
    const reads = readsAlone(parse)()
    const top = lines.findIndex(line => header.test(line))
    const nodes = lines.flatMap((line, at) => at > top && /^\s*(?!%%|:::)\S/.test(line) ? [{ at, depth: line.search(/\S/) }] : [])
    const root = nodes[0]
    const shallowest = nodes.slice(1).reduce((least, node) => Math.min(least, node.depth), Infinity)
    const under = (depth: number, above: number): boolean => oneRoot ? depth > above : depth >= above
    return (text, line) => root !== undefined && reads(text, line)
      && under(line === root.at ? shallowest : lines[line]!.search(/\S/), root.depth)
  }
}
