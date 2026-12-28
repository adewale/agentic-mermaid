// ============================================================================
// ER statements pinned Mermaid reads only after the entity they name
// (FamilyOperations.existingTargets). Mermaid 12.2.0 drops a `style` or
// `class` written before its entity's first mention; ours drops a `class`
// there too but applies a `style`, so a source-preserving edit must not write
// either above its entity where the canonical writer writes it below.
// ============================================================================

import { readErStatement, readErStatements } from '../er/parser.ts'
import type { PrematureStatement } from './family-registry.ts'

/** The entities a `style` or `class` statement names. */
export function erExistingTargets(statement: string): string[] {
  try {
    const read = readErStatement(statement.trim(), false)
    return read?.kind === 'style' || read?.kind === 'class' ? read.ids : []
  } catch {
    return []
  }
}

/** The `style` and `class` statements of an ER source written before what
 * they name exists: an entity at its first mention (declared, or named by a
 * relation), a subgraph at its `end`. */
export function erPrematureStatements(source: string): PrematureStatement[] {
  const lines = source.split(/\r?\n/)
  const header = lines.findIndex(line => /^erDiagram\b/i.test(line.trim()))
  if (header < 0) return []
  let read: ReturnType<typeof readErStatements>
  try { read = readErStatements(lines.slice(header + 1)) } catch { return [] }
  const subgraphs = new Set(read.placement.groups.map(group => group.id)), mentioned = new Set<string>()
  const mention = (id: string): void => { if (!subgraphs.has(id)) mentioned.add(id) }
  const premature: PrematureStatement[] = []
  for (const { syntax, line, raw, groupId } of read.statements) {
    if (syntax.kind === 'end') mentioned.add(groupId!)
    else if (syntax.kind === 'entity' || syntax.kind === 'block-open') mention(syntax.reference.id)
    else if (syntax.kind === 'relation') for (const end of [syntax.relation.entity1, syntax.relation.entity2]) mention(end.id)
    else if (syntax.kind === 'style' || syntax.kind === 'class') {
      const names = syntax.ids.filter(id => !mentioned.has(id))
      if (names.length) premature.push({ line: header + line + 2, statement: raw.trim(), names })
    }
  }
  return premature
}
