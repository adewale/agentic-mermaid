import type { RailroadNode } from './types.ts'

/** Rules are occurrences: Mermaid permits the same production name twice. */
export const railroadRuleId = (index: number, name: string): string => `rule#${index}:${name}`

/** These exact reductions determine which grammar owners the drawing exposes. */
export function railroadDisplayNode(node: RailroadNode): RailroadNode {
  while (node.type === 'repetition') {
    if (node.max === 0) return { type: 'sequence', elements: [] }
    if (node.min === 1 && node.max === 1) { node = node.element; continue }
    if (node.min === 0 && node.max === 1) return { type: 'optional', element: node.element }
    break
  }
  return node
}

/** Child ordinals belong to the displayed expression, including operator
 * labels and the empty optional branch; maps and labels use the same IDs.
 * A predicate's only child is the expression it tests: it consumes nothing,
 * so its operator is the frame's annotation, not a box on the track. An
 * exception's children are its base, which the track consumes, and the
 * expression the base must not match, which is tested, never consumed. */
export function railroadDisplayChildren(node: RailroadNode): readonly RailroadNode[] {
  switch (node.type) {
    case 'sequence': return node.elements
    case 'choice': return node.alternatives
    case 'optional': return [{ type: 'sequence', elements: [] }, node.element]
    case 'predicate': return [node.element]
    case 'exception': return [node.base, node.except]
    case 'repetition': return [node.element]
    default: return []
  }
}

/** What a predicate asserts about the text after it, which it does not consume. */
export const railroadPredicateText = (operator: '!' | '&'): string => operator === '!' ? 'not followed by' : 'followed by'

const BLANK_NAMES: Record<string, string> = { ' ': '\u2423', '\t': '\\t', '\n': '\\n', '\r': '\\r' }
/** A terminal of blanks would draw an empty pill: each space shows as the
 * open-box glyph and any other blank by its escape. */
export const railroadTerminalText = (value: string): string =>
  value !== '' && value.trim() === '' ? [...value].map(char => BLANK_NAMES[char] ?? `\\u${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`).join('') : value

export function walkRailroadOwners(root: RailroadNode, id: string, visit: (node: RailroadNode, id: string) => void): void {
  const pending = [{ node: root, id }]
  while (pending.length) {
    const current = pending.pop()!, node = railroadDisplayNode(current.node)
    visit(node, current.id)
    const children = railroadDisplayChildren(node)
    for (let index = children.length - 1; index >= 0; index--) pending.push({ node: children[index]!, id: `${current.id}/${index}` })
  }
}
