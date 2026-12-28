import type { MermaidNode } from '../types.ts'

/** Authored graph classes retain assignment order across every projection. */
export function graphClassNames(names: string | undefined): string[] {
  return names?.split(/\s+/).filter(Boolean) ?? []
}

export function appendClassName(previous: string | undefined, name: string): string {
  return previous && name ? `${previous} ${name}` : previous || name
}

export function appendGraphClass(assignments: Map<string, string>, id: string, name: string): void {
  assignments.set(id, appendClassName(assignments.get(id), name))
}

/** Whether authored classes and `style` paint this node. State start, end,
 *  fork and join markers keep their own paint. */
export function takesAuthoredPaint(node: Pick<MermaidNode, 'shape'>): boolean {
  return node.shape !== 'state-start' && node.shape !== 'state-end' && node.shape !== 'state-fork' && node.shape !== 'state-join'
}

/** Whether `classDef default` styles this node. As in Mermaid, it styles every
 *  node that takes authored paint, and no group, note or collapsed flow. */
export function takesDefaultClass(node: Pick<MermaidNode, 'shape' | 'floatingNoteId' | 'noDefaultClass'>): boolean {
  return takesAuthoredPaint(node) && !node.noDefaultClass && node.floatingNoteId === undefined
}
