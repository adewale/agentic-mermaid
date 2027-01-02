import { generatedIds } from '../shared/generated-identity.ts'

/** The ids of a Requirement drawing's parts, beside its authored names, which
 * keep theirs: the drawing, the layout JSON and the content list
 * (drawn-content-lists.ts) name a field and a frame alike. */
export function requirementPartIds(p: Readonly<{ nodes: readonly Readonly<{ id: string; rows: readonly unknown[] }>[]; edges: readonly Readonly<{ id: string }>[] }>): (preferred: string) => string {
  const part = generatedIds([...p.nodes.map(node => node.id), ...p.edges.map(edge => edge.id)])
  // Each field is named first, in the layout JSON's order, then each frame.
  for (const node of p.nodes) node.rows.forEach((_, i) => part(`field:${node.id}:${i}`))
  for (const node of p.nodes) requirementFrameId(part, node.id)
  return part
}

/** The id of a requirement or element's frame, its outline. */
export const requirementFrameId = (part: (preferred: string) => string, id: string) => part(`frame:${id}`)
