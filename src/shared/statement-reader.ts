import { DeferredDependencyError } from '../layout/certification-error.ts'

/** Whether a line makes a statement of its family (FamilyOperations.statementReader). */
export type StatementReader = (text: string, line: number) => boolean

/** A statement is what the family's own parser reads by itself. */
export function readsAlone(parse: (text: string) => unknown): () => StatementReader {
  return () => text => {
    try { parse(text) } catch (error) {
      if (error instanceof DeferredDependencyError) throw error
      return false
    }
    return true
  }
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
