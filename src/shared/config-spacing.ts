import { getFrontmatterScalar, type MermaidFrontmatterMap } from '../mermaid-source.ts'
import { spacing } from './config-value-rules.ts'

/** Read a spacing number (finite, non-negative, no larger than a Scene can
 * hold) from a family config section. */
export function configSpacing(frontmatter: MermaidFrontmatterMap, family: string, key: string): number | undefined {
  const value = getFrontmatterScalar<number>(frontmatter, [family, key])
  return spacing.valid(value) ? value as number : undefined
}
