/** The identity role of a graph node: a floating State note is owned, drawn
 * and read as a note; every other node as a node. Every identity table that
 * interns graph nodes uses this one rule. */
export function nodeRole(node: { readonly shape?: unknown }): 'node' | 'note' {
  return node.shape === 'state-note' ? 'note' : 'node'
}
